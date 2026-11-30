import { join, resolve } from "node:path";
import {
  AgentHubError,
  type CatalogMcpServer,
  type CatalogSkill,
  type Diagnostic,
  type HarnessId,
  type HarnessInfo,
  type ManagedSkill,
  type McpPresence,
  type McpServer,
  type McpTransport,
  type SecretValue,
  type SkillPresence,
  type SkillSource,
} from "@agent-hub/contracts";
import {
  type AdapterRegistry,
  createAdapterContext,
  type HarnessAdapter,
} from "../adapters/index.js";
import { createPathGuard, type Environment } from "../environment/index.js";
import { createPlanningFs, type PlanningFs } from "../planning/index.js";
import type { Registry } from "../registry/index.js";
import { redactMcpServer, redactText } from "../secrets/index.js";
import { readSkillsLock } from "../sources/skills-lock.js";

export interface CatalogServiceOptions {
  env: Environment;
  adapters: AdapterRegistry | readonly HarnessAdapter[];
  registry: Registry;
}

export type CatalogSkillDetail = CatalogSkill & {
  files: string[];
  skillMd: string;
};

export interface CatalogService {
  harnesses(): Promise<HarnessInfo[]>;
  skills(): Promise<CatalogSkill[]>;
  skill(name: string): Promise<CatalogSkillDetail>;
  mcp(): Promise<CatalogMcpServer[]>;
  diagnostics(): readonly Diagnostic[];
}

interface HarnessDiagnosticState {
  detect: Diagnostic[];
  skills: Diagnostic[];
  mcp: Diagnostic[];
}

interface ObservedSkills {
  skills: CatalogSkill[];
  managedByName: Record<string, ManagedSkill>;
  presencesByName: Map<string, SkillPresence[]>;
  readFs: PlanningFs;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function listAdapters(
  adapters: AdapterRegistry | readonly HarnessAdapter[],
): readonly HarnessAdapter[] {
  return "list" in adapters ? adapters.list() : adapters;
}

function createReadOnlyFs(env: Environment): PlanningFs {
  const guard = createPathGuard({
    writableRoots: [],
    neverTouch: [],
    sandboxRoot: env.sandbox ? env.homeDir : undefined,
  });
  return createPlanningFs(env, guard);
}

function formatErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(error);
  return redactText(raw, []);
}

function toAdapterErrorDiagnostic(
  harnessId: HarnessId,
  operation: "detect" | "skills.list" | "mcp.list",
  error: unknown,
  code = "ADAPTER_ERROR",
): Diagnostic {
  return {
    code,
    severity: "error",
    message: `Adapter "${harnessId}" failed during ${operation}: ${formatErrorMessage(error)}`,
    harnessId,
  };
}

function cloneSkillSource(source: SkillSource): SkillSource {
  return structuredClone(source);
}

function secretValuesEqual(a: SecretValue, b: SecretValue): boolean {
  if (typeof a === "string" && typeof b === "string") {
    return a === b;
  }
  if (typeof a === "object" && typeof b === "object") {
    return a.fromEnv === b.fromEnv;
  }
  return false;
}

function secretRecordsEqual(
  a: Readonly<Record<string, SecretValue>>,
  b: Readonly<Record<string, SecretValue>>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.hasOwn(b, key)) return false;
    const valA = a[key];
    const valB = b[key];
    if (valA === undefined || valB === undefined) return false;
    if (!secretValuesEqual(valA, valB)) return false;
  }
  return true;
}

function stringArraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function diffMcpTransports(a: McpTransport, b: McpTransport): string[] {
  if (a.type !== b.type) {
    return ["transport.type"];
  }
  const diffs: string[] = [];
  if (a.type === "stdio" && b.type === "stdio") {
    if (a.command !== b.command) diffs.push("transport.command");
    if (!stringArraysEqual(a.args, b.args)) diffs.push("transport.args");
    if (!secretRecordsEqual(a.env, b.env)) diffs.push("transport.env");
    if (a.cwd !== b.cwd) diffs.push("transport.cwd");
    return diffs;
  }
  if (a.type === "http" && b.type === "http") {
    if (a.url !== b.url) diffs.push("transport.url");
    if (!secretRecordsEqual(a.headers, b.headers)) {
      diffs.push("transport.headers");
    }
    if (a.bearerTokenEnvVar !== b.bearerTokenEnvVar) {
      diffs.push("transport.bearerTokenEnvVar");
    }
    return diffs;
  }
  return ["transport"];
}

