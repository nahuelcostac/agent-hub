import { readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createSandbox } from "@agent-hub/testkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEnvironment } from "../environment/index.js";
import { inspectGithubSource, parseGithubSource } from "./github.js";

describe("parseGithubSource", () => {
  it.each([
    ["example/repo", {}],
    [" example/repo@feature/skills ", { ref: "feature/skills" }],
    ["https://github.com/example/repo", {}],
    ["https://github.com/example/repo.git", {}],
    ["https://github.com/example/repo/tree/v1", { ref: "v1" }],
    [
      "https://github.com/example/repo/tree/feature%2Fskills/team%20skills/review",
      { ref: "feature/skills", subpath: "team skills/review" },
    ],
    [
      "git@github.com:example/repo.git",
      { url: "git@github.com:example/repo.git" },
    ],
  ])("parses %s", (input, fields) => {
    expect(parseGithubSource(input)).toEqual({
      kind: "github",
      repo: "example/repo",
      url: "https://github.com/example/repo",
      ...fields,
    });
  });

  it.each([
    "",
    "example",
    "example/repo@",
    "example/repo@--upload-pack",
    "example/repo@bad..ref",
    "example/repo@refs//bad",
    "example/repo@bad\x00ref",
    "https://github.com:443/example/repo",
    "https://github.com.evil.example/example/repo",
    "https://user:password@github.com/example/repo",
    "https://github.com/example/repo?token=secret",
    "https://github.com/example/repo/blob/main/skills",
    "https://github.com/example/repo/tree/main/%2e%2e",
    "https://github.com/example/repo/tree/main/%2fetc",
    "https://github.com/example/repo/tree/main/%",
    "https://github.com/example/repo/tree/main/.git",
    "git@github.com:example/repo",
    "git@another.example:example/repo.git",
    "file:///tmp/repo",
  ])("rejects unsupported input %j", (input) => {
    expect(() => parseGithubSource(input)).toThrow(
      expect.objectContaining({ code: "VALIDATION" }),
    );
  });
});

