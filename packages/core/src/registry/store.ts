import { createHash } from "node:crypto";
import { lstat, readdir, readFile, readlink, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  AgentHubError,
  type Diagnostic,
  SKILL_NAME_RE,
} from "@agent-hub/contracts";
import type { Environment } from "../environment/index.js";
import type { PlanningFs } from "../planning/index.js";

const TREE_HASH_HEADER = "agent-hub-tree-v1\0";

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function assertValidSkillName(name: string): void {
  if (!SKILL_NAME_RE.test(name)) {
    const diagnostic: Diagnostic = {
      code: "SKILL_NAME_INVALID",
      severity: "error",
      message: `Skill name must match ${SKILL_NAME_RE.source}.`,
      field: "name",
    };
    throw new AgentHubError("VALIDATION", `Invalid skill name: "${name}"`, {
      diagnostics: [diagnostic],
    });
  }
}

function assertNonEmptyPath(input: string, label: string): string {
  if (input.trim().length === 0 || input.includes("\0")) {
    throw new AgentHubError("VALIDATION", `Invalid ${label} path.`);
  }
  return resolve(input);
}

/** Return the canonical store directory path for a managed skill copy. */
export function storeDirFor(env: Environment, name: string): string {
  assertValidSkillName(name);
  const skillsRoot = resolve(env.agentHubHome, "skills");
  const target = resolve(skillsRoot, name);
  if (dirname(target) !== skillsRoot) {
    throw new AgentHubError(
      "PATH_FORBIDDEN",
      `Skill store path escapes skills root: ${target}`,
    );
  }
  return target;
}

/** Plan copying a skill directory into `$AGENT_HUB_HOME/skills/<name>`. */
export function planStoreSkill(
  fs: PlanningFs,
  env: Environment,
  input: { name: string; fromDir: string },
): string {
  const destDir = storeDirFor(env, input.name);
  const sourceDir = assertNonEmptyPath(input.fromDir, "source directory");
  fs.copyDir(sourceDir, destDir);
  return destDir;
}

/** Plan removing a stored skill directory from `$AGENT_HUB_HOME/skills/<name>`. */
export function planRemoveStoredSkill(
  fs: PlanningFs,
  env: Environment,
  name: string,
): string {
  const targetDir = storeDirFor(env, name);
  fs.removeDir(targetDir);
  return targetDir;
}

async function resolveEntryKind(
  absPath: string,
  entry: {
    isSymbolicLink(): boolean;
    isDirectory(): boolean;
    isFile(): boolean;
  },
): Promise<"symlink" | "dir" | "file"> {
  if (entry.isSymbolicLink()) return "symlink";
  if (entry.isDirectory()) return "dir";
  if (entry.isFile()) return "file";

  const stats = await lstat(absPath);
  if (stats.isSymbolicLink()) return "symlink";
  if (stats.isDirectory()) return "dir";
  if (stats.isFile()) return "file";

  throw new AgentHubError(
    "VALIDATION",
    `Unsupported file type in tree: ${absPath}`,
  );
}

/**
 * Compute a deterministic sha256 digest of a directory tree.
 * Includes relative POSIX paths, entry kinds, raw file bytes, and raw symlink targets;
 * independent of filesystem readdir order and file timestamps.
 */
export async function computeTreeHash(dir: string): Promise<string> {
  const root = assertNonEmptyPath(dir, "directory");
  let rootStats: Awaited<ReturnType<typeof stat>>;
  try {
    rootStats = await stat(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new AgentHubError("NOT_FOUND", `Directory not found: ${root}`);
    }
    throw error;
  }
  if (!rootStats.isDirectory()) {
    throw new AgentHubError("VALIDATION", `Path is not a directory: ${root}`);
  }

  const hash = createHash("sha256");
  hash.update(TREE_HASH_HEADER);

  async function walk(currentDir: string, relPrefix: string): Promise<void> {
    const entries = await readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => compareCodeUnits(a.name, b.name));

    for (const entry of entries) {
      const absPath = join(currentDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const relBytes = Buffer.from(relPath, "utf8");
      const kind = await resolveEntryKind(absPath, entry);

      if (kind === "dir") {
        hash.update(`D\0${relBytes.byteLength}\0`);
        hash.update(relBytes);
        hash.update("\0");
        await walk(absPath, relPath);
      } else if (kind === "file") {
        const content = await readFile(absPath);
        hash.update(`F\0${relBytes.byteLength}\0`);
        hash.update(relBytes);
        hash.update(`\0${content.byteLength}\0`);
        hash.update(content);
        hash.update("\0");
      } else {
        const target = await readlink(absPath);
        const targetBytes = Buffer.from(target, "utf8");
        hash.update(`L\0${relBytes.byteLength}\0`);
        hash.update(relBytes);
        hash.update(`\0${targetBytes.byteLength}\0`);
        hash.update(targetBytes);
        hash.update("\0");
      }
    }
  }

  await walk(root, "");
  return hash.digest("hex");
}
