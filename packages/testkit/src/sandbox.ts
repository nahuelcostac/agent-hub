import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Sandbox, SandboxFixture } from "./types.js";

function toPosix(filePath: string): string {
  return sep === "/" ? filePath : filePath.split(sep).join("/");
}

function isInsideSandbox(home: string, candidate: string): boolean {
  const fromHome = relative(home, candidate);
  return (
    fromHome !== "" &&
    fromHome !== ".." &&
    !fromHome.startsWith(`..${sep}`) &&
    !isAbsolute(fromHome)
  );
}

function resolveInsideSandbox(home: string, rel: string): string {
  if (rel.length === 0 || isAbsolute(rel)) {
    throw new Error(`Sandbox path must be relative to HOME: "${rel}"`);
  }
  const resolved = resolve(home, rel);
  if (!isInsideSandbox(home, resolved)) {
    throw new Error(`Sandbox path escapes sandbox root: "${rel}"`);
  }
  return resolved;
}

function resolveSymlinkTarget(
  home: string,
  linkPath: string,
  target: string,
): string {
  if (target.length === 0) {
    throw new Error("Symlink target must not be empty");
  }
  if (isAbsolute(target)) {
    const resolved = resolve(target);
    if (!isInsideSandbox(home, resolved)) {
      throw new Error(`Symlink target escapes sandbox root: "${target}"`);
    }
    return resolved;
  }
  // Support parent-relative targets (e.g. "../../.agents/skills/code-review")
  // in addition to the default HOME-relative fixture convention.
  if (target === ".." || target.startsWith("../")) {
    const resolved = resolve(dirname(linkPath), target);
    if (!isInsideSandbox(home, resolved)) {
      throw new Error(`Symlink target escapes sandbox root: "${target}"`);
    }
    return target;
  }
  const resolved = resolve(home, target);
  if (!isInsideSandbox(home, resolved)) {
    throw new Error(`Symlink target escapes sandbox root: "${target}"`);
  }
  return resolved;
}

function compareCodeUnits(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

async function collectTree(
  home: string,
  currentDir: string,
  out: string[],
): Promise<void> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  entries.sort((a, b) => compareCodeUnits(a.name, b.name));

  for (const entry of entries) {
    const absEntry = join(currentDir, entry.name);
    const relPosix = toPosix(relative(home, absEntry));

    if (entry.isSymbolicLink()) {
      const rawTarget = await readlink(absEntry);
      const resolvedTarget = resolve(dirname(absEntry), rawTarget);
      const displayTarget = isInsideSandbox(home, resolvedTarget)
        ? toPosix(relative(home, resolvedTarget))
        : rawTarget;
      out.push(`${relPosix} -> ${displayTarget}`);
      continue;
    }

    if (entry.isDirectory()) {
      const beforeCount = out.length;
      await collectTree(home, absEntry, out);
      if (out.length === beforeCount) {
        out.push(`${relPosix}/`);
      }
      continue;
    }

    out.push(relPosix);
  }
}

function buildEnvVars(
  home: string,
  fixture?: SandboxFixture,
): Record<string, string> {
  const envVars: Record<string, string> = {
    HOME: home,
    AGENT_HUB_HOME: join(home, ".agent-hub"),
  };
  if (fixture?.env?.CLAUDE_CONFIG_DIR !== undefined) {
    envVars.CLAUDE_CONFIG_DIR = resolveInsideSandbox(
      home,
      fixture.env.CLAUDE_CONFIG_DIR,
    );
  }
  if (fixture?.env?.CODEX_HOME !== undefined) {
    envVars.CODEX_HOME = resolveInsideSandbox(home, fixture.env.CODEX_HOME);
  }
  return envVars;
}

function buildSandboxHandle(home: string, fixture?: SandboxFixture): Sandbox {
  const envVars = buildEnvVars(home, fixture);

  return {
    home,
    envVars,
    async cleanup(): Promise<void> {
      await rm(home, { recursive: true, force: true });
    },
    async read(rel: string): Promise<string> {
      const absPath = resolveInsideSandbox(home, rel);
      return readFile(absPath, "utf8");
    },
    async tree(): Promise<string[]> {
      const entries: string[] = [];
      await collectTree(home, home, entries);
      return entries;
    },
  };
}

/**
 * Materializes a fixture inside a caller-chosen directory (creating it if needed).
 * Existing symlink destinations at fixture paths are replaced cleanly.
 */
export async function populateSandbox(
  targetDir: string,
  fixture?: SandboxFixture,
): Promise<Sandbox> {
  await mkdir(targetDir, { recursive: true });
  const home = await realpath(targetDir);

  if (fixture) {
    const fileEntries: Array<[string, string]> = [];
    const symlinkEntries: Array<[string, string]> = [];

    for (const [rel, entry] of Object.entries(fixture.files)) {
      if (typeof entry === "string") {
        fileEntries.push([rel, entry]);
      } else {
        symlinkEntries.push([rel, entry.symlink]);
      }
    }

    // Write regular files first so symlink targets already exist on disk.
    for (const [rel, content] of fileEntries) {
      const absPath = resolveInsideSandbox(home, rel);
      await mkdir(dirname(absPath), { recursive: true });
      await writeFile(absPath, content, "utf8");
    }

    for (const [rel, target] of symlinkEntries) {
      const absPath = resolveInsideSandbox(home, rel);
      const resolvedTarget = resolveSymlinkTarget(home, absPath, target);
      await mkdir(dirname(absPath), { recursive: true });
      await rm(absPath, { recursive: true, force: true });
      await symlink(resolvedTarget, absPath);
    }
  }

  return buildSandboxHandle(home, fixture);
}

/**
 * Creates an isolated temporary HOME directory populated with the optional fixture.
 */
export async function createSandbox(
  fixture?: SandboxFixture,
): Promise<Sandbox> {
  const rawHome = await mkdtemp(join(tmpdir(), "agent-hub-sandbox-"));
  return populateSandbox(rawHome, fixture);
}
