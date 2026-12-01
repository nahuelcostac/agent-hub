import {
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { AgentHubError, type Diagnostic } from "@agent-hub/contracts";
import type { Environment } from "../environment/index.js";
import {
  isWithinSource,
  readSourceDirectory,
  readSourceEntry,
  reportSourceDiagnostics,
  scanSource,
} from "./discover.js";

export type LocalSourceInput = {
  kind: "local";
  path: string;
  mode?: "link" | "copy";
};

async function stageDirectory(
  root: string,
  stagingDir: string,
  diagnostics: Diagnostic[],
): Promise<void> {
  async function copy(dir: string, prefix: string): Promise<void> {
    for (const entry of await readSourceDirectory(dir)) {
      const relPath = join(prefix, entry.name);
      const source = await readSourceEntry(
        root,
        join(dir, entry.name),
        relPath,
        diagnostics,
      );
      if (!source) continue;
      const destination = join(stagingDir, relPath);
      if (source.symlink) {
        const target = join(stagingDir, relative(root, source.path));
        await symlink(
          relative(dirname(destination), target) || ".",
          destination,
        );
      } else if (source.stat.isDirectory()) {
        await mkdir(destination);
        await copy(source.path, relPath);
      } else if (source.stat.isFile()) {
        await copyFile(source.path, destination);
      }
    }
  }

  await copy(root, "");
}

export async function inspectLocalSource(
  input: LocalSourceInput,
  env: Environment,
  tempDir: () => string = tmpdir,
) {
  const mode = input.mode ?? "copy";
  if (
    typeof input.path !== "string" ||
    !input.path.trim() ||
    input.path.includes("\0") ||
    (mode !== "copy" && mode !== "link")
  ) {
    throw new AgentHubError(
      "VALIDATION",
      "Expected a local directory and a valid staging mode.",
    );
  }

  const path = resolve(
    input.path === "~"
      ? env.homeDir
      : input.path.startsWith("~/")
        ? join(env.homeDir, input.path.slice(2))
        : input.path,
  );
  let root: string;
  try {
    root = await realpath(path);
    if (!(await stat(root)).isDirectory()) {
      throw new AgentHubError(
        "VALIDATION",
        "The local skill source must be a directory.",
      );
    }
  } catch (cause) {
    if (cause instanceof AgentHubError) throw cause;
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new AgentHubError(
        "VALIDATION",
        "The local skill source directory does not exist.",
        { cause },
      );
    }
    throw new AgentHubError(
      "SOURCE_FETCH_FAILED",
      "Could not access the local skill source.",
      { cause },
    );
  }

  const resolved = { kind: "local" as const, path, mode };
  const rootName = basename(path) || path;

  let copyDir: string | undefined;
  try {
    if (mode === "link") {
      return {
        resolved,
        stagingDir: path,
        skills: await scanSource(root, rootName),
      };
    }

    const temporaryRoot = await realpath(tempDir());
    if (isWithinSource(root, temporaryRoot)) {
      throw new AgentHubError(
        "VALIDATION",
        "The staging location must be outside the local skill source.",
      );
    }
    copyDir = await mkdtemp(join(temporaryRoot, "agent-hub-skills-"));
    const diagnostics: Diagnostic[] = [];
    await stageDirectory(root, copyDir, diagnostics);
    const skills = reportSourceDiagnostics(
      await scanSource(copyDir, rootName),
      diagnostics,
    );
    return { resolved, stagingDir: copyDir, skills };
  } catch (cause) {
    if (copyDir) await rm(copyDir, { recursive: true, force: true });
    if (cause instanceof AgentHubError) throw cause;
    throw new AgentHubError(
      "SOURCE_FETCH_FAILED",
      "Could not inspect the local skill source.",
      { cause },
    );
  }
}
