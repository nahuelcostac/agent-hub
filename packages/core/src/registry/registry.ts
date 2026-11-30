import { resolve } from "node:path";
import { parseJsonStrict } from "@agent-hub/config-io";
import {
  AgentHubError,
  type Diagnostic,
  type ManagedMcpServer,
  type ManagedSkill,
  managedMcpServerSchema,
  managedSkillSchema,
  skillNameSchema,
} from "@agent-hub/contracts";
import type { Environment } from "../environment/index.js";
import type { PlanningFs } from "../planning/index.js";

export const REGISTRY_VERSION = 1 as const;
export const REGISTRY_FILE_MODE = 0o600;
export const REGISTRY_DIR_MODE = 0o700;

export interface RegistryData {
  version: 1;
  skills: Record<string, ManagedSkill>;
  mcpServers: Record<string, ManagedMcpServer>;
}

export interface Registry {
  read(fs: PlanningFs): Promise<RegistryData>;
  write(fs: PlanningFs, data: RegistryData): void;
  readonly path: string;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function emptyRegistryData(): RegistryData {
  return {
    version: REGISTRY_VERSION,
    skills: {},
    mcpServers: {},
  };
}

function formatFieldPath(
  prefix: readonly string[],
  issuePath: readonly PropertyKey[],
): string {
  return [...prefix, ...issuePath.map((segment) => String(segment))].join(".");
}

function parseRegistryData(raw: unknown, registryPath: string): RegistryData {
  if (!isPlainObject(raw)) {
    const diagnostic: Diagnostic = {
      code: "REGISTRY_INVALID",
      severity: "error",
      message: "Registry root must be a JSON object.",
      path: registryPath,
    };
    throw new AgentHubError(
      "VALIDATION",
      `Invalid registry format in ${registryPath}`,
      { diagnostics: [diagnostic] },
    );
  }

  const version = raw.version;
  if (
    typeof version === "number" &&
    Number.isInteger(version) &&
    version > REGISTRY_VERSION
  ) {
    const message = `Registry version ${version} is newer than supported version ${REGISTRY_VERSION}. Upgrade Agent Hub to read this registry.`;
    const diagnostic: Diagnostic = {
      code: "REGISTRY_VERSION_UNSUPPORTED",
      severity: "error",
      message,
      path: registryPath,
      field: "version",
    };
    throw new AgentHubError("VALIDATION", message, {
      details: { foundVersion: version, supportedVersion: REGISTRY_VERSION },
      diagnostics: [diagnostic],
    });
  }

  if (version !== REGISTRY_VERSION) {
    const message = `Unsupported or invalid registry version; expected ${REGISTRY_VERSION}.`;
    const diagnostic: Diagnostic = {
      code: "REGISTRY_INVALID",
      severity: "error",
      message,
      path: registryPath,
      field: "version",
    };
    throw new AgentHubError(
      "VALIDATION",
      `Invalid registry version in ${registryPath}`,
      { diagnostics: [diagnostic] },
    );
  }

  const diagnostics: Diagnostic[] = [];
  const validSkills: Array<[string, ManagedSkill]> = [];
  const validMcpServers: Array<[string, ManagedMcpServer]> = [];

  if (!isPlainObject(raw.skills)) {
    diagnostics.push({
      code: "REGISTRY_INVALID",
      severity: "error",
      message: "Registry field 'skills' must be an object.",
      path: registryPath,
      field: "skills",
    });
  } else {
    for (const [key, entry] of Object.entries(raw.skills)) {
      const keyResult = skillNameSchema.safeParse(key);
      if (!keyResult.success) {
        diagnostics.push({
          code: "SKILL_NAME_INVALID",
          severity: "error",
          message: `Invalid skill key "${key}".`,
          path: registryPath,
          field: `skills.${key}`,
        });
        continue;
      }

      const entryResult = managedSkillSchema.safeParse(entry);
      if (!entryResult.success) {
        for (const issue of entryResult.error.issues) {
          diagnostics.push({
            code: "REGISTRY_INVALID",
            severity: "error",
            message: issue.message,
            path: registryPath,
            field: formatFieldPath(["skills", key], issue.path),
          });
        }
        continue;
      }

      if (entryResult.data.name !== key) {
        diagnostics.push({
          code: "REGISTRY_INVALID",
          severity: "error",
          message: `Skill key "${key}" does not match entry name "${entryResult.data.name}".`,
          path: registryPath,
          field: `skills.${key}.name`,
        });
        continue;
      }

      validSkills.push([key, entryResult.data]);
    }
  }

  if (!isPlainObject(raw.mcpServers)) {
    diagnostics.push({
      code: "REGISTRY_INVALID",
      severity: "error",
      message: "Registry field 'mcpServers' must be an object.",
      path: registryPath,
      field: "mcpServers",
    });
  } else {
    for (const [key, entry] of Object.entries(raw.mcpServers)) {
      if (key.length === 0) {
        diagnostics.push({
          code: "REGISTRY_INVALID",
          severity: "error",
          message: "MCP server key must not be empty.",
          path: registryPath,
          field: "mcpServers",
        });
        continue;
      }

      const entryResult = managedMcpServerSchema.safeParse(entry);
      if (!entryResult.success) {
        for (const issue of entryResult.error.issues) {
          diagnostics.push({
            code: "REGISTRY_INVALID",
            severity: "error",
            message: issue.message,
            path: registryPath,
            field: formatFieldPath(["mcpServers", key], issue.path),
          });
        }
        continue;
      }

      if (entryResult.data.name !== key) {
        diagnostics.push({
          code: "REGISTRY_INVALID",
          severity: "error",
          message: `MCP server key "${key}" does not match entry name "${entryResult.data.name}".`,
          path: registryPath,
          field: `mcpServers.${key}.name`,
        });
        continue;
      }

      validMcpServers.push([key, entryResult.data]);
    }
  }

  if (diagnostics.length > 0) {
    throw new AgentHubError(
      "VALIDATION",
      `Invalid registry data in ${registryPath}`,
      { diagnostics },
    );
  }

  return {
    version: REGISTRY_VERSION,
    skills: Object.fromEntries(validSkills),
    mcpServers: Object.fromEntries(validMcpServers),
  };
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (isPlainObject(value)) {
    const entries: Array<[string, unknown]> = [];
    for (const key of Object.keys(value).sort(compareCodeUnits)) {
      const entryValue = value[key];
      if (entryValue !== undefined) {
        entries.push([key, canonicalizeValue(entryValue)]);
      }
    }
    return Object.fromEntries(entries);
  }
  return value;
}

function serializeRegistryData(data: RegistryData): string {
  const canonical = {
    version: data.version,
    skills: canonicalizeValue(data.skills),
    mcpServers: canonicalizeValue(data.mcpServers),
  };
  return `${JSON.stringify(canonical, null, 2)}\n`;
}

export function createRegistry(env: Environment): Registry {
  const registryPath = resolve(env.agentHubHome, "registry.json");

  return {
    path: registryPath,

    async read(fs: PlanningFs): Promise<RegistryData> {
      const text = await fs.readText(registryPath);
      if (text === null) {
        if (await fs.exists(registryPath)) {
          const diagnostic: Diagnostic = {
            code: "REGISTRY_INVALID",
            severity: "error",
            message: "Registry path exists but is not a regular file.",
            path: registryPath,
          };
          throw new AgentHubError(
            "VALIDATION",
            `Registry path is not a readable file: ${registryPath}`,
            { diagnostics: [diagnostic] },
          );
        }
        return emptyRegistryData();
      }

      if (text.trim().length === 0) {
        const diagnostic: Diagnostic = {
          code: "REGISTRY_CORRUPT",
          severity: "error",
          message: "Registry file is empty.",
          path: registryPath,
        };
        throw new AgentHubError(
          "VALIDATION",
          `Registry file contains corrupt JSON: ${registryPath}`,
          { diagnostics: [diagnostic] },
        );
      }

      const parsed = parseJsonStrict(text);
      if ("code" in parsed) {
        const diagnostic: Diagnostic = {
          code: "REGISTRY_CORRUPT",
          severity: "error",
          message: parsed.message,
          path: registryPath,
        };
        throw new AgentHubError(
          "VALIDATION",
          `Registry file contains corrupt JSON: ${registryPath}`,
          { diagnostics: [diagnostic] },
        );
      }

      return parseRegistryData(parsed.value, registryPath);
    },

    write(fs: PlanningFs, data: RegistryData): void {
      const validated = parseRegistryData(data, registryPath);
      // PlanningFs/FileChange currently has no mode metadata field; ApplyEngine (#11)
      // must enforce REGISTRY_DIR_MODE (0700) on agentHubHome and REGISTRY_FILE_MODE (0600) on registry.json.
      fs.writeText(registryPath, serializeRegistryData(validated));
    },
  };
}
