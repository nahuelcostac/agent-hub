import { mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { AgentHubError, type SkillSource } from "@agent-hub/contracts";
import type { Environment } from "../environment/index.js";
import { discoverSkills, isWithinSource } from "./discover.js";

type GithubSource = Extract<SkillSource, { kind: "github" }>;

const REPO = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9_.-]+)$/i;
const HTTPS = /^https:\/\/github\.com\//i;
const SSH = "git@github.com:";
// Keep the checkout available while a plan is built and reviewed.
const STAGING_TTL_MS = 30 * 60_000;

function invalidInput(): never {
  throw new AgentHubError(
    "VALIDATION",
    "Expected a GitHub repository, ref, or tree URL.",
  );
}

function hasControlCharacters(value: string): boolean {
  return [...value].some(
    (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
  );
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return invalidInput();
  }
}

export function parseGithubSource(input: string): GithubSource {
  const value = input.trim();
  if (hasControlCharacters(value)) invalidInput();

  let repo: string;
  let ref: string | undefined;
  let subpath: string | undefined;
  let ssh = false;
  const https = value.match(HTTPS);
  if (https) {
    const [owner, name, view, encodedRef, ...path] = value
      .slice(https[0].length)
      .split("/");
    repo = `${owner}/${name ?? ""}`;
    if (view !== undefined) {
      if (view !== "tree" || !encodedRef || /[?#]/.test(value)) invalidInput();
      ref = decodeSegment(encodedRef);
      const segments = path.map(decodeSegment);
      if (
        segments.some(
          (part) =>
            !part ||
            part === "." ||
            part === ".." ||
            part.toLowerCase() === ".git" ||
            /[/\\]/.test(part) ||
            hasControlCharacters(part),
        )
      )
        invalidInput();
      subpath = segments.join("/") || undefined;
    }
  } else if (value.startsWith(SSH)) {
    ssh = true;
    repo = value.slice(SSH.length);
    if (!repo.endsWith(".git")) invalidInput();
  } else {
    const at = value.indexOf("@");
    repo = at < 0 ? value : value.slice(0, at);
    ref = at < 0 ? undefined : value.slice(at + 1);
  }

  if (https || ssh) repo = repo.replace(/\.git$/, "");
  const match = REPO.exec(repo);
  if (!match || match[2] === "." || match[2] === "..") invalidInput();
  if (
    ref !== undefined &&
    (!ref ||
      ref.startsWith("-") ||
      ref === "@" ||
      ref.endsWith(".") ||
      ref.includes("..") ||
      ref.includes("@{") ||
      /[\s~^:?*[\\]/.test(ref) ||
      hasControlCharacters(ref) ||
      ref
        .split("/")
        .some(
          (part) => !part || part.startsWith(".") || part.endsWith(".lock"),
        ))
  )
    invalidInput();

  const url = ssh ? `${SSH}${repo}.git` : `https://github.com/${repo}`;
  return {
    kind: "github",
    repo,
    url,
    ...(ref && { ref }),
    ...(subpath && { subpath }),
  };
}

type GithubSourceOptions = {
  tempDir?: () => string;
  timeoutMs?: number;
  stagingTtlMs?: number;
  /** Lets tests clone a local fixture for a valid GitHub input. */
  testCloneUrl?: `file://${string}`;
};

export async function inspectGithubSource(
  input: string,
  env: Environment,
  {
    tempDir = tmpdir,
    timeoutMs = 30_000,
    stagingTtlMs = STAGING_TTL_MS,
    testCloneUrl,
  }: GithubSourceOptions = {},
) {
  const source = parseGithubSource(input);
  let temporaryDir: string | undefined;
  const unsetGitVariables = Object.keys(env.env)
    .filter((name) => name.startsWith("GIT_"))
    .flatMap((name) => ["-u", name]);

  async function git(
    args: string[],
    message: string,
    fetch = false,
  ): Promise<string> {
    const result = await env.exec(
      "env",
      [
        ...unsetGitVariables,
        "GIT_CONFIG_NOSYSTEM=1",
        "GIT_TERMINAL_PROMPT=0",
        "GIT_ASKPASS=",
        "SSH_ASKPASS_REQUIRE=never",
        ...(!fetch ? ["GIT_CONFIG_GLOBAL=/dev/null"] : []),
        "git",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.sshCommand=ssh -o BatchMode=yes",
        "-c",
        "protocol.allow=never",
        "-c",
        "protocol.https.allow=always",
        "-c",
        "protocol.ssh.allow=always",
        "-c",
        `protocol.file.allow=${testCloneUrl ? "always" : "never"}`,
        "-c",
        "credential.interactive=false",
        "-c",
        "http.followRedirects=false",
        ...args,
      ],
      { timeoutMs },
    );
    if (result.code === 127) {
      throw new AgentHubError(
        "SOURCE_FETCH_FAILED",
        "Git is required to fetch GitHub skills. Install Git and make it available on PATH.",
      );
    }
    if (result.code === 124) {
      throw new AgentHubError(
        "SOURCE_FETCH_FAILED",
        "Git timed out while inspecting the repository.",
      );
    }
    if (result.code !== 0)
      throw new AgentHubError("SOURCE_FETCH_FAILED", message);
    return result.stdout.trim();
  }

  try {
    const temp = await mkdtemp(
      join(await realpath(tempDir()), "agent-hub-github-"),
    );
    temporaryDir = temp;
    // Keep Git metadata outside the tree exposed to skill discovery.
    const metadata = join(temp, ".git");
    const checkout = join(temp, "worktree", basename(source.repo));
    await git(
      [
        "clone",
        "--bare",
        "--depth",
        "1",
        "--no-recurse-submodules",
        "--template=",
        ...(source.ref ? ["--branch", source.ref] : []),
        "--",
        testCloneUrl ?? source.url,
        metadata,
      ],
      "Could not clone the GitHub repository. Check the repository and ref, and configure Git credentials if access is required.",
      true,
    );
    const gitDir = ["--git-dir", metadata];
    const commit = await git(
      [...gitDir, "rev-parse", "HEAD"],
      "Could not read the GitHub commit.",
    );
    await mkdir(checkout, { recursive: true });
    await git(
      [
        ...gitDir,
        "--work-tree",
        checkout,
        "checkout",
        "--force",
        "--detach",
        "--no-recurse-submodules",
        "HEAD",
      ],
      "Could not extract the GitHub repository.",
    );

    const requestedDir = join(checkout, source.subpath ?? "");
    const stagingDir = await realpath(requestedDir).catch(() => undefined);
    if (
      !stagingDir ||
      !isWithinSource(checkout, stagingDir) ||
      !(await stat(stagingDir)).isDirectory()
    ) {
      throw new AgentHubError(
        "SOURCE_FETCH_FAILED",
        "The requested directory is missing from the GitHub repository.",
      );
    }

    const skills = await discoverSkills(requestedDir);
    const treeShas = new Map<string, string>();
    for (const skill of skills) {
      const skillDir = await realpath(join(stagingDir, skill.relPath));
      const path = relative(checkout, skillDir);
      const treeSha = await git(
        [...gitDir, "rev-parse", `HEAD:${path}`],
        "Could not read the skill tree from Git.",
      );
      treeShas.set(skill.relPath, treeSha);
    }

    await rm(metadata, { recursive: true, force: true });
    setTimeout(() => {
      void rm(temp, { recursive: true, force: true }).catch(() => {});
    }, stagingTtlMs).unref();
    return { resolved: { ...source, commit }, stagingDir, skills, treeShas };
  } catch (error) {
    if (temporaryDir) {
      await rm(temporaryDir, { recursive: true, force: true }).catch(() => {});
    }
    if (error instanceof AgentHubError) throw error;
    throw new AgentHubError(
      "SOURCE_FETCH_FAILED",
      "Could not inspect the GitHub skill source.",
    );
  }
}
