import type { Dirent, Stats } from "node:fs";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  AgentHubError,
  type Diagnostic,
  type DiscoveredSkill,
  SKILL_NAME_RE,
} from "@agent-hub/contracts";
import {
  parseSkillMd,
  SKILL_DIAGNOSTIC_CODES,
  validateSkillDirName,
} from "../skills/index.js";

const SKILL_FILE = "SKILL.md";
const IGNORED_NAMES = new Set(["node_modules", ".git", "dist"]);
const SPECIAL_SKILLS_DIRS = new Set([".curated", ".experimental", ".system"]);
const MAX_FILES = 200;

export function isWithinSource(root: string, path: string): boolean {
  const offset = relative(root, path);
  return (
    offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset)
  );
}

async function statIfPresent(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

export async function readSourceEntry(
  root: string,
  path: string,
  relPath: string,
  diagnostics: Diagnostic[],
): Promise<{ path: string; stat: Stats; symlink: boolean } | undefined> {
  const entry = await statIfPresent(path);
  if (!entry) return undefined;
  if (!entry.isSymbolicLink()) return { path, stat: entry, symlink: false };

  let target: string;
  try {
    target = await realpath(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ELOOP" && code !== "ENOTDIR")
      throw error;
    diagnostics.push({
      code: "SOURCE_SYMLINK_UNRESOLVED",
      severity: "warning",
      message: "Skipped a symbolic link with an unresolved target.",
      path: relPath,
    });
    return undefined;
  }
  if (!isWithinSource(root, target)) {
    diagnostics.push({
      code: "SOURCE_SYMLINK_ESCAPE",
      severity: "warning",
      message: "Skipped a symbolic link that points outside the skill source.",
      path: relPath,
    });
    return undefined;
  }
  const stat = await statIfPresent(target);
  return stat && !stat.isSymbolicLink()
    ? { path: target, stat, symlink: true }
    : undefined;
}

export async function readSourceDirectory(path: string): Promise<Dirent[]> {
  const entries = await readdir(path, { withFileTypes: true });
  return entries
    .filter((entry) => !IGNORED_NAMES.has(entry.name))
    .sort((a, b) => compare(a.name, b.name));
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function reportSourceDiagnostics(
  skills: DiscoveredSkill[],
  diagnostics: Diagnostic[],
): DiscoveredSkill[] {
  const unique = new Map(
    diagnostics.map((item) => [`${item.code}/${item.path}`, item]),
  );
  for (const diagnostic of unique.values()) {
    const path = diagnostic.path ?? "";
    const affected = skills.filter(
      (skill) => !skill.relPath || path.startsWith(`${skill.relPath}/`),
    );
    for (const skill of affected.length ? affected : skills) {
      if (
        !skill.diagnostics.some(
          (item) => item.path === path && item.code === diagnostic.code,
        )
      ) {
        skill.diagnostics.push(diagnostic);
      }
    }
  }
  if (!skills.length && diagnostics.length) {
    throw new AgentHubError(
      "SOURCE_FETCH_FAILED",
      "No skills could be discovered in the source.",
      {
        diagnostics: [...unique.values()],
      },
    );
  }
  return skills;
}

export async function scanSource(
  root: string,
  rootName: string,
): Promise<DiscoveredSkill[]> {
  const diagnostics: Diagnostic[] = [];
  const skills: DiscoveredSkill[] = [];

  async function listFiles(dir: string, skillPath: string): Promise<string[]> {
    const files: string[] = [];
    async function visit(
      path: string,
      prefix: string,
      ancestors: Set<string>,
    ): Promise<void> {
      if (ancestors.has(path)) return;
      ancestors.add(path);
      for (const entry of await readSourceDirectory(path)) {
        const file = join(prefix, entry.name);
        if (entry.isFile()) {
          files.push(file);
        } else if (entry.isDirectory()) {
          await visit(join(path, entry.name), file, ancestors);
        } else if (entry.isSymbolicLink()) {
          const target = await readSourceEntry(
            root,
            join(path, entry.name),
            join(skillPath, file),
            diagnostics,
          );
          if (target?.stat.isFile()) files.push(file);
          if (target?.stat.isDirectory())
            await visit(target.path, file, ancestors);
        }
      }
      ancestors.delete(path);
    }
    await visit(dir, "", new Set());
    return files.sort().slice(0, MAX_FILES);
  }

  async function walk(
    dir: string,
    relPath: string,
    depth: number,
    ancestors: ReadonlySet<string>,
  ): Promise<void> {
    if (ancestors.has(dir)) return;
    const manifestFile = await readSourceEntry(
      root,
      join(dir, SKILL_FILE),
      join(relPath, SKILL_FILE),
      diagnostics,
    );
    if (manifestFile?.stat.isFile()) {
      const name = relPath ? basename(relPath) : rootName;
      const parsed = parseSkillMd(await readFile(manifestFile.path, "utf8"));
      const skillDiagnostics = parsed.diagnostics;
      if (
        !SKILL_NAME_RE.test(name) ||
        name === "synced" ||
        name === "anthropic-skills"
      ) {
        skillDiagnostics.push({
          code: SKILL_DIAGNOSTIC_CODES.NAME_INVALID,
          severity: "error",
          message: "The skill directory name is invalid or reserved.",
          field: "name",
        });
      }
      if (parsed.manifest) {
        const mismatch = validateSkillDirName(name, parsed.manifest);
        if (mismatch) skillDiagnostics.push(mismatch);
      }
      skills.push({
        name,
        relPath,
        ...(parsed.manifest && { manifest: parsed.manifest }),
        files: await listFiles(dir, relPath),
        diagnostics: skillDiagnostics,
      });
      return;
    }

    if (depth === 0) return;
    const nextAncestors = new Set(ancestors).add(dir);
    for (const entry of await readSourceDirectory(dir)) {
      if (
        entry.name === SKILL_FILE ||
        (!entry.isDirectory() && !entry.isSymbolicLink())
      )
        continue;
      const childPath = join(relPath, entry.name);
      const child = await readSourceEntry(
        root,
        join(dir, entry.name),
        childPath,
        diagnostics,
      );
      if (child?.stat.isDirectory()) {
        const maxDepth =
          relPath === "skills" && SPECIAL_SKILLS_DIRS.has(entry.name)
            ? Math.max(depth - 1, 3)
            : depth - 1;
        await walk(child.path, childPath, maxDepth, nextAncestors);
      }
    }
  }

  await walk(root, "", 0, new Set());
  if (!skills.length) {
    for (const container of ["skills", ".claude/skills", ".agents/skills"]) {
      let dir = root;
      let relPath = "";
      const ancestors = new Set<string>();
      for (const part of container.split("/")) {
        ancestors.add(dir);
        relPath = join(relPath, part);
        const child = await readSourceEntry(
          root,
          join(dir, part),
          relPath,
          diagnostics,
        );
        if (!child?.stat.isDirectory()) break;
        dir = child.path;
        if (relPath === container) await walk(dir, relPath, 3, ancestors);
      }
    }
    if (!skills.length) await walk(root, "", 5, new Set());
  }

  skills.sort((a, b) => compare(a.relPath, b.relPath));
  return reportSourceDiagnostics(skills, diagnostics);
}

export async function discoverSkills(
  rootDir: string,
): Promise<DiscoveredSkill[]> {
  try {
    const root = await realpath(rootDir);
    return await scanSource(root, basename(resolve(rootDir)) || root);
  } catch (cause) {
    if (cause instanceof AgentHubError) throw cause;
    throw new AgentHubError(
      "SOURCE_FETCH_FAILED",
      "Could not read the skill source.",
      { cause },
    );
  }
}
