import {
  type ApiError,
  apiRoutes,
  type BackupSummary,
  type CatalogMcpServer,
  type ChangePlan,
  type ErrorCode,
  fixtures,
  type HarnessId,
  type InspectSkillSourceResponse,
  type McpServerInput,
  type PlannedOperation,
  type SecretValue,
  type SecretValueInput,
  type SkillDetailResponse,
} from "@agent-hub/contracts";
import { HttpResponse, http, type PathParams } from "msw";

type MockRoute<Response extends object> = {
  path: string;
  method: "GET" | "POST";
  response: { parse(value: unknown): Response };
};

function mockRoute<Response extends object>(
  route: MockRoute<Response>,
  resolve: (
    params: PathParams,
    request: Request,
  ) => Response | MockError | Promise<Response | MockError>,
) {
  const handle = route.method === "GET" ? http.get : http.post;
  return handle(route.path, async ({ params, request }) => {
    const result = await resolve(params, request);
    return result instanceof HttpResponse
      ? result
      : HttpResponse.json(route.response.parse(result));
  });
}

function bodyRoute<Input, Response extends object>(
  route: MockRoute<Response> & {
    request: {
      safeParse(
        value: unknown,
      ): { success: true; data: Input } | { success: false };
    };
  },
  resolve: (body: Input) => Response | MockError,
) {
  return mockRoute(route, async (_params, request) => {
    const body = route.request.safeParse(
      await request.json().catch(() => undefined),
    );
    return body.success
      ? resolve(body.data)
      : mockError(400, "VALIDATION", "Invalid request body");
  });
}

function mockError(status: number, code: ErrorCode, message: string) {
  return HttpResponse.json<ApiError>({ error: { code, message } }, { status });
}

type MockError = ReturnType<typeof mockError>;

function missing(resource: string) {
  return mockError(404, "NOT_FOUND", `${resource} not found`);
}

function redactMockValues(
  input: Record<string, SecretValueInput>,
  previous: Record<string, SecretValue> = {},
) {
  return Object.fromEntries(
    Object.entries(input).flatMap(([key, value]) => {
      if (typeof value === "string") return [[key, "••••"] as const];
      if ("fromEnv" in value) return [[key, value] as const];
      return Object.hasOwn(previous, key)
        ? [[key, previous[key]] as const]
        : [];
    }),
  );
}

function redactMockServer(
  server: McpServerInput,
  previous?: CatalogMcpServer["server"],
): CatalogMcpServer["server"] {
  const { transport } = server;
  return {
    ...server,
    transport:
      transport.type === "stdio"
        ? {
            ...transport,
            env: redactMockValues(
              transport.env,
              previous?.transport.type === "stdio"
                ? previous.transport.env
                : undefined,
            ),
          }
        : {
            ...transport,
            headers: redactMockValues(
              transport.headers,
              previous?.transport.type === "http"
                ? previous.transport.headers
                : undefined,
            ),
          },
  };
}

