import {
  type AgentHubError,
  type CatalogSkill,
  type DiscoveredSkill,
  SKILL_NAME_RE,
} from "@agent-hub/contracts";
import { type MessageKey, t } from "../../../i18n/index.js";

export type SourceKind = "github" | "local";
export type LocalInstallMode = "copy" | "link";

const GITHUB_REPO_RE = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9_.-]+)$/i;
const GITHUB_HTTPS_RE = /^https:\/\/github\.com\//i;
const GITHUB_SSH_PREFIX = "git@github.com:";
const RESERVED_SKILL_NAMES = new Set(["synced", "anthropic-skills"]);

export type ValidationResult =
  | { ok: true; value: string }
  | { ok: false; errorKey: MessageKey };

export function formatMessage(
  key: MessageKey,
  values: Record<string, string | number>,
): string {
  return t(key).replace(/\{(\w+)\}/g, (_, field: string) =>
    String(values[field] ?? ""),
  );
}

function hasControlCharacters(value: string): boolean {
  return [...value].some(
    (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
  );
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function isValidGitRef(ref: string): boolean {
  if (
    !ref ||
    ref.startsWith("-") ||
    ref === "@" ||
    ref.endsWith(".") ||
    ref.includes("..") ||
    ref.includes("@{") ||
    /[\s~^:?*[\\]/.test(ref) ||
    hasControlCharacters(ref)
  ) {
    return false;
  }
  return !ref
    .split("/")
    .some((part) => !part || part.startsWith(".") || part.endsWith(".lock"));
}

/**
 * Mirrors server-side `parseGithubSource` validation while trimming harmless
 * trailing slashes from pasted GitHub browser URLs.
 */
export function validateGithubInput(raw: string): ValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, errorKey: "skillInstallGithubRequired" };
  }
  if (hasControlCharacters(trimmed)) {
    return { ok: false, errorKey: "skillInstallGithubInvalid" };
  }

  let normalized = trimmed;
  let repo: string;
  let ref: string | undefined;
  let ssh = false;

  const httpsMatch = normalized.match(GITHUB_HTTPS_RE);
  if (httpsMatch) {
    if (/[?#]/.test(normalized)) {
      return { ok: false, errorKey: "skillInstallGithubInvalid" };
    }
    normalized = normalized.replace(/\/+$/, "");
    const [owner, name, view, encodedRef, ...path] = normalized
      .slice(httpsMatch[0].length)
      .split("/");
    repo = `${owner ?? ""}/${name ?? ""}`;
    if (view !== undefined) {
      if (view !== "tree" || !encodedRef) {
        return { ok: false, errorKey: "skillInstallGithubInvalid" };
      }
      const decodedRef = decodeSegment(encodedRef);
      if (decodedRef === null) {
        return { ok: false, errorKey: "skillInstallGithubInvalid" };
      }
      ref = decodedRef;
      for (const segment of path) {
        const decoded = decodeSegment(segment);
        if (
          !decoded ||
          decoded === "." ||
          decoded === ".." ||
          decoded.toLowerCase() === ".git" ||
          /[/\\]/.test(decoded) ||
          hasControlCharacters(decoded)
        ) {
          return { ok: false, errorKey: "skillInstallGithubInvalid" };
        }
      }
    }
  } else if (normalized.startsWith(GITHUB_SSH_PREFIX)) {
    ssh = true;
    repo = normalized.slice(GITHUB_SSH_PREFIX.length);
    if (!repo.endsWith(".git")) {
      return { ok: false, errorKey: "skillInstallGithubInvalid" };
    }
  } else {
    const at = normalized.indexOf("@");
    repo = at < 0 ? normalized : normalized.slice(0, at);
    ref = at < 0 ? undefined : normalized.slice(at + 1);
  }

  if (httpsMatch || ssh) {
    repo = repo.replace(/\.git$/, "");
  }

  const repoMatch = GITHUB_REPO_RE.exec(repo);
  if (!repoMatch || repoMatch[2] === "." || repoMatch[2] === "..") {
    return { ok: false, errorKey: "skillInstallGithubInvalid" };
  }

  if (ref !== undefined && !isValidGitRef(ref)) {
    return { ok: false, errorKey: "skillInstallGithubInvalid" };
  }

  return { ok: true, value: normalized };
}

export function validateLocalPath(raw: string): ValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, errorKey: "skillInstallLocalRequired" };
  }
  if (trimmed.includes("\0") || hasControlCharacters(trimmed)) {
    return { ok: false, errorKey: "skillInstallLocalInvalidChars" };
  }
  if (
    !trimmed.startsWith("/") &&
    trimmed !== "~" &&
    !trimmed.startsWith("~/")
  ) {
    return { ok: false, errorKey: "skillInstallLocalMustBeAbsolute" };
  }
  return { ok: true, value: trimmed };
}

