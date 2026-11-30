import {
  type Diagnostic,
  SKILL_NAME_RE,
  type SkillManifest,
  skillNameSchema,
} from "@agent-hub/contracts";
import { isMap, parseDocument, type YAMLParseError } from "yaml";

export const SKILL_MAX_DESCRIPTION_LENGTH = 1024;
export const SKILL_MAX_LINES = 500;

export const SKILL_DIAGNOSTIC_CODES = {
  NO_FRONTMATTER: "SKILL_NO_FRONTMATTER",
  YAML_INVALID: "SKILL_YAML_INVALID",
  MISSING_FIELD: "SKILL_MISSING_FIELD",
  NAME_INVALID: "SKILL_NAME_INVALID",
  DESCRIPTION_TOO_LONG: "SKILL_DESCRIPTION_TOO_LONG",
  TOO_LONG: "SKILL_TOO_LONG",
  DIR_NAME_MISMATCH: "SKILL_DIR_NAME_MISMATCH",
} as const;

export type SkillDiagnosticCode =
  (typeof SKILL_DIAGNOSTIC_CODES)[keyof typeof SKILL_DIAGNOSTIC_CODES];

export interface ParseSkillMdResult {
  manifest?: SkillManifest;
  body: string;
  diagnostics: Diagnostic[];
}

const OPENING_DELIMITER_RE = /^---[ \t]*\n/;
const CLOSING_DELIMITER_RE = /^---[ \t]*(?:\n|$)/m;

const RESERVED_EXACT_NAMES = new Set(["synced", "anthropic-skills"]);
const RESERVED_NAME_PREFIX = "anthropic-skills:";

function stripBomAndNormalizeLineEndings(text: string): string {
  const withoutBom = text.startsWith("\uFEFF") ? text.slice(1) : text;
  return withoutBom.replace(/\r\n/g, "\n");
}

function countLines(normalizedText: string): number {
  if (normalizedText.length === 0) {
    return 0;
  }
  const withoutTrailingNewline = normalizedText.endsWith("\n")
    ? normalizedText.slice(0, -1)
    : normalizedText;
  return withoutTrailingNewline.split("\n").length;
}

function extractFrontmatter(
  normalizedText: string,
): { rawFrontmatter: string; body: string } | null {
  const openMatch = OPENING_DELIMITER_RE.exec(normalizedText);
  if (!openMatch) {
    return null;
  }

  const afterOpen = normalizedText.slice(openMatch[0].length);
  const closeMatch = CLOSING_DELIMITER_RE.exec(afterOpen);
  if (!closeMatch) {
    return null;
  }

  const rawFrontmatter = afterOpen.slice(0, closeMatch.index);
  const body = afterOpen.slice(closeMatch.index + closeMatch[0].length);
  return { rawFrontmatter, body };
}

function formatYamlErrorMessage(error: YAMLParseError): string {
  const position = error.linePos?.[0];
  if (position) {
    // Line 1 of SKILL.md is the opening `---` delimiter.
    const fileLine = position.line + 1;
    return `Invalid YAML frontmatter at line ${fileLine}, column ${position.col} (${error.code}).`;
  }
  return `Invalid YAML frontmatter (${error.code}).`;
}

function isReservedSkillName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    RESERVED_EXACT_NAMES.has(lower) || lower.startsWith(RESERVED_NAME_PREFIX)
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse and validate a `SKILL.md` document according to the common Claude Code
 * and Codex rules.
 *
 * Accepts `\r\n` line endings and an optional leading UTF-8 BOM, preserves the
 * full parsed frontmatter object in `manifest.frontmatter`, and never echoes
 * raw file contents in `SKILL_YAML_INVALID` diagnostics.
 */