export function createHandlers() {
  const seed = structuredClone(fixtures);
  let skills = new Map(Object.entries(seed.skillDetails));
  let servers = new Map(seed.mcpServers.map((server) => [server.name, server]));
  let updates = seed.skillUpdates;
  const backups = new Map(
    [...seed.backups].reverse().map((backup) => [backup.id, backup]),
  );
  const restores = new Map<string, () => void>();
  const plans = new Map<string, { plan: ChangePlan; apply: () => void }>();
  const sources = new Map<string, InspectSkillSourceResponse>();
  const applied = new Set<string>();
  let nextPlan = 0;
  let nextSource = 0;

  function snapshot() {
    const savedSkills = structuredClone(skills);
    const savedServers = structuredClone(servers);
    const savedUpdates = structuredClone(updates);
    return () => {
      skills = structuredClone(savedSkills);
      servers = structuredClone(savedServers);
      updates = structuredClone(savedUpdates);
    };
  }

  for (const backup of seed.backups) restores.set(backup.id, snapshot());

  function registerPlan(plan: ChangePlan, apply: () => void) {
    const now = Date.now();
    const currentPlan = {
      ...plan,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 600_000).toISOString(),
    };
    plans.set(plan.id, { plan: currentPlan, apply });
    return currentPlan;
  }

  function createPlan(
    kind: string,
    subject: string,
    apply: () => void,
    harnessId?: HarnessId,
  ) {
    const operation: PlannedOperation = {
      kind,
      subject,
      summary: `${kind} ${subject}`,
      harnessId,
    };
    const path = "/Users/demo/.agent-hub/registry.json";
    return registerPlan(
      {
        ...seed.changePlan,
        id: `mock_plan_${++nextPlan}`,
        operations: [operation],
        diagnostics: [],
        changes: [
          {
            path,
            kind: "modify",
            beforeHash: null,
            diff: `--- a${path}\n+++ b${path}\n@@ -1 +1 @@\n-{}\n+${JSON.stringify({ mockOperation: operation })}\n`,
          },
        ],
      },
      apply,
    );
  }

  function editSkill(
    name: string,
    kind: string,
    edit: (skill: SkillDetailResponse) => void,
    harnessId?: HarnessId,
  ) {
    if (!skills.has(name)) return missing("Skill");
    return createPlan(
      kind,
      name,
      () => {
        const current = skills.get(name);
        if (current) edit(current);
      },
      harnessId,
    );
  }

  function editServer(
    name: string,
    kind: string,
    edit: (server: CatalogMcpServer) => void,
    harnessId?: HarnessId,
  ) {
    if (!servers.has(name)) return missing("MCP server");
    return createPlan(
      kind,
      name,
      () => {
        const current = servers.get(name);
        if (current) edit(current);
      },
      harnessId,
    );
  }

  function skillEntry(name: string, harnessId: HarnessId, enabled: boolean) {
    const previouslyInstalled = skills.get(name)?.harnesses[harnessId];
    const skillsDir = seed.harnesses.find((harness) => harness.id === harnessId)
      ?.files.skillsDir;
    return {
      ...previouslyInstalled,
      dir:
        previouslyInstalled?.dir ??
        (skillsDir ? `${skillsDir}/${name}` : undefined),
      state: enabled ? ("enabled" as const) : ("disabled" as const),
    };
  }

  function mcpEntry(harnessId: HarnessId, enabled: boolean) {
    const disableInPlace = seed.harnesses.find(
      (harness) => harness.id === harnessId,
    )?.capabilities.mcp.disableInPlace;
    return {
      state: enabled
        ? ("enabled" as const)
        : disableInPlace
          ? ("disabled" as const)
          : ("absent" as const),
    };
  }

  function getPlan(id: string) {
    if (applied.has(id)) {
      return mockError(409, "CONFLICT", "Plan has already been applied");
    }
    const pending = plans.get(id);
    if (!pending) return missing("Plan");
    if (Date.parse(pending.plan.expiresAt) <= Date.now()) {
      return mockError(410, "PLAN_EXPIRED", "Plan expired");
    }
    return pending;
  }

  registerPlan(seed.changePlan, () => {
    const server = servers.get("github");
    const skill = skills.get("commit-helper");
    if (server) server.harnesses.codex = mcpEntry("codex", true);
    if (skill)
      skill.harnesses["claude-code"] = skillEntry(
        skill.name,
        "claude-code",
        true,
      );
  });

  return [
    mockRoute(apiRoutes.getHealth, () => seed.health),
    mockRoute(apiRoutes.listHarnesses, () => seed.harnesses),
    mockRoute(apiRoutes.refreshHarnesses, () => seed.harnesses),
    mockRoute(apiRoutes.listSkills, () => Array.from(skills.values())),
    mockRoute(apiRoutes.listSkillUpdates, () => updates),
    mockRoute(
      apiRoutes.getSkill,
      ({ name }) => skills.get(String(name)) ?? missing("Skill"),
    ),
    bodyRoute(apiRoutes.inspectSkillSource, ({ source }) => {
      const fixture = seed.inspectSkillSource;
      const inspected: InspectSkillSourceResponse = {
        ...fixture,
        sourceId: `mock_source_${++nextSource}`,
        resolved:
          source.kind === "local"
            ? { kind: "local", path: source.path, mode: "link" }
            : fixture.resolved,
      };
      sources.set(inspected.sourceId, inspected);
      return inspected;
    }),
    bodyRoute(
      apiRoutes.planSkillInstall,
      ({ sourceId, skills: names, harnesses, mode }) => {
        const inspected = sources.get(sourceId);
        if (!inspected) return missing("Skill source");
        return createPlan("skill.install", names.join(", "), () => {
          for (const discovered of inspected.skills) {
            if (!names.includes(discovered.name) || skills.has(discovered.name))
              continue;
            const { name, files, manifest } = discovered;
            const description = manifest?.description ?? "";
            const source = inspected.resolved;
            skills.set(name, {
              name,
              description,
              files,
              skillMd: `# ${name}\n\n${description}\n`,
              managed: true,
              source:
                source.kind === "local" && mode ? { ...source, mode } : source,
              harnesses: Object.fromEntries(
                harnesses.map((id) => [id, skillEntry(name, id, true)]),
              ),
              conflicts: [],
            });
          }
        });
      },
    ),
    bodyRoute(apiRoutes.planSkillToggle, ({ name, harnessId, enabled }) =>
      editSkill(
        name,
        "skill.toggle",
        (skill) => {
          skill.harnesses[harnessId] = skillEntry(name, harnessId, enabled);
        },
        harnessId,
      ),
    ),
    bodyRoute(apiRoutes.planSkillAssign, ({ name, harnessId, installed }) =>
      editSkill(
        name,
        "skill.assign",
        (skill) => {
          skill.harnesses[harnessId] = installed
            ? skillEntry(name, harnessId, true)
            : { state: "absent" };
        },
        harnessId,
      ),
    ),
    bodyRoute(apiRoutes.planSkillUninstall, ({ name }) =>
      editSkill(name, "skill.uninstall", () => {
        skills.delete(name);
      }),
    ),
    bodyRoute(apiRoutes.planSkillUpdate, ({ names }) =>
      createPlan("skill.update", names.join(", "), () => {
        updates = updates.map((update) => {
          const skill = skills.get(update.name);
          if (!skill || !names.includes(update.name)) return update;
          skill.updateAvailable = false;
          if (skill.source.kind === "github")
            skill.source.commit = update.latest;
          return { ...update, current: update.latest, updateAvailable: false };
        });
      }),
    ),
    mockRoute(apiRoutes.listMcpServers, () => Array.from(servers.values())),
    bodyRoute(apiRoutes.planMcpUpsert, ({ server, targets }) => {
      const redacted = redactMockServer(
        server,
        servers.get(server.name)?.server,
      );
      return createPlan("mcp.upsert", server.name, () => {
        servers.set(server.name, {
          name: server.name,
          managed: true,
          server: redacted,
          harnesses: Object.fromEntries(
            Object.entries(targets).map(([id, target]) => [
              id,
              mcpEntry(id, target.enabled),
            ]),
          ),
          conflicts: [],
        });
      });
    }),
    bodyRoute(apiRoutes.planMcpToggle, ({ name, harnessId, enabled }) =>
      editServer(
        name,
        "mcp.toggle",
        (server) => {
          server.harnesses[harnessId] = mcpEntry(harnessId, enabled);
        },
        harnessId,
      ),
    ),
    bodyRoute(apiRoutes.planMcpRemove, ({ name, harnesses }) =>
      editServer(name, "mcp.remove", (server) => {
        if (!harnesses) {
          servers.delete(name);
          return;
        }
        for (const id of harnesses) server.harnesses[id] = { state: "absent" };
      }),
    ),
    bodyRoute(apiRoutes.planMcpImport, ({ names }) =>
      createPlan("mcp.import", names.join(", "), () => {
        for (const name of names) {
          const server = servers.get(name);
          if (server) server.managed = true;
        }
      }),
    ),
    mockRoute(apiRoutes.getPlan, ({ id }) => {
      const pending = getPlan(String(id));
      return pending instanceof HttpResponse ? pending : pending.plan;
    }),
    mockRoute(apiRoutes.applyPlan, ({ id }) => {
      const pending = getPlan(String(id));
      if (pending instanceof HttpResponse) return pending;

      const { plan, apply } = pending;
      const appliedAt = new Date().toISOString();
      const backup: BackupSummary = {
        id: `mock_backup_${plan.id}`,
        createdAt: appliedAt,
        reason: plan.operations
          .map((operation) => operation.summary)
          .join(", "),
        planId: plan.id,
        files: plan.changes.map(({ path, kind }) => ({
          path,
          existed: kind !== "symlink",
          kind: kind === "symlink" ? "symlink" : "file",
        })),
      };
      const restore = snapshot();
      apply();
      plans.delete(plan.id);
      applied.add(plan.id);
      restores.set(backup.id, restore);
      backups.set(backup.id, backup);
      return {
        planId: plan.id,
        backupId: backup.id,
        appliedAt,
        changed: plan.changes.map(({ path }) => path),
      };
    }),
    mockRoute(apiRoutes.listBackups, () =>
      Array.from(backups.values()).reverse(),
    ),
    mockRoute(
      apiRoutes.getBackup,
      ({ id }) => backups.get(String(id)) ?? missing("Backup"),
    ),
    mockRoute(apiRoutes.planBackupRestore, ({ id }) => {
      const backupId = String(id);
      const restore = restores.get(backupId);
      return restore
        ? createPlan("backup.restore", backupId, restore)
        : missing("Backup");
    }),
  ];
}

export const handlers = createHandlers();
