import type { TomlTable, TomlValue } from "@agent-hub/config-io";
import type {
  Diagnostic,
  McpTransport,
  SecretValue,
} from "@agent-hub/contracts";

const stdioFields = ["command", "args", "cwd", "env", "env_vars"] as const;
const httpFields = [
  "url",
  "http_headers",
  "env_http_headers",
  "bearer_token_env_var",
] as const;
export const managedFields = [
  ...stdioFields,
  ...httpFields,
  "enabled",
] as const;

export function isTomlTable(value: TomlValue | undefined): value is TomlTable {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function strings(value: TomlValue | undefined): [string, string][] {
  if (!isTomlTable(value)) return [];
  return Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );
}

function forwardedName(value: TomlValue): string | undefined {
  if (typeof value === "string") return value || undefined;
  if (
    isTomlTable(value) &&
    typeof value.name === "string" &&
    (value.source === undefined || value.source === "local")
  ) {
    return value.name || undefined;
  }
}

export function readTransport(table: TomlTable): McpTransport | undefined {
  if (typeof table.command === "string" && table.command) {
    const env = new Map<string, SecretValue>();
    for (const entry of Array.isArray(table.env_vars) ? table.env_vars : []) {
      const name = forwardedName(entry);
      if (name) env.set(name, { fromEnv: name });
    }
    for (const [key, value] of strings(table.env)) env.set(key, value);
    return {
      type: "stdio",
      command: table.command,
      args: Array.isArray(table.args)
        ? table.args.filter((arg): arg is string => typeof arg === "string")
        : [],
      env: Object.fromEntries(env),
      ...(typeof table.cwd === "string" && table.cwd && { cwd: table.cwd }),
    };
  }
  if (typeof table.url === "string" && table.url) {
    const headers = new Map<string, SecretValue>(strings(table.http_headers));
    for (const [key, name] of strings(table.env_http_headers)) {
      if (name) headers.set(key, { fromEnv: name });
    }
    return {
      type: "http",
      url: table.url,
      headers: Object.fromEntries(headers),
      ...(typeof table.bearer_token_env_var === "string" &&
        table.bearer_token_env_var && {
          bearerTokenEnvVar: table.bearer_token_env_var,
        }),
    };
  }
}

export function readNativeExtras(table: TomlTable): TomlTable {
  const extras = Object.fromEntries(
    Object.entries(table).filter(
      ([key]) => !managedFields.some((field) => field === key),
    ),
  );
  if (Array.isArray(table.env_vars)) {
    const nativeEntries = table.env_vars.filter(
      (entry) => typeof entry !== "string",
    );
    if (nativeEntries.length) extras.env_vars = nativeEntries;
  }
  return extras;
}

function unsupported(field: string, message: string): Diagnostic {
  return { code: "MCP_FIELD_UNSUPPORTED", severity: "error", field, message };
}

export function writeTransport(
  transport: McpTransport,
  current: TomlTable,
): { value: TomlTable } | { diagnostics: Diagnostic[] } {
  const oldEnvVars = Array.isArray(current.env_vars) ? current.env_vars : [];
  if (transport.type === "stdio") {
    const diagnostics = [
      "auth",
      "oauth",
      "oauth_resource",
      "http_headers_helper",
    ]
      .filter((field) => Object.hasOwn(current, field))
      .map((field) =>
        unsupported(
          field,
          "Remove this HTTP-only Codex option before switching to stdio.",
        ),
      );
    const env: [string, string][] = [];
    const forwarded = new Set<string>();
    for (const [key, value] of Object.entries(transport.env)) {
      if (typeof value === "string") env.push([key, value]);
      else if (value.fromEnv === key) forwarded.add(key);
      else {
        diagnostics.push(
          unsupported(
            `env.${key}`,
            "Codex forwards environment variables under their original names.",
          ),
        );
      }
    }
    if (diagnostics.length) return { diagnostics };

    const envVars = oldEnvVars.filter((entry) => {
      const name = forwardedName(entry);
      if (!name || forwarded.has(name)) return true;
      // Preserve a forwarding rule already shadowed by a literal.
      return (
        isTomlTable(current.env) &&
        typeof current.env[name] === "string" &&
        Object.hasOwn(transport.env, name) &&
        typeof transport.env[name] === "string"
      );
    });
    const retained = new Set(envVars.map(forwardedName));
    envVars.push(...[...forwarded].filter((name) => !retained.has(name)));
    return {
      value: {
        command: transport.command,
        ...(transport.args.length && { args: transport.args }),
        ...(transport.cwd !== undefined && { cwd: transport.cwd }),
        ...(env.length && { env: Object.fromEntries(env) }),
        ...(envVars.length && { env_vars: envVars }),
      },
    };
  }

  if (oldEnvVars.some((entry) => !forwardedName(entry))) {
    return {
      diagnostics: [
        unsupported(
          "env_vars",
          "Remove native Codex environment options before switching to HTTP.",
        ),
      ],
    };
  }
  const headers: [string, string][] = [];
  const envHeaders: [string, string][] = [];
  const oldHeaders = new Map(strings(current.http_headers));
  for (const [key, value] of Object.entries(transport.headers)) {
    if (typeof value === "string") headers.push([key, value]);
    else {
      envHeaders.push([key, value.fromEnv]);
      const fallback = oldHeaders.get(key);
      if (
        fallback !== undefined &&
        isTomlTable(current.env_http_headers) &&
        typeof current.env_http_headers[key] === "string"
      ) {
        headers.push([key, fallback]);
      }
    }
  }
  return {
    value: {
      url: transport.url,
      ...(headers.length && { http_headers: Object.fromEntries(headers) }),
      ...(envHeaders.length && {
        env_http_headers: Object.fromEntries(envHeaders),
      }),
      ...(transport.bearerTokenEnvVar !== undefined && {
        bearer_token_env_var: transport.bearerTokenEnvVar,
      }),
    },
  };
}
