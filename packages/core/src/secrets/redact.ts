import type {
  McpServer,
  McpTransport,
  SecretValue,
} from "@agent-hub/contracts";
import { isSecretKey, looksLikeSecret } from "./detect.js";

export const REDACTION_MASK = "••••";

const MIN_LENGTH_FOR_SUFFIX = 8;
const SUFFIX_LENGTH = 4;

const CLI_FLAG_VALUE_RE = /^(--?[A-Za-z0-9_-]+)=(.+)$/;

// Quoted single-line literals (JSON/TOML double-quoted strings and TOML single-quoted strings).
const DOUBLE_QUOTED_STRING_RE = /"((?:[^"\\\r\n]|\\.)*)"/g;
const SINGLE_QUOTED_STRING_RE = /'([^'\r\n]+)'/g;

// Unquoted multiline PEM private key blocks.
const PEM_BLOCK_RE =
  /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----[\s\S]*?-----END \1-----/g;

// Unquoted known-prefix secrets, Bearer/Basic auth headers, and URLs (checked via looksLikeSecret)
// for plain-text logs and diffs.
const UNQUOTED_KNOWN_SECRET_RE =
  /\b[Bb][Ee][Aa][Rr][Ee][Rr]\s+(?!\$\{?[A-Za-z_][A-Za-z0-9_]*\}?(?=$|[\s"',;)\]]))([^\s"',;)\]]{6,})|\b[Bb][Aa][Ss][Ii][Cc]\s+[A-Za-z0-9+/]{8,}={0,2}|(?<![A-Za-z0-9_])(?:sk-[A-Za-z0-9_-]{8,}|(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{8,}|(?:xox[a-z]|xapp)-[A-Za-z0-9-]{8,}|(?:AKIA|ASIA)[A-Za-z0-9]{12,}|AIza[A-Za-z0-9_-]{12,}|glpat-[A-Za-z0-9_-]{8,}|(?:npm|hf)_[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,})|\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s"'<>)\],;]+/g;

/**
 * Redacts a single secret string to `"••••" + last 4 characters`.
 * Values shorter than 8 characters are masked completely as `"••••"` so more than
 * half of the secret is never exposed.
 */
export function redactValue(value: string): string {
  const codePoints = Array.from(value);
  if (codePoints.length < MIN_LENGTH_FOR_SUFFIX) {
    return REDACTION_MASK;
  }
  return `${REDACTION_MASK}${codePoints.slice(-SUFFIX_LENGTH).join("")}`;
}

function isSecretEntry(key: string, value: string): boolean {
  if (value.trim().length === 0) {
    return false;
  }
  return isSecretKey(key) || looksLikeSecret(value);
}

function redactSecretRecord(
  record: Readonly<Record<string, SecretValue>>,
): Record<string, SecretValue> {
  const result: Record<string, SecretValue> = {};
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string") {
      result[key] = isSecretEntry(key, value) ? redactValue(value) : value;
    } else {
      result[key] = { fromEnv: value.fromEnv };
    }
  }
  return result;
}

function redactArg(arg: string): string {
  if (looksLikeSecret(arg)) {
    return redactValue(arg);
  }
  const flagMatch = CLI_FLAG_VALUE_RE.exec(arg);
  if (flagMatch?.[1] && flagMatch[2]) {
    const flagName = flagMatch[1].replace(/^-+/, "");
    const flagValue = flagMatch[2];
    if (isSecretEntry(flagName, flagValue)) {
      return `${flagMatch[1]}=${redactValue(flagValue)}`;
    }
  }
  return arg;
}

function redactTransport(transport: McpTransport): McpTransport {
  if (transport.type === "stdio") {
    const redacted: McpTransport = {
      type: "stdio",
      command: transport.command,
      args: transport.args.map(redactArg),
      env: redactSecretRecord(transport.env),
    };
    if (transport.cwd !== undefined) {
      redacted.cwd = transport.cwd;
    }
    return redacted;
  }

  const redacted: McpTransport = {
    type: "http",
    url: looksLikeSecret(transport.url)
      ? redactValue(transport.url)
      : transport.url,
    headers: redactSecretRecord(transport.headers),
  };
  if (transport.bearerTokenEnvVar !== undefined) {
    redacted.bearerTokenEnvVar = transport.bearerTokenEnvVar;
  }
  return redacted;
}

/**
 * Returns a deep copy of an `McpServer` with all literal secret values redacted.
 *
 * - Literal values in `env` and `headers` are redacted when either the key matches
 *   `isSecretKey` or the value matches `looksLikeSecret`.
 * - `{ fromEnv }` references are cloned and never redacted.
 * - `bearerTokenEnvVar` is an environment variable name and is never redacted.
 * - Secret-looking `url`s (e.g. with credentials or secret query params) and CLI `args`
 *   are also redacted.
 */
