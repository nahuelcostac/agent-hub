import { isMap, parseDocument } from "yaml";

const OPENING_DELIMITER_RE = /^---[ \t]*\n/;
const CLOSING_DELIMITER_RE = /^---[ \t]*(?:\n|$)/m;
// biome-ignore lint/suspicious/noControlCharactersInRegex: Intentionally strips ASCII control chars to neutralize obfuscated URL schemes.
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]+/g;
const ALLOWED_PROTOCOLS = new Set(["http", "https", "mailto"]);

export interface ParsedSkillDocument {
  frontmatter: Array<[string, unknown]>;
  body: string;
  hasFrontmatter: boolean;
  frontmatterInvalid: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Split a SKILL.md document into parsed YAML frontmatter entries and its
 * markdown body without throwing on malformed input.
 */
export function parseSkillDocument(text: string): ParsedSkillDocument {
  const withoutBom = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const normalized = withoutBom.replace(/\r\n/g, "\n");
  const openMatch = OPENING_DELIMITER_RE.exec(normalized);

  if (!openMatch) {
    return {
      frontmatter: [],
      body: normalized,
      hasFrontmatter: false,
      frontmatterInvalid: false,
    };
  }

  const afterOpen = normalized.slice(openMatch[0].length);
  const closeMatch = CLOSING_DELIMITER_RE.exec(afterOpen);
  if (!closeMatch) {
    return {
      frontmatter: [],
      body: normalized,
      hasFrontmatter: false,
      frontmatterInvalid: false,
    };
  }

  const rawFrontmatter = afterOpen.slice(0, closeMatch.index);
  const body = afterOpen.slice(closeMatch.index + closeMatch[0].length);
  const doc = parseDocument(rawFrontmatter, {
    prettyErrors: true,
    uniqueKeys: true,
  });

  if (doc.errors.length > 0) {
    return {
      frontmatter: [],
      body,
      hasFrontmatter: true,
      frontmatterInvalid: true,
    };
  }

  if (doc.contents === null) {
    return {
      frontmatter: [],
      body,
      hasFrontmatter: true,
      frontmatterInvalid: false,
    };
  }

  if (!isMap(doc.contents)) {
    return {
      frontmatter: [],
      body,
      hasFrontmatter: true,
      frontmatterInvalid: true,
    };
  }

  let converted: unknown;
  try {
    converted = doc.toJS({ maxAliasCount: 100 });
  } catch {
    return {
      frontmatter: [],
      body,
      hasFrontmatter: true,
      frontmatterInvalid: true,
    };
  }

  if (!isPlainRecord(converted)) {
    return {
      frontmatter: [],
      body,
      hasFrontmatter: true,
      frontmatterInvalid: true,
    };
  }

  return {
    frontmatter: Object.entries(converted),
    body,
    hasFrontmatter: true,
    frontmatterInvalid: false,
  };
}

/**
 * Allow only safe protocols (http, https, mailto) and relative paths in
 * rendered markdown URLs; neutralize javascript:, data:, vbscript:, etc.
 */
export function safeUrlTransform(url: string): string {
  const cleaned = url.replace(CONTROL_CHARS_RE, "").trim();
  if (!cleaned || cleaned.startsWith("//")) {
    return "";
  }

  const colon = cleaned.indexOf(":");
  const slash = cleaned.indexOf("/");
  const question = cleaned.indexOf("?");
  const hash = cleaned.indexOf("#");

  const hasScheme =
    colon !== -1 &&
    (slash === -1 || colon < slash) &&
    (question === -1 || colon < question) &&
    (hash === -1 || colon < hash);

  if (!hasScheme) {
    return cleaned;
  }

  const protocol = cleaned.slice(0, colon).toLowerCase();
  return ALLOWED_PROTOCOLS.has(protocol) ? cleaned : "";
}

/**
 * Validate an external HTTP(S) URL before rendering it as a clickable link.
 */
export function safeExternalHttpUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}