describe("inspectGithubSource", () => {
  let box: Awaited<ReturnType<typeof createSandbox>>;
  let env: ReturnType<typeof createEnvironment>;
  let options: { tempDir: () => string; testCloneUrl: `file://${string}` };
  const manifest = (name: string) =>
    `---\nname: ${name}\ndescription: A test skill.\n---\n`;

  beforeEach(async () => {
    box = await createSandbox({
      name: "github-sources",
      files: {
        "fixture/.gitattributes": "SKILL.md filter=fixture\n",
        "fixture/skills/alpha/SKILL.md": manifest("alpha"),
        "fixture/skills/beta/SKILL.md": manifest("beta"),
      },
    });
    env = createEnvironment({
      home: box.home,
      env: {
        ...box.envVars,
        GIT_CONFIG_NOSYSTEM: "1",
        XDG_CONFIG_HOME: box.home,
      },
    });
    options = {
      tempDir: () => box.home,
      testCloneUrl: `file://${pathToFileURL(join(box.home, "remote.git")).pathname}`,
    };
  });

  afterEach(async () => {
    await box.cleanup();
  });

  async function git(...args: string[]) {
    const { code, stdout, stderr } = await env.exec("git", args);
    if (code !== 0) throw new Error(stderr);
    return stdout.trim();
  }

  async function stageNames() {
    return (await readdir(box.home)).filter((name) =>
      name.startsWith("agent-hub-github-"),
    );
  }

  async function createRemote() {
    const fixture = join(box.home, "fixture");
    const remote = join(box.home, "remote.git");
    await git("init", "--initial-branch=main", fixture);
    await symlink("../..", join(fixture, "escape"));
    await git("-C", fixture, "add", ".");
    await git(
      "-C",
      fixture,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-m",
      "Add skills",
    );
    await git("-C", fixture, "branch", "feature/skills");
    await writeFile(join(fixture, "skills/alpha/extra.txt"), "main change");
    await git("-C", fixture, "add", ".");
    await git(
      "-C",
      fixture,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-m",
      "Change main",
    );
    await git("clone", "--bare", fixture, remote);
    return remote;
  }

  it("stages the default branch and records the tree of each discovered skill", async () => {
    const remote = await createRemote();
    // A configured smudge filter could otherwise run during checkout.
    await git("config", "--global", "filter.fixture.smudge", "false");
    await git("config", "--global", "filter.fixture.required", "true");
    const result = await inspectGithubSource("example/repo", env, options);
    expect(result.resolved).toEqual({
      kind: "github",
      repo: "example/repo",
      url: "https://github.com/example/repo",
      commit: await git("--git-dir", remote, "rev-parse", "HEAD"),
    });
    expect(result.skills).toMatchObject([
      { name: "alpha", relPath: "skills/alpha" },
      { name: "beta", relPath: "skills/beta" },
    ]);
    expect(result.treeShas).toEqual(
      new Map([
        [
          "skills/alpha",
          await git("--git-dir", remote, "rev-parse", "HEAD:skills/alpha"),
        ],
        [
          "skills/beta",
          await git("--git-dir", remote, "rev-parse", "HEAD:skills/beta"),
        ],
      ]),
    );
    expect(
      await readFile(join(result.stagingDir, "skills/alpha/SKILL.md"), "utf8"),
    ).toBe(manifest("alpha"));
  });

  it("stages the requested branch and subpath and expires the staging directory", async () => {
    const remote = await createRemote();
    const result = await inspectGithubSource(
      "https://github.com/example/repo/tree/feature%2Fskills/skills/alpha",
      env,
      { ...options, stagingTtlMs: 50 },
    );
    expect(result.resolved).toMatchObject({
      commit: await git("--git-dir", remote, "rev-parse", "feature/skills"),
      ref: "feature/skills",
      subpath: "skills/alpha",
    });
    expect(result.skills).toMatchObject([{ name: "alpha", relPath: "" }]);
    expect(result.treeShas.get("")).toBe(
      await git(
        "--git-dir",
        remote,
        "rev-parse",
        "feature/skills:skills/alpha",
      ),
    );
    await vi.waitFor(async () => expect(await stageNames()).toEqual([]));
  });

  it("cleans up a failed clone and gives an actionable error", async () => {
    await expect(
      inspectGithubSource("example/repo", env, options),
    ).rejects.toMatchObject({
      code: "SOURCE_FETCH_FAILED",
      message: expect.stringContaining("configure Git credentials"),
    });
    expect(await stageNames()).toEqual([]);
  });

  it.each(["missing", "escape"])(
    "cleans up an invalid subpath (%s)",
    async (subpath) => {
      await createRemote();
      await expect(
        inspectGithubSource(
          `https://github.com/example/repo/tree/main/${subpath}`,
          env,
          options,
        ),
      ).rejects.toMatchObject({
        code: "SOURCE_FETCH_FAILED",
        message: expect.stringContaining("requested directory"),
      });
      expect(await stageNames()).toEqual([]);
    },
  );

  it("passes the timeout and suppresses Git stderr", async () => {
    const exec = vi.fn(async () => ({
      code: 124,
      stdout: "",
      stderr: "private token",
    }));
    await expect(
      inspectGithubSource(
        "example/repo",
        { ...env, exec },
        {
          tempDir: options.tempDir,
          timeoutMs: 200,
        },
      ),
    ).rejects.toMatchObject({
      code: "SOURCE_FETCH_FAILED",
      message: "Git timed out while inspecting the repository.",
    });
    expect(exec).toHaveBeenCalledWith(
      "env",
      expect.arrayContaining([
        "GIT_CONFIG_NOSYSTEM=1",
        "GIT_TERMINAL_PROMPT=0",
        "protocol.file.allow=never",
      ]),
      { timeoutMs: 200 },
    );
    expect(await stageNames()).toEqual([]);
  });
});