export interface ClassifiedSkill {
  skill: DiscoveredSkill;
  key: string;
  isInvalid: boolean;
  hasConflict: boolean;
  hasWarnings: boolean;
  selectable: boolean;
  invalidReasons: string[];
  conflictReason?: string;
}

export function classifyDiscoveredSkills(
  discovered: readonly DiscoveredSkill[],
  existingSkills: readonly CatalogSkill[],
  harnessNames: ReadonlyMap<string, string>,
): ClassifiedSkill[] {
  const existingByName = new Map(
    existingSkills.map((skill) => [skill.name, skill]),
  );
  const nameCounts = new Map<string, number>();
  for (const skill of discovered) {
    nameCounts.set(skill.name, (nameCounts.get(skill.name) ?? 0) + 1);
  }

  return discovered.map((skill, index) => {
    const errorDiagnostics = skill.diagnostics.filter(
      (diagnostic) => diagnostic.severity === "error",
    );
    const hasWarnings = skill.diagnostics.some(
      (diagnostic) => diagnostic.severity === "warning",
    );
    const invalidName =
      !SKILL_NAME_RE.test(skill.name) || RESERVED_SKILL_NAMES.has(skill.name);
    const missingManifest = !skill.manifest;

    const invalidReasons: string[] = errorDiagnostics.map((d) => d.message);
    if (
      invalidName &&
      !errorDiagnostics.some((d) => d.code === "SKILL_NAME_INVALID")
    ) {
      invalidReasons.push(t("skillInstallInvalidName"));
    }
    if (missingManifest && errorDiagnostics.length === 0) {
      invalidReasons.push(t("skillInstallInvalidMissingManifest"));
    }

    const isInvalid = invalidReasons.length > 0;

    let conflictReason: string | undefined;
    const existing = existingByName.get(skill.name);
    if ((nameCounts.get(skill.name) ?? 0) > 1) {
      conflictReason = t("skillInstallConflictDuplicate");
    } else if (existing) {
      if (existing.managed) {
        conflictReason = t("skillInstallConflictManaged");
      } else {
        const activeHarnesses = Object.entries(existing.harnesses)
          .filter(([, entry]) => entry.state !== "absent")
          .map(([id]) => harnessNames.get(id) ?? id);
        conflictReason =
          activeHarnesses.length > 0
            ? formatMessage("skillInstallConflictExternal", {
                harnesses: activeHarnesses.join(", "),
              })
            : t("skillInstallConflictExisting");
      }
    }

    const hasConflict = Boolean(conflictReason);
    const selectable = !isInvalid && !hasConflict;

    return {
      skill,
      key: `${skill.relPath || "."}:${skill.name}:${index}`,
      isInvalid,
      hasConflict,
      hasWarnings,
      selectable,
      invalidReasons,
      conflictReason,
    };
  });
}

export function describeInspectError(
  error: AgentHubError,
  sourceKind: SourceKind,
): { title: string; description: string } {
  const message = error.message.trim();
  const fallback =
    !message || message === "API request failed"
      ? t("skillInstallErrorGenericDescription")
      : message;

  switch (error.code) {
    case "SOURCE_FETCH_FAILED":
      if (/git is required/i.test(message)) {
        return {
          title: t("skillInstallErrorGitMissingTitle"),
          description: fallback,
        };
      }
      if (/timed out/i.test(message)) {
        return {
          title: t("skillInstallErrorTimeoutTitle"),
          description: fallback,
        };
      }
      return {
        title: t(
          sourceKind === "github"
            ? "skillInstallErrorRepoTitle"
            : "skillInstallErrorLocalTitle",
        ),
        description: fallback,
      };
    case "NOT_FOUND":
      return {
        title: t(
          sourceKind === "github"
            ? "skillInstallErrorRepoNotFoundTitle"
            : "skillInstallErrorLocalNotFoundTitle",
        ),
        description: fallback,
      };
    case "VALIDATION":
      return {
        title: t(
          sourceKind === "github"
            ? "skillInstallErrorValidationGithubTitle"
            : "skillInstallErrorValidationLocalTitle",
        ),
        description: fallback,
      };
    case "PATH_FORBIDDEN":
      return {
        title: t("skillInstallErrorForbiddenTitle"),
        description: fallback,
      };
    default:
      return {
        title: t("skillInstallErrorGenericTitle"),
        description: fallback,
      };
  }
}

export function describePlanError(error: AgentHubError): {
  title: string;
  description: string;
  sourceExpired: boolean;
} {
  if (error.code === "NOT_FOUND") {
    return {
      title: t("skillInstallPlanExpiredTitle"),
      description: t("skillInstallPlanExpiredDescription"),
      sourceExpired: true,
    };
  }
  const message = error.message.trim();
  return {
    title: t("skillInstallPlanErrorTitle"),
    description:
      !message || message === "API request failed"
        ? t("skillInstallPlanErrorDescription")
        : message,
    sourceExpired: false,
  };
}
