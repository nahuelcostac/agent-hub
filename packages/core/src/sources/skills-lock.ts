import { resolve } from "node:path";
import { parseJsonStrict } from "@agent-hub/config-io";
import type { Diagnostic } from "@agent-hub/contracts";
import type { Environment } from "../environment/index.js";
import type { PlanningFs } from "../planning/index.js";

export const SKILLS_LOCK_VERSION = 3 as const;

export type SkillsLockEntry = Record<string, unknown>;

export interface SkillsLockResult {
  path: string;
  entries: Record<string, SkillsLockEntry>;
  diagnostics: Diagnostic[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Resolve the path to the `vercel-labs/skills` (`npx skills`) lock file.
 * Uses `$XDG_STATE_HOME/skills/.skill-lock.json` when `XDG_STATE_HOME` is set
 * in `env.env`, otherwise `<home>/.agents/.skill-lock.json`.
 */
export function resolveSkillsLockPath(env: Environment): string {
  const xdgStateHome = env.env.XDG_STATE_HOME?.trim();
  if (xdgStateHome) {
    return resolve(env.homeDir, xdgStateHome, "skills", ".skill-lock.json");
  }
  return resolve(env.homeDir, ".agents", ".skill-lock.json");
}

/**
 * Read the `npx skills` lock file (version 3 only) in read-only mode.
 * Missing lock files return empty entries with no diagnostics.
 * Unsupported versions or malformed files are ignored and reported as warning diagnostics.
 */
export async function readSkillsLock(
  env: Environment,
  fs: PlanningFs,
): Promise<SkillsLockResult> {
  const lockPath = resolveSkillsLockPath(env);
  const text = await fs.readText(lockPath);

  if (text === null) {
    if (await fs.exists(lockPath)) {
      return {
        path: lockPath,
        entries: {},
        diagnostics: [
          {
            code: "SKILLS_LOCK_INVALID",
            severity: "warning",
            message: "Skills CLI lock path exists but is not a regular file.",
            path: lockPath,
          },
        ],
      };
    }
    return { path: lockPath, entries: {}, diagnostics: [] };
  }

  if (text.trim().length === 0) {
    return {
      path: lockPath,
      entries: {},
      diagnostics: [
        {
          code: "SKILLS_LOCK_INVALID",
          severity: "warning",
          message: "Skills CLI lock file is empty.",
          path: lockPath,
        },
      ],
    };
  }

  const parsed = parseJsonStrict(text);
  if ("code" in parsed) {
    return {
      path: lockPath,
      entries: {},
      diagnostics: [
        {
          code: "SKILLS_LOCK_INVALID",
          severity: "warning",
          message: `Failed to parse skills CLI lock JSON: ${parsed.message}`,
          path: lockPath,
        },
      ],
    };
  }

  if (!isPlainObject(parsed.value)) {
    return {
      path: lockPath,
      entries: {},
      diagnostics: [
        {
          code: "SKILLS_LOCK_INVALID",
          severity: "warning",
          message: "Skills CLI lock root must be a JSON object.",
          path: lockPath,
        },
      ],
    };
  }

  const version = parsed.value.version;
  if (version !== SKILLS_LOCK_VERSION) {
    return {
      path: lockPath,
      entries: {},
      diagnostics: [
        {
          code: "SKILLS_LOCK_VERSION_UNSUPPORTED",
          severity: "warning",
          message: `Unsupported skills CLI lock version (${String(version)}); expected ${SKILLS_LOCK_VERSION}. Ignoring lock file.`,
          path: lockPath,
          field: "version",
        },
      ],
    };
  }

  const rawSkills = parsed.value.skills;
  if (!isPlainObject(rawSkills)) {
    return {
      path: lockPath,
      entries: {},
      diagnostics: [
        {
          code: "SKILLS_LOCK_INVALID",
          severity: "warning",
          message: "Skills CLI lock field 'skills' must be an object.",
          path: lockPath,
          field: "skills",
        },
      ],
    };
  }

  const diagnostics: Diagnostic[] = [];
  const entries: Record<string, SkillsLockEntry> = {};

  for (const [name, rawEntry] of Object.entries(rawSkills)) {
    if (name.length === 0 || !isPlainObject(rawEntry)) {
      diagnostics.push({
        code: "SKILLS_LOCK_ENTRY_INVALID",
        severity: "warning",
        message: `Invalid skills CLI lock entry for "${name}".`,
        path: lockPath,
        field: `skills.${name}`,
      });
      continue;
    }
    entries[name] = structuredClone(rawEntry);
  }

  return { path: lockPath, entries, diagnostics };
}
