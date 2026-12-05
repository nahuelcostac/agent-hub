import {
  dirname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep,
} from "node:path";
import {
  AgentHubError,
  type ChangePlan,
  type Diagnostic,
  type DiscoveredSkill,
  type HarnessId,
  type InspectSkillSourceResponse,
  type ManagedSkill,
  type PlannedOperation,
  type PlanSkillAssignRequest,
  type PlanSkillInstallRequest,
  type PlanSkillToggleRequest,
  type PlanSkillUninstallRequest,
  type PlanSkillUpdateRequest,
  SKILL_NAME_RE,
  type SkillSource,
  type SkillSourceInspectInput,
  type SkillUpdatesResponse,
} from "@agent-hub/contracts";
import {
  type AdapterContext,
  type AdapterRegistry,
  createAdapterContext,
  type HarnessAdapter,
} from "../adapters/index.js";
import type { PlanStore } from "../apply/index.js";
import { createPathGuard, type Environment } from "../environment/index.js";
import { createPlanningFs, type PlanningFs } from "../planning/index.js";
import {
  computeTreeHash,
  planRemoveStoredSkill,
  planStoreSkill,
  type Registry,
  type RegistryData,
  storeDirFor,
} from "../registry/index.js";
import { SKILL_DIAGNOSTIC_CODES } from "../skills/index.js";
import type { SkillSourceResolver } from "../sources/index.js";
import { createSourceStaging, type SourceStaging } from "./source-staging.js";
import { createSkillUpdates } from "./updates.js";

const RESERVED_SKILL_NAMES = new Set(["synced", "anthropic-skills"]);

export type InspectSkillSourceInput =
  | { kind: "local"; path: string; mode?: "link" | "copy" }
  | Extract<SkillSourceInspectInput, { kind: "github" }>;

export interface SkillServiceOptions {
  env: Environment;
  adapters: AdapterRegistry | readonly HarnessAdapter[];
  registry: Registry;
  resolver: SkillSourceResolver;
  planStore: PlanStore;
  staging?: SourceStaging;
  now?: () => number;
  githubFetch?: typeof fetch;
}

export interface SkillService {
  inspectSource(
    input: InspectSkillSourceInput,
  ): Promise<InspectSkillSourceResponse>;
  planInstall(req: PlanSkillInstallRequest): Promise<ChangePlan>;
  planAssign(req: PlanSkillAssignRequest): Promise<ChangePlan>;
  planToggle(req: PlanSkillToggleRequest): Promise<ChangePlan>;
  planUninstall(req: PlanSkillUninstallRequest): Promise<ChangePlan>;
  checkUpdates(): Promise<SkillUpdatesResponse>;
  planUpdate(req: PlanSkillUpdateRequest): Promise<ChangePlan>;
}

function listAdapters(
  adapters: AdapterRegistry | readonly HarnessAdapter[],
): readonly HarnessAdapter[] {
  return "list" in adapters ? adapters.list() : adapters;
}

function resolveAdapter(
  adapters: AdapterRegistry | readonly HarnessAdapter[],
  harnessId: HarnessId,
): HarnessAdapter {
  if ("get" in adapters) {
    return adapters.get(harnessId);
  }
  const adapter = adapters.find((item) => item.id === harnessId);
  if (!adapter) {
    throw new AgentHubError(
      "NOT_FOUND",
      `Unknown harness adapter: ${harnessId}`,
    );
  }
  return adapter;
}

function createPlanFs(
  env: Environment,
  targetAdapters: readonly HarnessAdapter[],
  allAdapters: readonly HarnessAdapter[],
  includeHubHome: boolean,
): PlanningFs {
  const writableRoots = new Set<string>();
  if (includeHubHome) {
    writableRoots.add(resolve(env.agentHubHome));
  }
  for (const adapter of targetAdapters) {
    for (const root of adapter.resolvePaths(env).writableRoots) {
      writableRoots.add(resolve(root));
    }
  }

  const neverTouch = new Set<string>([resolve(env.agentHubHome, "backups")]);
  for (const adapter of allAdapters) {
    for (const protectedPath of adapter.resolvePaths(env).neverTouch) {
      neverTouch.add(resolve(protectedPath));
    }
  }

  const guard = createPathGuard({
    writableRoots: [...writableRoots],
    neverTouch: [...neverTouch],
    sandboxRoot: env.sandbox ? env.homeDir : undefined,
  });
  return createPlanningFs(env, guard);
}

