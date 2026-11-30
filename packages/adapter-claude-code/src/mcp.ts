import { editJson, readJsonPath } from "@agent-hub/config-io";
import {
  AgentHubError,
  type Diagnostic,
  MCP_NAME_RE,
  type McpPresence,
  type McpServer,
} from "@agent-hub/contracts";
import type { AdapterContext, HarnessAdapter } from "@agent-hub/core";
import {
  CLAUDE_CODE_ID,
  fromClaudeMcpEntry,
  getUnsupportedNativeTransport,
  isPlainRecord,
  toClaudeMcpEntry,
} from "./mcp-mapping.js";

function errorDiagnostic(
  code: string,
  message: string,
  path: string,
  field?: string,
): Diagnostic {
  return {
    code,
    severity: "error",
    message,
    harnessId: CLAUDE_CODE_ID,
    path,
    ...(field !== undefined ? { field } : {}),
  };
}

function getMcpFilePath(ctx: AdapterContext): string {
  const mcpFile = ctx.paths.files.mcp;
  if (!mcpFile) {
    throw new AgentHubError(
      "INTERNAL",
      "Claude Code adapter paths are missing the MCP config file.",
    );
  }
  return mcpFile;
}

export async function listClaudeMcpServers(
  ctx: AdapterContext,
): Promise<McpPresence[]> {
  const file = getMcpFilePath(ctx);
  const text = await ctx.fs.readText(file);
  if (text === null) return [];

  const result = readJsonPath(text, ["mcpServers"]);
  if ("code" in result) {
    throw new AgentHubError("VALIDATION", result.message, {
      diagnostics: [errorDiagnostic(result.code, result.message, file)],
    });
  }

  if (!isPlainRecord(result.value)) return [];

  const presences: McpPresence[] = [];
  for (const [name, rawEntry] of Object.entries(result.value)) {
    const presence = fromClaudeMcpEntry(name, rawEntry, file);
    if (presence !== null) {
      presences.push(presence);
    }
  }
  return presences;
}

export async function planRemoveClaudeMcpServer(
  ctx: AdapterContext,
  name: string,
): Promise<Diagnostic[]> {
  const file = getMcpFilePath(ctx);
  const text = await ctx.fs.readText(file);
  if (text === null) return [];

  const existing = readJsonPath(text, ["mcpServers", name]);
  if ("code" in existing) {
    return [errorDiagnostic(existing.code, existing.message, file)];
  }
  if (existing.value === undefined) return [];

  const edited = editJson(text, [
    { path: ["mcpServers", name], value: undefined },
  ]);
  if (typeof edited !== "string") {
    return [errorDiagnostic(edited.code, edited.message, file)];
  }

  if (edited !== text) {
    ctx.fs.writeText(file, edited, { harnessId: CLAUDE_CODE_ID });
  }
  return [];
}

export async function planUpsertClaudeMcpServer(
  ctx: AdapterContext,
  server: McpServer,
  opts: { enabled: boolean },
): Promise<Diagnostic[]> {
  if (!opts.enabled) {
    return planRemoveClaudeMcpServer(ctx, server.name);
  }

  const file = getMcpFilePath(ctx);
  const text = await ctx.fs.readText(file);

  const existing = readJsonPath(text ?? undefined, ["mcpServers", server.name]);
  if ("code" in existing) {
    return [errorDiagnostic(existing.code, existing.message, file)];
  }

  const isExistingEntry = existing.value !== undefined;
  if (!isExistingEntry && !MCP_NAME_RE.test(server.name)) {
    return [
      errorDiagnostic(
        "MCP_NAME_INVALID",
        `Invalid MCP server name "${server.name}". New names must match ${MCP_NAME_RE.source}.`,
        file,
        "name",
      ),
    ];
  }

  if (isExistingEntry) {
    const unsupportedTransport = getUnsupportedNativeTransport(existing.value);
    if (unsupportedTransport !== null) {
      return [
        errorDiagnostic(
          "MCP_TRANSPORT_UNSUPPORTED",
          `Cannot update MCP server "${server.name}" with unsupported transport "${unsupportedTransport}"; entry is read-only.`,
          file,
          "transport.type",
        ),
      ];
    }
  }

  const { entry, diagnostics } = toClaudeMcpEntry(server, existing.value, file);
  const sourceText = text ?? "{\n}\n";
  const edited = editJson(sourceText, [
    { path: ["mcpServers", server.name], value: entry },
  ]);
  if (typeof edited !== "string") {
    return [...diagnostics, errorDiagnostic(edited.code, edited.message, file)];
  }

  if (text === null || edited !== text) {
    ctx.fs.writeText(file, edited, { harnessId: CLAUDE_CODE_ID });
  }
  return diagnostics;
}

export async function planSetEnabledClaudeMcpServer(
  ctx: AdapterContext,
  name: string,
  enabled: boolean,
): Promise<Diagnostic[]> {
  if (!enabled) {
    return planRemoveClaudeMcpServer(ctx, name);
  }

  const file = getMcpFilePath(ctx);
  const text = await ctx.fs.readText(file);
  const existing = readJsonPath(text ?? undefined, ["mcpServers", name]);
  if ("code" in existing) {
    return [errorDiagnostic(existing.code, existing.message, file)];
  }

  if (existing.value !== undefined) {
    return [];
  }

  return [
    errorDiagnostic(
      "MCP_DEFINITION_REQUIRED",
      `Cannot enable MCP server "${name}" in Claude Code without its full definition; use planUpsert instead.`,
      file,
      "name",
    ),
  ];
}

export const claudeCodeMcpAdapter: HarnessAdapter["mcp"] = {
  list: listClaudeMcpServers,
  planUpsert: planUpsertClaudeMcpServer,
  planRemove: planRemoveClaudeMcpServer,
  planSetEnabled: planSetEnabledClaudeMcpServer,
};
