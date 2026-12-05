import { AgentHubError, type ChangePlan } from "@agent-hub/contracts";
import {
  collectSecrets,
  createAdapterContext,
  createApplyEngine,
  createBackupService,
  createCatalogService,
  createMcpService,
  createMemoryPlanningFs,
  createPathGuard,
  createPlanningFs,
  createPlanStore,
  createRegistry,
  createSkillService,
  createSkillSourceResolver,
  createSourceStaging,
  type Environment,
  type HarnessAdapter,
  type PlanningFs,
} from "@agent-hub/core";
import { registeredAdapters } from "./adapters.js";
import { toPlanDto } from "./plan-dto.js";

export type ServerServices = ReturnType<typeof createServerServices>;

/** Share one plan store and apply engine across all routes for this server. */
export function createServerServices(
  environment: Environment,
  {
    harnesses = registeredAdapters,
    planStore = createPlanStore(),
    staging = createSourceStaging(),
    githubFetch,
  }: {
    harnesses?: readonly HarnessAdapter[];
    planStore?: ReturnType<typeof createPlanStore>;
    staging?: ReturnType<typeof createSourceStaging>;
    githubFetch?: typeof fetch;
  } = {},
) {
  const paths = harnesses.map((adapter) => adapter.resolvePaths(environment));
  const guard = createPathGuard({
    writableRoots: [
      environment.agentHubHome,
      ...paths.flatMap(({ writableRoots }) => writableRoots),
    ],
    neverTouch: paths.flatMap(({ neverTouch }) => neverTouch),
    sandboxRoot: environment.sandbox ? environment.homeDir : undefined,
  });
  const backups = createBackupService(environment);
  const engine = createApplyEngine({ env: environment, guard, backups });
  const registry = createRegistry(environment);
  const appliedAfterExpiry = new Set<string>();

  function get(id: string): ChangePlan {
    if (appliedAfterExpiry.has(id)) {
      throw new AgentHubError("CONFLICT", "Plan has already been applied.");
    }
    return planStore.get(id);
  }

  async function registrySecrets(fs: PlanningFs): Promise<string[]> {
    try {
      return collectSecrets(
        Object.values((await registry.read(fs)).mcpServers),
      );
    } catch (error) {
      if (!(error instanceof AgentHubError && error.code === "VALIDATION")) {
        throw error;
      }
      // An invalid registry cannot supply known secrets. Value patterns still apply.
      return [];
    }
  }

  return {
    environment,
    plans: {
      store: planStore,
      get,
      async apply(id: string) {
        const result = await engine.apply(get(id));
        try {
          planStore.markApplied(id);
        } catch (error) {
          if (
            !(error instanceof AgentHubError && error.code === "PLAN_EXPIRED")
          ) {
            throw error;
          }
          // A successful write can finish after the store's expiry deadline.
          appliedAfterExpiry.add(id);
        }
        return result;
      },
      async toDto(plan: ChangePlan) {
        const fs = createPlanningFs(environment, guard);
        const inputs = [
          registrySecrets(fs),
          ...harnesses.map(async (adapter) => {
            const presences = await adapter.mcp.list(
              createAdapterContext(environment, adapter, fs),
            );
            return collectSecrets(presences.map(({ server }) => server));
          }),
        ];
        for (const change of plan.changes) {
          if (change.path !== registry.path) continue;
          for (const text of [change.before, change.after]) {
            if (typeof text === "string") {
              inputs.push(
                registrySecrets(
                  createMemoryPlanningFs({ [registry.path]: text }),
                ),
              );
            }
          }
        }
        const secrets = (await Promise.all(inputs)).flat();
        return toPlanDto(plan, {
          registryPath: registry.path,
          knownSecrets: secrets,
        });
      },
    },
    backups: {
      list: backups.list,
      get: backups.get,
      async planRestore(id: string) {
        const { files } = await backups.get(id);
        for (const { path } of files) guard.assertWritable(path);
        const fs = createPlanningFs(environment, guard);
        const diagnostics = await backups.planRestore(id, fs);
        return planStore.create({
          operations: [
            { kind: "backup.restore", summary: "Restore backup", subject: id },
          ],
          changes: await fs.changes(),
          diagnostics,
        });
      },
    },
    catalog: createCatalogService({
      env: environment,
      adapters: harnesses,
      registry,
    }),
    skills: createSkillService({
      env: environment,
      adapters: harnesses,
      registry,
      resolver: createSkillSourceResolver({ env: environment }),
      planStore,
      staging,
      githubFetch,
    }),
    mcp: createMcpService({
      env: environment,
      adapters: harnesses,
      registry,
      planStore,
    }),
  };
}