function detectSkillConflicts(
  name: string,
  presences: readonly SkillPresence[],
): Diagnostic[] {
  if (presences.length < 2) return [];
  const first = presences[0];
  if (!first) return [];

  const baseRealDir = resolve(first.realDir);
  const conflicts: Diagnostic[] = [];

  for (let i = 1; i < presences.length; i += 1) {
    const presence = presences[i];
    if (!presence) continue;
    const realDir = resolve(presence.realDir);
    if (realDir !== baseRealDir) {
      conflicts.push({
        code: "SKILL_CONTENT_CONFLICT",
        severity: "warning",
        message: `Skill "${name}" resolves to different directories in ${first.harnessId} (${baseRealDir}) and ${presence.harnessId} (${realDir}).`,
        harnessId: presence.harnessId,
        path: presence.dir,
      });
    }
  }

  return conflicts;
}

function detectMcpConflicts(
  name: string,
  presences: readonly McpPresence[],
): Diagnostic[] {
  if (presences.length < 2) return [];
  const first = presences[0];
  if (!first) return [];

  const conflicts: Diagnostic[] = [];

  for (let i = 1; i < presences.length; i += 1) {
    const presence = presences[i];
    if (!presence) continue;
    const diffFields = diffMcpTransports(
      first.server.transport,
      presence.server.transport,
    );
    if (diffFields.length > 0) {
      conflicts.push({
        code: "MCP_DEFINITION_CONFLICT",
        severity: "warning",
        message: `MCP server "${name}" has conflicting definitions in ${first.harnessId} and ${presence.harnessId} (${diffFields.join(", ")}).`,
        harnessId: presence.harnessId,
        path: presence.file,
        field: diffFields[0],
      });
    }
  }

  return conflicts;
}

function toCanonicalMcpServer(server: McpServer): McpServer {
  return {
    name: server.name,
    ...(server.description !== undefined
      ? { description: server.description }
      : {}),
    transport: server.transport,
  };
}

async function collectSkillFiles(
  fs: PlanningFs,
  rootDir: string,
): Promise<string[]> {
  const files: string[] = [];

  async function walk(currentDir: string, prefix: string): Promise<void> {
    const entries = (await fs.readdir(currentDir)).sort(compareCodeUnits);
    for (const entryName of entries) {
      const entryPath = join(currentDir, entryName);
      const relPosix = prefix ? `${prefix}/${entryName}` : entryName;
      const stat = await fs.lstat(entryPath);
      if (!stat) continue;
      if (stat.kind === "dir") {
        await walk(entryPath, relPosix);
      } else {
        files.push(relPosix);
      }
    }
  }

  await walk(rootDir, "");
  return files;
}

async function resolveSkillContentDir(
  fs: PlanningFs,
  managed: ManagedSkill | undefined,
  presences: readonly SkillPresence[],
): Promise<string | null> {
  const candidates: string[] = [];
  if (managed) {
    candidates.push(managed.storePath);
  }
  for (const presence of presences) {
    candidates.push(presence.realDir, presence.dir);
  }

  for (const candidate of candidates) {
    const resolved = await fs.realpath(candidate);
    if (!resolved) continue;
    const stat = await fs.lstat(resolved);
    if (stat?.kind === "dir") {
      return resolved;
    }
  }

  return null;
}

function selectPrimaryPresence(
  presences: readonly SkillPresence[],
): SkillPresence | undefined {
  return presences.find((entry) => !entry.readOnly) ?? presences[0];
}

