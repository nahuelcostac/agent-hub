const EXACT_SECRET_KEYS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "api-key",
]);

const SECRET_KEY_SUBSTRINGS = [
  "secret",
  "password",
  "passwd",
  "credential",
] as const;

const SECRET_KEY_SUFFIX_SEGMENTS = new Set(["token", "key", "apikey", "pat"]);

const ENV_PLACEHOLDER_RE = /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/;

const PEM_PRIVATE_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const BEARER_TOKEN_RE =
  /^Bearer\s+(?!\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$)(\S{6,})$/i;
const BASIC_AUTH_RE = /^Basic\s+[A-Za-z0-9+/]{8,}={0,2}$/i;

const KNOWN_SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  PEM_PRIVATE_KEY_RE,
  BEARER_TOKEN_RE,
  BASIC_AUTH_RE,
  // OpenAI / Anthropic / Stripe style keys (including sk-ant-, sk-proj-, sk-test-)
  /^sk-[A-Za-z0-9_-]{8,}$/,
  // GitHub classic & fine-grained tokens
  /^(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{8,}$/,
  // Slack tokens (xoxb-, xoxp-, xoxa-, xoxr-, xoxs-, xapp-)
  /^(?:xox[a-z]|xapp)-[A-Za-z0-9-]{8,}$/,
  // AWS access key IDs
  /^(?:AKIA|ASIA)[A-Za-z0-9]{12,}$/,
  // Google API keys
  /^AIza[A-Za-z0-9_-]{12,}$/,
  // GitLab personal access tokens
  /^glpat-[A-Za-z0-9_-]{8,}$/,
  // npm & HuggingFace tokens
  /^(?:npm|hf)_[A-Za-z0-9]{16,}$/,
  // JWT-like three-segment base64url tokens starting with base64("{\"")
  /^eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}$/,
];

const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const FALLBACK_URL_CREDENTIALS_RE =
  /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/\s@:]*:([^/\s@]+)@/;

const BOOLEAN_OR_NULL_RE = /^(?:true|false|null)$/i;
const NUMBER_RE = /^[+-]?\d+(?:\.\d+)?$/;
const RELATIVE_OR_WINDOWS_PATH_RE = /^(?:\.\.?\/|~\/|[A-Za-z]:[/\\])/;
const UNIX_SINGLE_SEGMENT_PATH_RE = /^\/[A-Za-z0-9._-]+$/;
const SCOPED_NPM_PACKAGE_RE =
  /^@[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*(?:@[A-Za-z0-9._+-]+)?$/i;
const PACKAGE_AT_SPEC_RE = /^[a-z0-9][a-z0-9._-]*@[a-z0-9][a-z0-9._-]*$/;
const MIME_TYPE_RE =
  /^(?:application|text|image|audio|video|font|multipart)\/[a-z0-9][a-z0-9.+-]*$/i;
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PURE_LETTERS_RE = /^[A-Za-z]+$/;
const SINGLE_CASE_IDENT_RE =
  /^(?:[a-z0-9]+(?:[-_.][a-z0-9]+)+|[A-Z0-9]+(?:[-_.][A-Z0-9]+)+)$/;
const STANDARD_HEX_HASH_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const TOKEN_CHARSET_RE = /^[A-Za-z0-9_+/=-]+$/;

const HIGH_ENTROPY_MIN_LENGTH = 20;
const HIGH_ENTROPY_THRESHOLD = 3.8;

/**
 * Splits an environment variable or header name into lowercase word segments,
 * recognizing underscores, hyphens, dots, spaces, and camelCase/PascalCase boundaries.
 */
function splitKeySegments(key: string): string[] {
  return key
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Returns true if an environment variable name or HTTP header name typically holds a secret.
 *
 * Matching rules (case-insensitive):
 * - Exact header names: `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`,
 *   `X-Api-Key`, `Api-Key`.
 * - Contains `SECRET`, `PASSWORD`, `PASSWD`, or `CREDENTIAL` anywhere in the name.
 * - Ends with a word segment equal to `TOKEN`, `KEY`, `APIKEY`, or `PAT`
 *   (handling `SNAKE_CASE`, `kebab-case`, and `camelCase`).
 *
 * Word-segment matching avoids false positives such as `KEYBOARD_LAYOUT`, `MONKEY`,
 * `TOKENIZER_PATH`, `MAX_TOKENS`, `KEY_ID`, `PATH`, `PWD`, and `BEARER_TOKEN_ENV_VAR`.
 */
export function isSecretKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  if (normalized.length === 0) {
    return false;
  }

  if (EXACT_SECRET_KEYS.has(normalized)) {
    return true;
  }

  for (const substring of SECRET_KEY_SUBSTRINGS) {
    if (normalized.includes(substring)) {
      return true;
    }
  }

  const segments = splitKeySegments(key);
  const lastSegment = segments.at(-1);
  return (
    lastSegment !== undefined && SECRET_KEY_SUFFIX_SEGMENTS.has(lastSegment)
  );
}

/**
 * Computes Shannon entropy in bits per character.
 */
function shannonEntropy(value: string): number {
  if (value.length === 0) {
    return 0;
  }

  const counts = new Map<string, number>();
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }

  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}

function isEnvPlaceholder(value: string): boolean {
  return ENV_PLACEHOLDER_RE.test(value.trim());
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function matchesKnownSecretPattern(value: string): boolean {
  return KNOWN_SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value));
}