function createReadOnlyFs(env: Environment): PlanningFs {
  const guard = createPathGuard({
    writableRoots: [],
    neverTouch: [],
    sandboxRoot: env.sandbox ? env.homeDir : undefined,
  });
  return createPlanningFs(env, guard);
}

function isValidSkillName(name: string): boolean {
  return SKILL_NAME_RE.test(name) && !RESERVED_SKILL_NAMES.has(name);
}

function assertValidSkillName(name: string): void {
  if (!isValidSkillName(name)) {
    throw new AgentHubError("VALIDATION", `Invalid skill name: "${name}"`, {
      diagnostics: [
        {
          code: SKILL_DIAGNOSTIC_CODES.NAME_INVALID,
          severity: "error",
          message: `Skill name must match ${SKILL_NAME_RE.source} and not be reserved.`,
          field: "name",
        },
      ],
    });
  }
}

function assertToggleSkillName(name: string): void {
  if (
    name.trim().length === 0 ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name === "." ||
    name === ".."
  ) {
    throw new AgentHubError("VALIDATION", `Invalid skill name: "${name}"`, {
      diagnostics: [
        {
          code: SKILL_DIAGNOSTIC_CODES.NAME_INVALID,
          severity: "error",
          message: "Skill name must be a non-empty single path segment.",
          field: "name",
        },
      ],
    });
  }
}

function resolveSkillSourceDir(rootDir: string, relPath: string): string {
  const resolvedRoot = resolve(rootDir);
  if (!relPath) return resolvedRoot;
  const resolvedSkillDir = resolve(resolvedRoot, relPath);
  const offset = relative(resolvedRoot, resolvedSkillDir);
  if (offset === ".." || offset.startsWith(`..${sep}`) || isAbsolute(offset)) {
    throw new AgentHubError(
      "PATH_FORBIDDEN",
      `Skill relative path escapes source directory: ${relPath}`,
    );
  }
  return resolvedSkillDir;
}

function toPosixSubpath(relPath: string): string {
  return relPath.split(sep).filter(Boolean).join("/");
}

function buildManagedSource(
  resolved: SkillSource,
  effectiveMode: "link" | "copy",
  relPath: string,
  treeSha?: string,
): SkillSource {
  if (resolved.kind === "local") {
    return {
      kind: "local",
      path: resolved.path,
      mode: effectiveMode,
    };
  }
  if (resolved.kind === "github") {
    const posixRel = toPosixSubpath(relPath);
    const subpath =
      resolved.subpath && posixRel
        ? posix.join(resolved.subpath, posixRel)
        : posixRel || resolved.subpath;
    return {
      ...resolved,
      ...(subpath ? { subpath } : {}),
      ...(treeSha ? { treeSha } : {}),
    };
  }
  return structuredClone(resolved);
}

async function isManagedHarnessEntry(
  ctx: AdapterContext,
  entryPath: string,
  entry: { kind: "file" | "dir" | "symlink" },
  storePath: string,
): Promise<boolean> {
  if (entry.kind !== "symlink") return false;
  const linkTarget = await ctx.fs.readlink(entryPath);
  if (!linkTarget) return false;

  const normalizedStore = resolve(storePath);
  const resolvedLink = resolve(dirname(entryPath), linkTarget);
  if (resolvedLink === normalizedStore) return true;

  const [realEntry, realStore] = await Promise.all([
    ctx.fs.realpath(entryPath),
    ctx.fs.realpath(normalizedStore),
  ]);
  return realEntry !== null && realStore !== null && realEntry === realStore;
}

