import { isAbsolute, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  editToml,
  parseToml,
  type TomlOperation,
  type TomlTable,
  type TomlValue,
} from "@agent-hub/config-io";
import {
  AgentHubError,
  type Diagnostic,
  MCP_NAME_RE,
  type McpPresence,
} from "@agent-hub/contracts";
import type { AdapterContext, HarnessAdapter } from "@agent-hub/core";
import {
  isTomlTable,
  managedFields,
  readNativeExtras,
  readTransport,
  writeTransport,
} from "./mcp-mapping.js";

const harnessId = "codex";
const rootKey = "mcp_servers";
const codexName = /^[A-Za-z0-9_:@/.-]+$/;

async function readConfig(ctx: AdapterContext) {
  const file = ctx.paths.files.config;
  const stat = await ctx.fs.lstat(file);
  if (stat && stat.kind !== "file") {
    throw new AgentHubError(
      stat.kind === "symlink" ? "PATH_FORBIDDEN" : "VALIDATION",
      "Codex config.toml must be a regular file.",
    );
  }
  if (stat && ctx.env.sandbox) {
    const root = (await ctx.fs.realpath(ctx.env.homeDir)) ?? ctx.env.homeDir;
    const target = await ctx.fs.realpath(file);
    if (target) {
      const suffix = relative(root, target);
      if (
        suffix === ".." ||
        suffix.startsWith(`..${sep}`) ||
        isAbsolute(suffix)
      ) {
        throw new AgentHubError(
          "PATH_FORBIDDEN",
          "Codex config.toml is outside the sandbox.",
        );
      }
    }
  }

  const text = (await ctx.fs.readText(file)) ?? "";
  const result = parseToml(text);
  if ("code" in result) {
    throw new AgentHubError("VALIDATION", result.message, {
      diagnostics: [result],
    });
  }
  const servers = result.value[rootKey];
  if (servers !== undefined && !isTomlTable(servers)) {
    throw new AgentHubError(
      "VALIDATION",
      "Codex mcp_servers must be a TOML table.",
    );
  }
  return { file, text, servers: servers ?? {} };
}

function planningError(code: string, message: string): Diagnostic {
  return { code, severity: "error", message };
}

type PlannedEdit =
  | { operations: TomlOperation[] }
  | { diagnostics: Diagnostic[] };

async function planEdit(
  ctx: AdapterContext,
  name: string,
  plan: (current: TomlValue | undefined, path: string[]) => PlannedEdit,
): Promise<Diagnostic[]> {
  const file = ctx.paths.files.config;
  const withLocation = (diagnostic: Diagnostic) => ({
    ...diagnostic,
    harnessId,
    path: file,
  });
  try {
    const { text, servers } = await readConfig(ctx);
    const current = Object.hasOwn(servers, name) ? servers[name] : undefined;
    const change = plan(current, [rootKey, name]);
    if ("diagnostics" in change) return change.diagnostics.map(withLocation);
    const result = editToml(text, change.operations);
    if (typeof result !== "string") return [withLocation(result)];
    if (result !== text) ctx.fs.writeText(file, result, { harnessId });
    return [];
  } catch (error) {
    if (!(error instanceof AgentHubError)) throw error;
    return (
      error.diagnostics ?? [planningError(error.code, error.message)]
    ).map(withLocation);
  }
}

function deleteValue(path: string[], value: TomlValue): TomlOperation[] {
  // The range editor deletes tables. Convert a scalar or array at this path
  // to an empty table within the same edit so its assignment can be removed.
  return [
    ...(isTomlTable(value) ? [] : [{ op: "setKey" as const, path, value: {} }]),
    { op: "deleteTable", path },
  ];
}

function updateTable(
  path: string[],
  current: TomlTable,
  desired: TomlTable,
  sameTransport: boolean,
): TomlOperation[] {
  const operations: TomlOperation[] = [];
  for (const field of managedFields) {
    const before = current[field];
    const after = desired[field];
    if (isDeepStrictEqual(before, after)) continue;
    const fieldPath = [...path, field];

    if (after === undefined) {
      if (before === undefined) continue;
      if (
        sameTransport &&
        (Array.isArray(before) || isTomlTable(before)) &&
        Object.keys(before).length === 0
      )
        continue;
      operations.push(...deleteValue(fieldPath, before));
    } else if (isTomlTable(before) && isTomlTable(after)) {
      for (const [key, value] of Object.entries(before)) {
        if (!Object.hasOwn(after, key)) {
          operations.push(...deleteValue([...fieldPath, key], value));
        }
      }
      for (const [key, value] of Object.entries(after)) {
        operations.push({ op: "setKey", path: [...fieldPath, key], value });
      }
    } else {
      operations.push({ op: "setKey", path: fieldPath, value: after });
    }
  }
  return operations;
}

export const codexMcp: HarnessAdapter["mcp"] = {
  async list(ctx) {
    const { file, servers } = await readConfig(ctx);
    const presences: McpPresence[] = [];
    for (const [name, table] of Object.entries(servers)) {
      if (!isTomlTable(table)) continue;
      const transport = readTransport(table);
      if (!transport) continue;
      presences.push({
        harnessId,
        name,
        server: { name, transport },
        enabled: table.enabled !== false,
        nativeExtras: readNativeExtras(table),
        file,
        diagnostics: codexName.test(name)
          ? []
          : [
              {
                code: "MCP_NAME_UNSUPPORTED",
                severity: "warning",
                message: "Codex cannot start an MCP server with this name.",
                field: "name",
                path: file,
                harnessId,
              },
            ],
      });
    }
    return presences;
  },

  planUpsert(ctx, { name, transport }, { enabled }) {
    return planEdit(ctx, name, (current, path) => {
      if (current === undefined && !MCP_NAME_RE.test(name)) {
        return {
          diagnostics: [
            planningError("VALIDATION", "Invalid MCP server name."),
          ],
        };
      }
      if (current !== undefined && !isTomlTable(current)) {
        return {
          diagnostics: [
            planningError("VALIDATION", "The MCP server must be a TOML table."),
          ],
        };
      }
      const result = writeTransport(transport, current ?? {});
      if ("diagnostics" in result) return result;
      const desired = result.value;
      if (!enabled || (current && Object.hasOwn(current, "enabled")))
        desired.enabled = enabled;
      return {
        operations: current
          ? updateTable(
              path,
              current,
              desired,
              readTransport(current)?.type === transport.type,
            )
          : [{ op: "setTable", path, value: desired }],
      };
    });
  },

  planRemove(ctx, name) {
    return planEdit(ctx, name, (current, path) => ({
      operations: current === undefined ? [] : deleteValue(path, current),
    }));
  },

  planSetEnabled(ctx, name, enabled) {
    return planEdit(ctx, name, (current, path) => {
      if (!isTomlTable(current)) {
        return {
          diagnostics: [planningError("NOT_FOUND", "MCP server not found.")],
        };
      }
      return {
        operations:
          enabled && !Object.hasOwn(current, "enabled")
            ? []
            : [{ op: "setKey", path: [...path, "enabled"], value: enabled }],
      };
    });
  },
};