export function parseSkillMd(text: string): ParseSkillMdResult {
  const normalized = stripBomAndNormalizeLineEndings(text);
  const diagnostics: Diagnostic[] = [];

  const lineCount = countLines(normalized);
  const appendLengthWarning = (): void => {
    if (lineCount > SKILL_MAX_LINES) {
      diagnostics.push({
        code: SKILL_DIAGNOSTIC_CODES.TOO_LONG,
        severity: "warning",
        message: `SKILL.md has ${lineCount} lines, which exceeds the recommended limit of ${SKILL_MAX_LINES} lines.`,
      });
    }
  };

  const extracted = extractFrontmatter(normalized);
  if (!extracted) {
    diagnostics.push({
      code: SKILL_DIAGNOSTIC_CODES.NO_FRONTMATTER,
      severity: "error",
      message: "SKILL.md is missing YAML frontmatter delimited by '---'.",
    });
    appendLengthWarning();
    return { body: normalized, diagnostics };
  }

  const { rawFrontmatter, body } = extracted;
  const doc = parseDocument(rawFrontmatter, {
    prettyErrors: true,
    uniqueKeys: true,
  });

  if (doc.errors.length > 0) {
    const firstError = doc.errors[0];
    diagnostics.push({
      code: SKILL_DIAGNOSTIC_CODES.YAML_INVALID,
      severity: "error",
      message: firstError
        ? formatYamlErrorMessage(firstError)
        : "Invalid YAML frontmatter.",
    });
    appendLengthWarning();
    return { body, diagnostics };
  }

  let frontmatter: Record<string, unknown>;
  if (doc.contents === null) {
    frontmatter = {};
  } else if (!isMap(doc.contents)) {
    diagnostics.push({
      code: SKILL_DIAGNOSTIC_CODES.YAML_INVALID,
      severity: "error",
      message: "YAML frontmatter must be a mapping (key-value object).",
    });
    appendLengthWarning();
    return { body, diagnostics };
  } else {
    let converted: unknown;
    try {
      converted = doc.toJS({ maxAliasCount: 100 });
    } catch {
      diagnostics.push({
        code: SKILL_DIAGNOSTIC_CODES.YAML_INVALID,
        severity: "error",
        message: "Invalid YAML frontmatter.",
      });
      appendLengthWarning();
      return { body, diagnostics };
    }

    if (!isPlainRecord(converted)) {
      diagnostics.push({
        code: SKILL_DIAGNOSTIC_CODES.YAML_INVALID,
        severity: "error",
        message: "YAML frontmatter must be a mapping (key-value object).",
      });
      appendLengthWarning();
      return { body, diagnostics };
    }

    frontmatter = converted;
  }

  const rawName = Object.hasOwn(frontmatter, "name")
    ? frontmatter.name
    : undefined;
  let validNameString: string | undefined;
  if (rawName === undefined || rawName === null) {
    diagnostics.push({
      code: SKILL_DIAGNOSTIC_CODES.MISSING_FIELD,
      severity: "error",
      field: "name",
      message: 'Frontmatter is missing required string field "name".',
    });
  } else if (typeof rawName !== "string") {
    diagnostics.push({
      code: SKILL_DIAGNOSTIC_CODES.MISSING_FIELD,
      severity: "error",
      field: "name",
      message: 'Frontmatter field "name" must be a string.',
    });
  } else if (rawName.trim().length === 0) {
    diagnostics.push({
      code: SKILL_DIAGNOSTIC_CODES.MISSING_FIELD,
      severity: "error",
      field: "name",
      message: 'Frontmatter field "name" must be a non-empty string.',
    });
  } else {
    validNameString = rawName;
    if (isReservedSkillName(rawName)) {
      diagnostics.push({
        code: SKILL_DIAGNOSTIC_CODES.NAME_INVALID,
        severity: "error",
        field: "name",
        message:
          'Skill name is reserved ("synced", "anthropic-skills", and "anthropic-skills:*" cannot be used).',
      });
    } else if (!skillNameSchema.safeParse(rawName).success) {
      diagnostics.push({
        code: SKILL_DIAGNOSTIC_CODES.NAME_INVALID,
        severity: "error",
        field: "name",
        message: `Skill name must match ${SKILL_NAME_RE.source}.`,
      });
    }
  }

  const rawDescription = Object.hasOwn(frontmatter, "description")
    ? frontmatter.description
    : undefined;
  let validDescriptionString: string | undefined;
  if (rawDescription === undefined || rawDescription === null) {
    diagnostics.push({
      code: SKILL_DIAGNOSTIC_CODES.MISSING_FIELD,
      severity: "error",
      field: "description",
      message: 'Frontmatter is missing required string field "description".',
    });
  } else if (typeof rawDescription !== "string") {
    diagnostics.push({
      code: SKILL_DIAGNOSTIC_CODES.MISSING_FIELD,
      severity: "error",
      field: "description",
      message: 'Frontmatter field "description" must be a string.',
    });
  } else if (rawDescription.trim().length === 0) {
    diagnostics.push({
      code: SKILL_DIAGNOSTIC_CODES.MISSING_FIELD,
      severity: "error",
      field: "description",
      message: 'Frontmatter field "description" must be a non-empty string.',
    });
  } else {
    validDescriptionString = rawDescription;
    if (rawDescription.length > SKILL_MAX_DESCRIPTION_LENGTH) {
      diagnostics.push({
        code: SKILL_DIAGNOSTIC_CODES.DESCRIPTION_TOO_LONG,
        severity: "warning",
        field: "description",
        message: `Skill description is ${rawDescription.length} characters long, exceeding the recommended limit of ${SKILL_MAX_DESCRIPTION_LENGTH} characters.`,
      });
    }
  }

  appendLengthWarning();

  if (validNameString === undefined || validDescriptionString === undefined) {
    return { body, diagnostics };
  }

  return {
    manifest: {
      name: validNameString,
      description: validDescriptionString,
      frontmatter,
    },
    body,
    diagnostics,
  };
}

/**
 * Validate that a skill's directory name matches the `name` declared in its
 * `SKILL.md` frontmatter.
 *
 * Returns a `SKILL_DIR_NAME_MISMATCH` warning when they differ, because Claude
 * Code identifies personal skills by their directory name rather than the
 * frontmatter `name`.
 */
export function validateSkillDirName(
  dirName: string,
  manifest: SkillManifest,
): Diagnostic | null {
  if (dirName === manifest.name) {
    return null;
  }

  return {
    code: SKILL_DIAGNOSTIC_CODES.DIR_NAME_MISMATCH,
    severity: "warning",
    field: "name",
    message: `Skill directory name "${dirName}" does not match frontmatter name "${manifest.name}". Claude Code identifies personal skills by directory name, so both should match.`,
  };
}