function looksLikeFilesystemPath(value: string): boolean {
  if (RELATIVE_OR_WINDOWS_PATH_RE.test(value)) {
    return true;
  }

  if (value.startsWith("/") && !value.includes("+") && !value.includes("=")) {
    const slashCount = value.split("/").length - 1;
    if (slashCount >= 2 || UNIX_SINGLE_SEGMENT_PATH_RE.test(value)) {
      return true;
    }
  }

  return false;
}

function urlContainsSecret(value: string, depth: number): boolean {
  try {
    const parsed = new URL(value);

    if (parsed.password.length > 0) {
      const decodedPassword = safeDecodeURIComponent(parsed.password);
      if (!isEnvPlaceholder(decodedPassword)) {
        return true;
      }
    }

    if (parsed.username.length > 0) {
      const decodedUsername = safeDecodeURIComponent(parsed.username);
      if (
        !isEnvPlaceholder(decodedUsername) &&
        depth < 2 &&
        looksLikeSecretInternal(decodedUsername, depth + 1)
      ) {
        return true;
      }
    }

    for (const [paramKey, paramValue] of parsed.searchParams) {
      const trimmedParam = paramValue.trim();
      if (trimmedParam.length === 0 || isEnvPlaceholder(trimmedParam)) {
        continue;
      }
      if (isSecretKey(paramKey)) {
        return true;
      }
      if (depth < 2 && looksLikeSecretInternal(trimmedParam, depth + 1)) {
        return true;
      }
    }

    return false;
  } catch {
    const credMatch = FALLBACK_URL_CREDENTIALS_RE.exec(value);
    if (credMatch?.[1] && !isEnvPlaceholder(credMatch[1])) {
      return true;
    }

    const queryIndex = value.indexOf("?");
    if (queryIndex >= 0) {
      const hashIndex = value.indexOf("#", queryIndex);
      const query =
        hashIndex >= 0
          ? value.slice(queryIndex + 1, hashIndex)
          : value.slice(queryIndex + 1);
      for (const pair of query.split("&")) {
        const eqIndex = pair.indexOf("=");
        if (eqIndex <= 0) {
          continue;
        }
        const key = safeDecodeURIComponent(pair.slice(0, eqIndex));
        const val = safeDecodeURIComponent(pair.slice(eqIndex + 1)).trim();
        if (val.length === 0 || isEnvPlaceholder(val)) {
          continue;
        }
        if (isSecretKey(key)) {
          return true;
        }
        if (depth < 2 && looksLikeSecretInternal(val, depth + 1)) {
          return true;
        }
      }
    }

    return false;
  }
}

function isHighEntropySecret(value: string): boolean {
  if (value.length < HIGH_ENTROPY_MIN_LENGTH || /\s/.test(value)) {
    return false;
  }

  if (
    BOOLEAN_OR_NULL_RE.test(value) ||
    NUMBER_RE.test(value) ||
    isEnvPlaceholder(value) ||
    looksLikeFilesystemPath(value) ||
    SCOPED_NPM_PACKAGE_RE.test(value) ||
    PACKAGE_AT_SPEC_RE.test(value) ||
    MIME_TYPE_RE.test(value) ||
    EMAIL_RE.test(value) ||
    ISO_TIMESTAMP_RE.test(value) ||
    UUID_RE.test(value) ||
    PURE_LETTERS_RE.test(value) ||
    SINGLE_CASE_IDENT_RE.test(value) ||
    STANDARD_HEX_HASH_RE.test(value)
  ) {
    return false;
  }

  if (!TOKEN_CHARSET_RE.test(value)) {
    return false;
  }

  const hasLower = /[a-z]/.test(value);
  const hasUpper = /[A-Z]/.test(value);
  const hasDigit = /[0-9]/.test(value);
  const hasBase64Symbol = /[+/=]/.test(value);

  const hasMixedClasses =
    (hasLower && hasUpper && hasDigit) ||
    (hasBase64Symbol && hasLower && hasUpper) ||
    (hasDigit && (hasLower || hasUpper) && !/[-_]/.test(value));

  if (!hasMixedClasses) {
    return false;
  }

  return shannonEntropy(value) >= HIGH_ENTROPY_THRESHOLD;
}

function looksLikeSecretInternal(value: string, depth: number): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return false;
  }

  if (matchesKnownSecretPattern(trimmed)) {
    return true;
  }

  if (URL_SCHEME_RE.test(trimmed)) {
    return urlContainsSecret(trimmed, depth);
  }

  return isHighEntropySecret(trimmed);
}

/**
 * Returns true if a literal string value looks like a secret.
 *
 * Detection rules:
 * - Known token prefixes and formats: `sk-` (including `sk-ant-`), `ghp_`, `gho_`, `ghu_`,
 *   `ghs_`, `ghr_`, `github_pat_`, `xox*-`/`xapp-`, `AKIA`/`ASIA`, `AIza`, `glpat-`,
 *   `npm_`, `hf_`, JWT-like `eyJ*.*.*`, `Bearer <token>`, `Basic <base64>`, and PEM keys.
 * - URLs containing userinfo credentials (`https://user:pass@host`) or secret query
 *   parameters (`?token=`, `?api_key=`, etc.). Plain URLs without credentials return false.
 * - High-entropy opaque tokens (length >= 20, Shannon entropy >= 3.8 bits/char, mixed
 *   character classes), excluding paths, scoped packages, plain/camelCase words,
 *   identifiers, UUIDs, timestamps, emails, numbers, booleans, and SHA-1/SHA-256 hashes.
 */
export function looksLikeSecret(value: string): boolean {
  return looksLikeSecretInternal(value, 0);
}