async function existsInAnyHarness(
  env: Environment,
  allAdapters: readonly HarnessAdapter[],
  name: string,
): Promise<boolean> {
  const readFs = createReadOnlyFs(env);
  for (const adapter of allAdapters) {
    try {
      const ctx = createAdapterContext(env, adapter, readFs);
      const listed = await adapter.skills.list(ctx);
      if (listed.some((presence) => presence.name === name)) {
        return true;
      }
    } catch {
      // Ignore failing adapters when probing unmanaged skill presence.
    }
  }
  return false;
}

function indexDiscoveredSkills(skills: readonly DiscoveredSkill[]): {
  byName: Map<string, DiscoveredSkill>;
  duplicates: Set<string>;
} {
  const byName = new Map<string, DiscoveredSkill>();
  const duplicates = new Set<string>();
  for (const skill of skills) {
    if (byName.has(skill.name)) {
      duplicates.add(skill.name);
    } else {
      byName.set(skill.name, skill);
    }
  }
  return { byName, duplicates };
}

export function createSkillService({
  env,
  adapters,
  registry,
  resolver,
  planStore,
  staging = createSourceStaging(),
  now = Date.now,
  githubFetch,
}: SkillServiceOptions): SkillService {
  return {
    ...createSkillUpdates({
      env,
      registry,
      resolver,
      planStore,
      staging,
      now,
      githubFetch,
      createFs: () => createPlanFs(env, [], listAdapters(adapters), true),
    }),

    async inspectSource(input) {
      const inspection = await resolver.inspect(input);
      const staged = staging.put(inspection);
      return {
        sourceId: staged.sourceId,
        resolved: staged.resolved,
        skills: staged.skills,
      };
    },

    async planInstall(req) {
      const staged = staging.get(req.sourceId);

      if (req.skills.length === 0) {
        throw new AgentHubError(
          "VALIDATION",
          "At least one skill must be specified to install.",
        );
      }

      if (
        req.mode !== undefined &&
        req.mode !== "copy" &&
        req.mode !== "link"
      ) {
        throw new AgentHubError("VALIDATION", `Invalid install mode.`);
      }

      if (req.mode === "link" && staged.resolved.kind !== "local") {
        throw new AgentHubError(
          "VALIDATION",
          "Link mode is only supported for local skill sources.",
        );
      }

      const effectiveMode: "link" | "copy" =
        staged.resolved.kind === "local"
          ? (req.mode ?? staged.resolved.mode)
          : "copy";

      const uniqueSkillNames = [...new Set(req.skills)];
      const uniqueHarnessIds = [...new Set(req.harnesses)];
      const allAdapters = listAdapters(adapters);
      const targetAdapters = uniqueHarnessIds.map((harnessId) =>
        resolveAdapter(adapters, harnessId),
      );

      const fs = createPlanFs(env, targetAdapters, allAdapters, true);
      const currentRegistry = await registry.read(fs);
      const nextRegistry: RegistryData = structuredClone(currentRegistry);
      let registryModified = false;

      const operations: PlannedOperation[] = [];
      const diagnostics: Diagnostic[] = [];

      const supportedAdapters: HarnessAdapter[] = [];
      for (const adapter of targetAdapters) {
        if (!adapter.capabilities.skills.install) {
          diagnostics.push({
            code: "HARNESS_CAPABILITY_UNSUPPORTED",
            severity: "error",
            message: `Harness "${adapter.displayName}" does not support skill installation.`,
            harnessId: adapter.id,
          });
        } else {
          supportedAdapters.push(adapter);
        }
      }

      if (targetAdapters.length > 0 && supportedAdapters.length === 0) {
        return planStore.create({ operations, changes: [], diagnostics });
      }

      const { byName, duplicates } = indexDiscoveredSkills(staged.skills);
      const timestamp = new Date(now()).toISOString();

      for (const skillName of uniqueSkillNames) {
        if (duplicates.has(skillName)) {
          diagnostics.push({
            code: "SKILL_DUPLICATE_IN_SOURCE",
            severity: "error",
            message: `Skill "${skillName}" appears multiple times in the inspected source.`,
            field: "skills",
          });
          continue;
        }

        const discovered = byName.get(skillName);
        if (!discovered) {
          if (!isValidSkillName(skillName)) {
            diagnostics.push({
              code: SKILL_DIAGNOSTIC_CODES.NAME_INVALID,
              severity: "error",
              message: `Skill name "${skillName}" is invalid or reserved.`,
              field: "name",
            });
          } else {
            diagnostics.push({
              code: "SKILL_NOT_IN_SOURCE",
              severity: "error",
              message: `Skill "${skillName}" was not found in the inspected source.`,
              field: "skills",
            });
          }
          continue;
        }

        const skillDiagnostics = structuredClone(discovered.diagnostics);
        if (
          !isValidSkillName(skillName) &&
          !skillDiagnostics.some(
            (item) => item.code === SKILL_DIAGNOSTIC_CODES.NAME_INVALID,
          )
        ) {
          skillDiagnostics.push({
            code: SKILL_DIAGNOSTIC_CODES.NAME_INVALID,
            severity: "error",
            message: `Skill name "${skillName}" is invalid or reserved.`,
            field: "name",
          });
        }

        const hasBlockingSkillError = skillDiagnostics.some(
          (item) => item.severity === "error",
        );
        if (!discovered.manifest && !hasBlockingSkillError) {
          skillDiagnostics.push({
            code: "SKILL_MANIFEST_INVALID",
            severity: "error",
            message: `Skill "${skillName}" is missing a valid SKILL.md manifest.`,
            ...(discovered.relPath ? { path: discovered.relPath } : {}),
          });
        }

        diagnostics.push(...skillDiagnostics);
        if (hasBlockingSkillError || !discovered.manifest) {
          continue;
        }

        const existingManaged = currentRegistry.skills[skillName];
        if (existingManaged) {
          diagnostics.push({
            code: "CONFLICT",
            severity: "error",
            message: `Skill "${skillName}" is already managed by Agent Hub.`,
            path: existingManaged.storePath,
            field: "skills",
          });
          continue;
        }

        if (effectiveMode === "copy") {
          const storePath = storeDirFor(env, skillName);
          if (await fs.exists(storePath)) {
            diagnostics.push({
              code: "CONFLICT",
              severity: "error",
              message: `Store directory already exists for skill "${skillName}".`,
              path: storePath,
              field: "skills",
            });
            continue;
          }
        }

        const sourceRoot =
          effectiveMode === "link" && staged.resolved.kind === "local"
            ? staged.resolved.path
            : staged.stagingDir;
        const sourceDir = resolveSkillSourceDir(sourceRoot, discovered.relPath);

        let contentHash: string;
        try {
          contentHash = await computeTreeHash(sourceDir);
        } catch (error) {
          if (error instanceof AgentHubError && error.code === "NOT_FOUND") {
            diagnostics.push({
              code: "SOURCE_DIR_MISSING",
              severity: "error",
              message: `Skill "${skillName}" directory is no longer available at ${sourceDir}.`,
              path: sourceDir,
            });
            continue;
          }
          throw error;
        }

        const targetDir =
          effectiveMode === "copy"
            ? planStoreSkill(fs, env, { name: skillName, fromDir: sourceDir })
            : sourceDir;

        for (const adapter of supportedAdapters) {
          const ctx = createAdapterContext(env, adapter, fs);
          const adapterDiags = await adapter.skills.planInstall(ctx, {
            name: skillName,
            targetDir,
          });
          diagnostics.push(...adapterDiags);
          operations.push({
            kind: "skill.install",
            summary: `Install '${skillName}' in ${adapter.displayName}`,
            harnessId: adapter.id,
            subject: skillName,
          });
        }

        if (targetAdapters.length === 0) {
          operations.push({
            kind: "skill.install",
            summary: `Install '${skillName}' in Agent Hub`,
            subject: skillName,
          });
        }

        const managedSkill: ManagedSkill = {
          name: skillName,
          manifest: structuredClone(discovered.manifest),
          source: buildManagedSource(
            staged.resolved,
            effectiveMode,
            discovered.relPath,
            staged.treeShas?.get(discovered.relPath),
          ),
          storePath: targetDir,
          contentHash,
          installedAt: timestamp,
          updatedAt: timestamp,
        };
        nextRegistry.skills[skillName] = managedSkill;
        registryModified = true;
      }

      if (registryModified) {
        registry.write(fs, nextRegistry);
      }

      const changes = await fs.changes();
      return planStore.create({ operations, changes, diagnostics });
    },

    async planAssign(req) {
      assertValidSkillName(req.name);
      const allAdapters = listAdapters(adapters);
      const adapter = resolveAdapter(adapters, req.harnessId);

      const fs = createPlanFs(env, [adapter], allAdapters, false);
      const currentRegistry = await registry.read(fs);
      const managed = currentRegistry.skills[req.name];

      if (!managed) {
        const unmanaged = await existsInAnyHarness(env, allAdapters, req.name);
        if (unmanaged) {
          throw new AgentHubError(
            "CONFLICT",
            `Skill "${req.name}" is not managed by Agent Hub and cannot be assigned or removed.`,
            {
              diagnostics: [
                {
                  code: "SKILL_UNMANAGED",
                  severity: "error",
                  message: `Skill "${req.name}" is unmanaged. Only managed skills can be assigned or removed.`,
                  field: "name",
                },
              ],
            },
          );
        }
        throw new AgentHubError(
          "NOT_FOUND",
          `Managed skill "${req.name}" not found.`,
        );
      }

      const operations: PlannedOperation[] = [
        {
          kind: "skill.assign",
          summary: req.installed
            ? `Install '${req.name}' in ${adapter.displayName}`
            : `Remove '${req.name}' from ${adapter.displayName}`,
          harnessId: adapter.id,
          subject: req.name,
        },
      ];
      const diagnostics: Diagnostic[] = [];

      if (!adapter.capabilities.skills.install) {
        diagnostics.push({
          code: "HARNESS_CAPABILITY_UNSUPPORTED",
          severity: "error",
          message: `Harness "${adapter.displayName}" does not support skill installation.`,
          harnessId: adapter.id,
        });
        return planStore.create({ operations, changes: [], diagnostics });
      }

      const ctx = createAdapterContext(env, adapter, fs);

      if (req.installed) {
        const realStore = await fs.realpath(managed.storePath);
        const storeStat = realStore ? await fs.lstat(realStore) : null;
        if (storeStat?.kind !== "dir") {
          diagnostics.push({
            code: "SKILL_STORE_MISSING",
            severity: "error",
            message: `Managed skill "${req.name}" directory is missing at ${managed.storePath}.`,
            path: managed.storePath,
          });
        } else {
          const adapterDiags = await adapter.skills.planInstall(ctx, {
            name: req.name,
            targetDir: managed.storePath,
          });
          diagnostics.push(...adapterDiags);
        }
      } else {
        const entryPath = join(ctx.paths.skillsDir, req.name);
        const entry = await ctx.fs.lstat(entryPath);
        if (entry) {
          const owned = await isManagedHarnessEntry(
            ctx,
            entryPath,
            entry,
            managed.storePath,
          );
          if (!owned) {
            diagnostics.push({
              code: "CONFLICT",
              severity: "error",
              message: `Skill "${req.name}" in ${adapter.displayName} is not linked to Agent Hub's managed store and will not be removed.`,
              harnessId: adapter.id,
              path: entryPath,
            });
          } else {
            const adapterDiags = await adapter.skills.planUninstall(
              ctx,
              req.name,
            );
            diagnostics.push(...adapterDiags);
          }
        } else {
          const adapterDiags = await adapter.skills.planUninstall(
            ctx,
            req.name,
          );
          diagnostics.push(...adapterDiags);
        }
      }

      const changes = await fs.changes();
      return planStore.create({ operations, changes, diagnostics });
    },

    async planToggle(req) {
      assertToggleSkillName(req.name);
      const allAdapters = listAdapters(adapters);
      const adapter = resolveAdapter(adapters, req.harnessId);

      const fs = createPlanFs(env, [adapter], allAdapters, false);
      const operations: PlannedOperation[] = [
        {
          kind: "skill.toggle",
          summary: `${req.enabled ? "Enable" : "Disable"} '${req.name}' in ${adapter.displayName}`,
          harnessId: adapter.id,
          subject: req.name,
        },
      ];
      const diagnostics: Diagnostic[] = [];

      if (!adapter.capabilities.skills.toggle) {
        diagnostics.push({
          code: "HARNESS_CAPABILITY_UNSUPPORTED",
          severity: "error",
          message: `Harness "${adapter.displayName}" does not support toggling skills.`,
          harnessId: adapter.id,
        });
        return planStore.create({ operations, changes: [], diagnostics });
      }

      const ctx = createAdapterContext(env, adapter, fs);
      const adapterDiags = await adapter.skills.planSetEnabled(
        ctx,
        req.name,
        req.enabled,
      );
      diagnostics.push(...adapterDiags);

      const changes = await fs.changes();
      return planStore.create({ operations, changes, diagnostics });
    },

    async planUninstall(req) {
      assertValidSkillName(req.name);
      const allAdapters = listAdapters(adapters);
      const fs = createPlanFs(env, allAdapters, allAdapters, true);

      const currentRegistry = await registry.read(fs);
      const managed = currentRegistry.skills[req.name];

      if (!managed) {
        const unmanaged = await existsInAnyHarness(env, allAdapters, req.name);
        if (unmanaged) {
          throw new AgentHubError(
            "CONFLICT",
            `Cannot uninstall unmanaged skill "${req.name}". Only managed skills can be uninstalled.`,
            {
              diagnostics: [
                {
                  code: "SKILL_UNMANAGED",
                  severity: "error",
                  message: `Skill "${req.name}" is not managed by Agent Hub and cannot be uninstalled.`,
                  field: "name",
                },
              ],
            },
          );
        }
        throw new AgentHubError(
          "NOT_FOUND",
          `Managed skill "${req.name}" not found.`,
        );
      }

      const operations: PlannedOperation[] = [];
      const diagnostics: Diagnostic[] = [];

      for (const adapter of allAdapters) {
        if (!adapter.capabilities.skills.install) continue;
        const ctx = createAdapterContext(env, adapter, fs);
        const entryPath = join(ctx.paths.skillsDir, req.name);
        const entry = await ctx.fs.lstat(entryPath);

        if (entry) {
          const owned = await isManagedHarnessEntry(
            ctx,
            entryPath,
            entry,
            managed.storePath,
          );
          if (!owned) {
            diagnostics.push({
              code: "SKILL_EXTERNAL_PRESERVED",
              severity: "warning",
              message: `Skill "${req.name}" in ${adapter.displayName} is not linked to Agent Hub's managed store and was left untouched.`,
              harnessId: adapter.id,
              path: entryPath,
            });
            continue;
          }

          const adapterDiags = await adapter.skills.planUninstall(
            ctx,
            req.name,
          );
          diagnostics.push(...adapterDiags);
          operations.push({
            kind: "skill.uninstall",
            summary: `Uninstall '${req.name}' from ${adapter.displayName}`,
            harnessId: adapter.id,
            subject: req.name,
          });
        } else {
          const changesBefore = (await fs.changes()).length;
          const adapterDiags = await adapter.skills.planUninstall(
            ctx,
            req.name,
          );
          const changesAfter = (await fs.changes()).length;
          diagnostics.push(...adapterDiags);
          if (changesAfter > changesBefore || adapterDiags.length > 0) {
            operations.push({
              kind: "skill.uninstall",
              summary: `Uninstall '${req.name}' from ${adapter.displayName}`,
              harnessId: adapter.id,
              subject: req.name,
            });
          }
        }
      }

      const isLinkedLocal =
        managed.source.kind === "local" && managed.source.mode === "link";
      const expectedStoreDir = storeDirFor(env, req.name);
      if (!isLinkedLocal && resolve(managed.storePath) === expectedStoreDir) {
        planRemoveStoredSkill(fs, env, req.name);
      }

      const nextRegistry: RegistryData = structuredClone(currentRegistry);
      delete nextRegistry.skills[req.name];
      registry.write(fs, nextRegistry);

      operations.push({
        kind: "skill.uninstall",
        summary: `Remove '${req.name}' from Agent Hub`,
        subject: req.name,
      });

      const changes = await fs.changes();
      return planStore.create({ operations, changes, diagnostics });
    },
  };
}
