import type {
  Diagnostic,
  McpPresence,
  McpServer,
  SecretValue,
} from "@agent-hub/contracts";

export const CLAUDE_CODE_ID = "claude-code" as const;

const WHOLE_ENV_VAR_RE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;
const BEARER_ENV_VAR_RE = /^Bearer \$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;
const MODELED_NATIVE_KEYS = new Set([
  "type",
  "command",
  "args",
  "env",
  "url",
  "headers",
]);

export function isPlainRecord(
  value: unknown,
): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseClaudeSecretValue(raw: string): SecretValue {
  const match = WHOLE_ENV_VAR_RE.exec(raw);
  if (match?.[1]) {
    return { fromEnv: match[1] };
  }
  return raw;
}

export function formatClaudeSecretValue(value: SecretValue): string {
  return typeof value === "string" ? value : `\${${value.fromEnv}}`;
}

export function getUnsupportedNativeTransport(entry: unknown): string | null {
  if (!isPlainRecord(entry)) return null;
  const rawType = entry.type;
  if (
    rawType === undefined ||
    rawType === "stdio" ||
    rawType === "http" ||
    rawType === "streamable-http"
  ) {
    return null;
  }
  return typeof rawType === "string" ? rawType : String(rawType);
}

export function extractNativeExtras(
  entry: unknown,
  opts: { keepType?: boolean } = {},
): Record<string, unknown> {
  if (!isPlainRecord(entry)) return {};
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entry)) {
    if (MODELED_NATIVE_KEYS.has(key)) {
      if (opts.keepType && key === "type") {
        extras[key] = value;
      }
      continue;
    }
    extras[key] = value;
  }
  return extras;
}

function parseClaudeHeaders(
  rawHeaders: unknown,
  file: string,
  diagnostics: Diagnostic[],
): { headers: Record<string, SecretValue>; bearerTokenEnvVar?: string } {
  const headers: Record<string, SecretValue> = {};
  let bearerTokenEnvVar: string | undefined;

  if (rawHeaders === undefined) {
    return { headers };
  }

  if (!isPlainRecord(rawHeaders)) {
    diagnostics.push({
      code: "MCP_ENTRY_INVALID",
      severity: "warning",
      message: "Expected MCP headers to be an object; ignoring invalid value.",
      harnessId: CLAUDE_CODE_ID,
      path: file,
      field: "transport.headers",
    });
    return { headers };
  }

  for (const [key, value] of Object.entries(rawHeaders)) {
    if (typeof value !== "string") {
      diagnostics.push({
        code: "MCP_ENTRY_INVALID",
        severity: "warning",
        message: `Expected MCP header "${key}" to be a string; ignoring invalid value.`,
        harnessId: CLAUDE_CODE_ID,
        path: file,
        field: `transport.headers.${key}`,
      });
      continue;
    }

    if (key.toLowerCase() === "authorization") {
      const bearerMatch = BEARER_ENV_VAR_RE.exec(value);
      if (bearerMatch?.[1]) {
        bearerTokenEnvVar = bearerMatch[1];
        continue;
      }
    }

    headers[key] = parseClaudeSecretValue(value);
  }

  return bearerTokenEnvVar !== undefined
    ? { headers, bearerTokenEnvVar }
    : { headers };
}