export function createCatalogService({
  env,
  adapters,
  registry,
}: CatalogServiceOptions): CatalogService {
  const harnessDiagnostics = new Map<HarnessId, HarnessDiagnosticState>();
  let lastSkillsLockDiagnostics: Diagnostic[] = [];

  function getHarnessState(id: HarnessId): HarnessDiagnosticState {
    let state = harnessDiagnostics.get(id);
    if (!state) {
      state = { detect: [], skills: [], mcp: [] };
      harnessDiagnostics.set(id, state);
    }
    return state;
  }

  async function observeSkills(): Promise<ObservedSkills> {
    const adapterList = listAdapters(adapters);
    const readFs = createReadOnlyFs(env);
    const [registryData, skillsLock] = await Promise.all([
      registry.read(readFs),
      readSkillsLock(env, readFs),
    ]);
    lastSkillsLockDiagnostics = skillsLock.diagnostics;

    const presencesByHarness = new Map<
      HarnessId,
      Map<string, SkillPresence[]>
    >();
    const presencesByName = new Map<string, SkillPresence[]>();

    for (const adapter of adapterList) {
      const state = getHarnessState(adapter.id);
      const byName = new Map<string, SkillPresence[]>();
      presencesByHarness.set(adapter.id, byName);

      try {
        const ctx = createAdapterContext(env, adapter);
        const listed = await adapter.skills.list(ctx);
        const plannedChanges = await ctx.fs.changes();
        if (plannedChanges.length > 0) {
          state.skills = [
            {
              code: "ADAPTER_READ_ONLY_VIOLATION",
              severity: "error",
              message: `Adapter "${adapter.id}" planned ${plannedChanges.length} change(s) during read-only skills.list().`,
              harnessId: adapter.id,
            },
          ];
          continue;
        }

        state.skills = [];
        for (const presence of listed) {
          const harnessEntries = byName.get(presence.name);
          if (harnessEntries) {
            harnessEntries.push(presence);
          } else {
            byName.set(presence.name, [presence]);
          }

          const allEntries = presencesByName.get(presence.name);
          if (allEntries) {
            allEntries.push(presence);
          } else {
            presencesByName.set(presence.name, [presence]);
          }
        }
      } catch (error) {
        state.skills = [
          toAdapterErrorDiagnostic(adapter.id, "skills.list", error),
        ];
      }
    }

    const readChanges = await readFs.changes();
    if (readChanges.length > 0) {
      throw new AgentHubError(
        "INTERNAL",
        "Catalog skill observation unexpectedly planned filesystem changes.",
      );
    }

    const names = new Set<string>([
      ...Object.keys(registryData.skills),
      ...presencesByName.keys(),
    ]);
    const sortedNames = [...names].sort(compareCodeUnits);

    const skills: CatalogSkill[] = sortedNames.map((name) => {
      const managedSkill = registryData.skills[name];
      const managed = managedSkill !== undefined;
      const allPresences = presencesByName.get(name) ?? [];

      let source: SkillSource;
      if (managed) {
        source = cloneSkillSource(managedSkill.source);
      } else if (Object.hasOwn(skillsLock.entries, name)) {
        source = {
          kind: "skills-cli",
          lockEntry: structuredClone(skillsLock.entries[name] ?? {}),
        };
      } else {
        source = { kind: "unknown" };
      }

      const descriptionFromPresence = allPresences.find(
        (presence) =>
          presence.manifest?.description !== undefined &&
          presence.manifest.description.length > 0,
      )?.manifest?.description;
      const description =
        (managedSkill?.manifest.description.length
          ? managedSkill.manifest.description
          : undefined) ??
        descriptionFromPresence ??
        managedSkill?.manifest.description ??
        "";

      const harnesses: CatalogSkill["harnesses"] = {};

      for (const adapter of adapterList) {
        const harnessPresences =
          presencesByHarness.get(adapter.id)?.get(name) ?? [];
        const primary = selectPrimaryPresence(harnessPresences);
        if (!primary) {
          harnesses[adapter.id] = { state: "absent" };
        } else {
          harnesses[adapter.id] = {
            state: primary.state,
            dir: primary.dir,
            readOnly: primary.readOnly,
          };
        }
      }

      return {
        name,
        description,
        managed,
        source,
        harnesses,
        conflicts: detectSkillConflicts(name, allPresences),
      };
    });

    return {
      skills,
      managedByName: registryData.skills,
      presencesByName,
      readFs,
    };
  }

  return {
    async harnesses(): Promise<HarnessInfo[]> {
      const adapterList = listAdapters(adapters);
      const results: HarnessInfo[] = [];

      for (const adapter of adapterList) {
        const state = getHarnessState(adapter.id);
        const listDiagnostics = [...state.skills, ...state.mcp];

        try {
          const info = await adapter.detect(env);
          state.detect = [];
          results.push({
            ...info,
            diagnostics: [...info.diagnostics, ...listDiagnostics],
          });
        } catch (error) {
          const detectDiagnostic = toAdapterErrorDiagnostic(
            adapter.id,
            "detect",
            error,
          );
          state.detect = [detectDiagnostic];

          let configRoot = env.homeDir;
          let files: Record<string, string> = {};
          try {
            const paths = adapter.resolvePaths(env);
            configRoot = paths.configRoot;
            files = { ...paths.files };
          } catch {
            // Fall back to homeDir and empty files when resolvePaths also fails.
          }

          results.push({
            id: adapter.id,
            displayName: adapter.displayName,
            installed: false,
            configRoot,
            files,
            capabilities: adapter.capabilities,
            docsUrl: adapter.docsUrl,
            diagnostics: [detectDiagnostic, ...listDiagnostics],
          });
        }
      }

      return results;
    },

    async skills(): Promise<CatalogSkill[]> {
      const observed = await observeSkills();
      return observed.skills;
    },

    async skill(name: string): Promise<CatalogSkillDetail> {
      const observed = await observeSkills();
      const catalogSkill = observed.skills.find((item) => item.name === name);
      if (!catalogSkill) {
        throw new AgentHubError("NOT_FOUND", `Skill "${name}" not found.`);
      }

      const contentDir = await resolveSkillContentDir(
        observed.readFs,
        observed.managedByName[name],
        observed.presencesByName.get(name) ?? [],
      );

      if (!contentDir) {
        return {
          ...catalogSkill,
          files: [],
          skillMd: "",
        };
      }

      const [files, skillMdText] = await Promise.all([
        collectSkillFiles(observed.readFs, contentDir),
        observed.readFs.readText(join(contentDir, "SKILL.md")),
      ]);

      return {
        ...catalogSkill,
        files,
        skillMd: skillMdText ?? "",
      };
    },

    async mcp(): Promise<CatalogMcpServer[]> {
      const adapterList = listAdapters(adapters);
      const readFs = createReadOnlyFs(env);
      const registryData = await registry.read(readFs);

      const presencesByHarness = new Map<HarnessId, Map<string, McpPresence>>();
      const presencesByName = new Map<string, McpPresence[]>();
      const failedAdapters = new Set<HarnessId>();

      for (const adapter of adapterList) {
        const state = getHarnessState(adapter.id);
        const byName = new Map<string, McpPresence>();
        presencesByHarness.set(adapter.id, byName);

        try {
          const ctx = createAdapterContext(env, adapter);
          const listed = await adapter.mcp.list(ctx);
          const plannedChanges = await ctx.fs.changes();
          if (plannedChanges.length > 0) {
            failedAdapters.add(adapter.id);
            state.mcp = [
              {
                code: "ADAPTER_READ_ONLY_VIOLATION",
                severity: "error",
                message: `Adapter "${adapter.id}" planned ${plannedChanges.length} change(s) during read-only mcp.list().`,
                harnessId: adapter.id,
              },
            ];
            continue;
          }

          state.mcp = [];
          for (const presence of listed) {
            if (!byName.has(presence.name)) {
              byName.set(presence.name, presence);
            }
            const allEntries = presencesByName.get(presence.name);
            if (allEntries) {
              allEntries.push(presence);
            } else {
              presencesByName.set(presence.name, [presence]);
            }
          }
        } catch (error) {
          failedAdapters.add(adapter.id);
          state.mcp = [toAdapterErrorDiagnostic(adapter.id, "mcp.list", error)];
        }
      }

      const readChanges = await readFs.changes();
      if (readChanges.length > 0) {
        throw new AgentHubError(
          "INTERNAL",
          "Catalog MCP observation unexpectedly planned filesystem changes.",
        );
      }

      const names = new Set<string>([
        ...Object.keys(registryData.mcpServers),
        ...presencesByName.keys(),
      ]);
      const sortedNames = [...names].sort(compareCodeUnits);

      return sortedNames.map((name) => {
        const managedServer = registryData.mcpServers[name];
        const managed = managedServer !== undefined;
        const allPresences = presencesByName.get(name) ?? [];

        const firstPresence = allPresences[0];
        let rawServer: McpServer;
        if (managed) {
          rawServer = toCanonicalMcpServer(managedServer);
        } else if (firstPresence) {
          rawServer = toCanonicalMcpServer(firstPresence.server);
        } else {
          throw new AgentHubError(
            "INTERNAL",
            `No definition found for MCP server "${name}".`,
          );
        }

        const harnesses: CatalogMcpServer["harnesses"] = {};

        for (const adapter of adapterList) {
          const presence = presencesByHarness.get(adapter.id)?.get(name);
          if (presence) {
            harnesses[adapter.id] = {
              state: presence.enabled ? "enabled" : "disabled",
            };
          } else if (
            managed &&
            !failedAdapters.has(adapter.id) &&
            !adapter.capabilities.mcp.disableInPlace &&
            managedServer.targets[adapter.id]?.enabled === false
          ) {
            harnesses[adapter.id] = { state: "disabled" };
          } else {
            harnesses[adapter.id] = { state: "absent" };
          }
        }

        return {
          name,
          managed,
          server: redactMcpServer(rawServer),
          harnesses,
          conflicts: detectMcpConflicts(name, allPresences),
        };
      });
    },

    diagnostics(): readonly Diagnostic[] {
      const adapterList = listAdapters(adapters);
      const collected: Diagnostic[] = [...lastSkillsLockDiagnostics];
      for (const adapter of adapterList) {
        const state = harnessDiagnostics.get(adapter.id);
        if (state) {
          collected.push(...state.detect, ...state.skills, ...state.mcp);
        }
      }
      return collected;
    },
  };
}