export function redactMcpServer(server: McpServer): McpServer {
  const redacted: McpServer = {
    name: server.name,
    transport: redactTransport(server.transport),
  };
  if (server.description !== undefined) {
    redacted.description = server.description;
  }
  return redacted;
}

function collectFromRecord(
  record: Readonly<Record<string, SecretValue>>,
  out: Set<string>,
): void {
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string" && isSecretEntry(key, value)) {
      out.add(value);
    }
  }
}

/**
 * Collects all unique non-empty literal secret strings present across a list of `McpServer`s.
 * `{ fromEnv }` references and `bearerTokenEnvVar` names are never collected.
 */
export function collectSecrets(servers: readonly McpServer[]): string[] {
  const secrets = new Set<string>();

  for (const server of servers) {
    const { transport } = server;
    if (transport.type === "stdio") {
      collectFromRecord(transport.env, secrets);
      for (const arg of transport.args) {
        if (looksLikeSecret(arg)) {
          secrets.add(arg);
          continue;
        }
        const flagMatch = CLI_FLAG_VALUE_RE.exec(arg);
        if (flagMatch?.[1] && flagMatch[2]) {
          const flagName = flagMatch[1].replace(/^-+/, "");
          const flagValue = flagMatch[2];
          if (isSecretEntry(flagName, flagValue)) {
            secrets.add(flagValue);
          }
        }
      }
    } else {
      if (looksLikeSecret(transport.url)) {
        secrets.add(transport.url);
      }
      collectFromRecord(transport.headers, secrets);
    }
  }

  return Array.from(secrets);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeJsonStringInner(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

function escapeTomlBasicStringInner(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (ch === "\\") {
      out += "\\\\";
    } else if (ch === '"') {
      out += '\\"';
    } else if (ch === "\b") {
      out += "\\b";
    } else if (ch === "\t") {
      out += "\\t";
    } else if (ch === "\n") {
      out += "\\n";
    } else if (ch === "\f") {
      out += "\\f";
    } else if (ch === "\r") {
      out += "\\r";
    } else if (code !== undefined && (code < 0x20 || code === 0x7f)) {
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function buildKnownSecretVariants(knownSecrets: readonly string[]): string[] {
  const variants = new Set<string>();

  for (const secret of knownSecrets) {
    if (secret.trim().length === 0) {
      continue;
    }

    variants.add(secret);

    const jsonEscaped = escapeJsonStringInner(secret);
    variants.add(jsonEscaped);
    if (jsonEscaped.includes("/")) {
      variants.add(jsonEscaped.replaceAll("/", "\\/"));
    }

    const tomlEscaped = escapeTomlBasicStringInner(secret);
    variants.add(tomlEscaped);
    if (tomlEscaped.includes("\\u")) {
      variants.add(
        tomlEscaped.replace(
          /\\u([0-9a-f]{4})/g,
          (_, hex: string) => `\\u${hex.toUpperCase()}`,
        ),
      );
    }
  }

  return Array.from(variants).sort((a, b) => b.length - a.length);
}

function unescapeDoubleQuoted(raw: string): string {
  if (!raw.includes("\\")) {
    return raw;
  }
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}

/**
 * Redacts secrets from arbitrary text (such as unified diffs and log output).
 *
 * 1. Replaces every occurrence of each known secret (longest first, including raw,
 *    JSON-escaped, and TOML-escaped forms) with `"••••"`.
 * 2. Masks any remaining double-quoted or single-quoted literal matching `looksLikeSecret`.
 * 3. Masks any remaining unquoted known-prefix secrets (`sk-`, `ghp_`, `Bearer`, JWT,
 *    credential URLs, etc.).
 */
export function redactText(
  text: string,
  knownSecrets: readonly string[],
): string {
  if (text.length === 0) {
    return text;
  }

  let result = text;

  const variants = buildKnownSecretVariants(knownSecrets);
  if (variants.length > 0) {
    const knownPattern = new RegExp(variants.map(escapeRegExp).join("|"), "g");
    result = result.replace(knownPattern, REDACTION_MASK);
  }

  result = result.replace(
    DOUBLE_QUOTED_STRING_RE,
    (match: string, inner: string) => {
      if (inner === REDACTION_MASK) {
        return match;
      }
      const unescaped = unescapeDoubleQuoted(inner);
      return looksLikeSecret(unescaped) ? `"${REDACTION_MASK}"` : match;
    },
  );

  result = result.replace(
    SINGLE_QUOTED_STRING_RE,
    (match: string, inner: string) => {
      if (inner === REDACTION_MASK) {
        return match;
      }
      return looksLikeSecret(inner) ? `'${REDACTION_MASK}'` : match;
    },
  );

  result = result.replace(PEM_BLOCK_RE, REDACTION_MASK);

  result = result.replace(UNQUOTED_KNOWN_SECRET_RE, (match: string) => {
    return looksLikeSecret(match) ? REDACTION_MASK : match;
  });

  return result;
}