export function fromClaudeMcpEntry(
  name: string,
  rawEntry: unknown,
  file: string,
): McpPresence | null {
  if (name.length === 0 || !isPlainRecord(rawEntry)) return null;

  const diagnostics: Diagnostic[] = [];
  const unsupportedTransport = getUnsupportedNativeTransport(rawEntry);

  if (unsupportedTransport !== null) {
    diagnostics.push({
      code: "MCP_TRANSPORT_UNSUPPORTED",
      severity: "warning",
      message: `MCP transport "${unsupportedTransport}" for server "${name}" is not supported by Agent Hub and is read-only.`,
      harnessId: CLAUDE_CODE_ID,
      path: file,
      field: "transport.type",
    });

    const { headers, bearerTokenEnvVar } = parseClaudeHeaders(
      rawEntry.headers,
      file,
      diagnostics,
    );
    const url =
      typeof rawEntry.url === "string" && rawEntry.url.length > 0
        ? rawEntry.url
        : `unsupported://${unsupportedTransport}`;

    return {
      harnessId: CLAUDE_CODE_ID,
      name,
      enabled: true,
      server: {
        name,
        transport: {
          type: "http",
          url,
          headers,
          ...(bearerTokenEnvVar !== undefined ? { bearerTokenEnvVar } : {}),
        },
      },
      nativeExtras: extractNativeExtras(rawEntry, { keepType: true }),
      file,
      diagnostics,
    };
  }

  const rawType = rawEntry.type;
  if (rawType === undefined || rawType === "stdio") {
    if (typeof rawEntry.command !== "string" || rawEntry.command.length === 0) {
      return null;
    }

    const args: string[] = [];
    if (rawEntry.args !== undefined) {
      if (!Array.isArray(rawEntry.args)) {
        diagnostics.push({
          code: "MCP_ENTRY_INVALID",
          severity: "warning",
          message: "Expected MCP args to be an array; ignoring invalid value.",
          harnessId: CLAUDE_CODE_ID,
          path: file,
          field: "transport.args",
        });
      } else {
        for (const item of rawEntry.args) {
          if (typeof item === "string") {
            args.push(item);
          } else {
            diagnostics.push({
              code: "MCP_ENTRY_INVALID",
              severity: "warning",
              message:
                "Expected MCP args items to be strings; ignoring non-string item.",
              harnessId: CLAUDE_CODE_ID,
              path: file,
              field: "transport.args",
            });
          }
        }
      }
    }

    const env: Record<string, SecretValue> = {};
    if (rawEntry.env !== undefined) {
      if (!isPlainRecord(rawEntry.env)) {
        diagnostics.push({
          code: "MCP_ENTRY_INVALID",
          severity: "warning",
          message: "Expected MCP env to be an object; ignoring invalid value.",
          harnessId: CLAUDE_CODE_ID,
          path: file,
          field: "transport.env",
        });
      } else {
        for (const [key, value] of Object.entries(rawEntry.env)) {
          if (typeof value === "string") {
            env[key] = parseClaudeSecretValue(value);
          } else {
            diagnostics.push({
              code: "MCP_ENTRY_INVALID",
              severity: "warning",
              message: `Expected MCP env "${key}" to be a string; ignoring invalid value.`,
              harnessId: CLAUDE_CODE_ID,
              path: file,
              field: `transport.env.${key}`,
            });
          }
        }
      }
    }

    return {
      harnessId: CLAUDE_CODE_ID,
      name,
      enabled: true,
      server: {
        name,
        transport: {
          type: "stdio",
          command: rawEntry.command,
          args,
          env,
        },
      },
      nativeExtras: extractNativeExtras(rawEntry),
      file,
      diagnostics,
    };
  }

  // HTTP ("http" or alias "streamable-http")
  if (typeof rawEntry.url !== "string" || rawEntry.url.length === 0) {
    return null;
  }

  const { headers, bearerTokenEnvVar } = parseClaudeHeaders(
    rawEntry.headers,
    file,
    diagnostics,
  );

  return {
    harnessId: CLAUDE_CODE_ID,
    name,
    enabled: true,
    server: {
      name,
      transport: {
        type: "http",
        url: rawEntry.url,
        headers,
        ...(bearerTokenEnvVar !== undefined ? { bearerTokenEnvVar } : {}),
      },
    },
    nativeExtras: extractNativeExtras(rawEntry),
    file,
    diagnostics,
  };
}

export function toClaudeMcpEntry(
  server: McpServer,
  existing: unknown,
  file: string,
): { entry: Record<string, unknown>; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const nativeExtras = extractNativeExtras(existing);
  const canonical: Record<string, unknown> = {};

  if (server.transport.type === "stdio") {
    canonical.type = "stdio";
    canonical.command = server.transport.command;

    if (server.transport.args.length > 0) {
      canonical.args = [...server.transport.args];
    }

    const envEntries = Object.entries(server.transport.env);
    if (envEntries.length > 0) {
      const nativeEnv: Record<string, string> = {};
      for (const [key, value] of envEntries) {
        nativeEnv[key] = formatClaudeSecretValue(value);
      }
      canonical.env = nativeEnv;
    }

    if (server.transport.cwd !== undefined) {
      diagnostics.push({
        code: "MCP_FIELD_UNSUPPORTED",
        severity: "warning",
        message: `Claude Code does not support "cwd" for MCP server "${server.name}"; the field was omitted.`,
        harnessId: CLAUDE_CODE_ID,
        path: file,
        field: "transport.cwd",
      });
    }
  } else {
    canonical.type = "http";
    canonical.url = server.transport.url;

    const nativeHeaders: Record<string, string> = {};
    if (server.transport.bearerTokenEnvVar !== undefined) {
      nativeHeaders.Authorization = `Bearer \${${server.transport.bearerTokenEnvVar}}`;
    }
    for (const [key, value] of Object.entries(server.transport.headers)) {
      if (
        server.transport.bearerTokenEnvVar !== undefined &&
        key.toLowerCase() === "authorization"
      ) {
        continue;
      }
      nativeHeaders[key] = formatClaudeSecretValue(value);
    }
    if (Object.keys(nativeHeaders).length > 0) {
      canonical.headers = nativeHeaders;
    }
  }

  return {
    entry: {
      ...canonical,
      ...nativeExtras,
    },
    diagnostics,
  };
}
