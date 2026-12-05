import { readlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createSandbox, type SandboxFixture } from "@agent-hub/testkit";
import { expect, it, vi } from "vitest";
import { createApplyEngine, createPlanStore } from "../apply/index.js";
import { createBackupService } from "../backup/index.js";
import { createEnvironment, createPathGuard } from "../environment/index.js";
import { createPlanningFs } from "../planning/index.js";
import { createRegistry } from "../registry/index.js";
import {
  createSkillSourceResolver,
  inspectGithubSource,
} from "../sources/index.js";
import { createSkillService } from "./skills.js";
import { createSourceStaging } from "./source-staging.js";

const sha = (digit: string) => digit.repeat(40);
const storedAt = "2026-01-01T00:00:00.000Z";
const skillMd = (name: string, version: string) =>
  `---\nname: ${name}\ndescription: ${version}\n---\n# ${version}\n`;

async function setup(
  onTestFinished: (cleanup: () => Promise<void>) => void,
  {
    files = {},
    githubFetch,
    now,
    envVars,
  }: {
    files?: SandboxFixture["files"];
    githubFetch: typeof fetch;
    now?: () => number;
    envVars?: Record<string, string>;
  },
) {
  const box = await createSandbox({ name: "skill-updates", files });
  const staging = createSourceStaging();
  onTestFinished(async () => {
    await staging.dispose();
    await box.cleanup();
  });
  const env = createEnvironment({
    home: box.home,
    env: { ...box.envVars, GIT_CONFIG_NOSYSTEM: "1", ...envVars },
  });
  const at = (...paths: string[]) => join(box.home, ...paths);
  const remote = at("remote");
  const guard = createPathGuard({
    writableRoots: [env.agentHubHome],
    neverTouch: [],
    sandboxRoot: env.homeDir,
  });
  const registry = createRegistry(env);
  const readRegistry = () => registry.read(createPlanningFs(env, guard));
  const engine = createApplyEngine({
    env,
    guard,
    backups: createBackupService(env),
  });
  const resolver = createSkillSourceResolver({
    env,
    tempDir: () => box.home,
    github: ({ input }) =>
      inspectGithubSource(input, env, {
        tempDir: () => box.home,
        testCloneUrl: `file://${pathToFileURL(remote).pathname}`,
      }),
  });
  const service = createSkillService({
    env,
    adapters: [],
    registry,
    resolver,
    planStore: createPlanStore(),
    staging,
    githubFetch,
    now,
  });

  async function git(...args: string[]) {
    const result = await env.exec("git", ["-C", remote, ...args]);
    expect(result.code, result.stderr).toBe(0);
    return result.stdout.trim();
  }

  return { at, box, engine, git, readRegistry, service };
}

it("checks a GitHub skill against a local Git repo and replaces its store through ApplyEngine", async ({
  onTestFinished,
}) => {
  const name = "review";
  const path = "skills/review";
  const store = ".agent-hub/skills/review";
  const symlink = ".agents/skills/review";
  let latest: string;
  let time = Date.parse(storedAt);
  const githubFetch = vi.fn<typeof fetch>(async () =>
    Response.json({ tree: [{ path, type: "tree", sha: latest }] }),
  );
  const { at, box, engine, git, readRegistry, service } = await setup(
    onTestFinished,
    {
      files: {
        [`remote/${path}/SKILL.md`]: skillMd(name, "Version one"),
        [`remote/${path}/obsolete.txt`]: "Remove me",
        [symlink]: { symlink: "../../.agent-hub/skills/review" },
      },
      githubFetch,
      now: () => time,
    },
  );
  async function commit(message: string) {
    await git("add", "-A");
    await git(
      "-c",
      "user.name=Update Test",
      "-c",
      "user.email=test@example.test",
      "commit",
      "-m",
      message,
    );
    return git("rev-parse", `HEAD:${path}`);
  }
  await git("init", "--initial-branch=team/skills");
  const firstTree = await commit("Add skill");
  latest = firstTree;

  const { sourceId } = await service.inspectSource({
    kind: "github",
    input: "example/repo@team/skills",
  });
  await engine.apply(
    await service.planInstall({ sourceId, skills: [name], harnesses: [] }),
  );
  const original = (await readRegistry()).skills[name];
  expect(original.source).toMatchObject({ subpath: path, treeSha: firstTree });
  const originalLink = await readlink(at(symlink));

  expect(await service.checkUpdates()).toEqual([
    {
      name,
      current: firstTree,
      latest: firstTree,
      updateAvailable: false,
      diagnostics: [],
    },
  ]);
  expect(githubFetch).toHaveBeenCalledWith(
    "https://api.github.com/repos/example/repo/git/trees/team%2Fskills?recursive=1",
    expect.objectContaining({
      headers: expect.not.objectContaining({
        Authorization: expect.anything(),
      }),
    }),
  );

  await writeFile(at("remote", path, "SKILL.md"), skillMd(name, "Version two"));
  await unlink(at("remote", path, "obsolete.txt"));
  latest = await commit("Update skill");
  time += 10 * 60_000;
  expect(await service.checkUpdates()).toEqual([
    {
      name,
      current: firstTree,
      latest,
      updateAvailable: true,
      diagnostics: [],
    },
  ]);

  const plan = await service.planUpdate({ names: [name, name] });
  expect(plan.blocking, JSON.stringify(plan.diagnostics)).toBe(false);
  expect(plan.operations).toHaveLength(1);
  expect(plan.changes).toEqual([
    expect.objectContaining({
      path: at(store),
      kind: "copy-dir",
      beforeHash: expect.any(String),
    }),
    expect.objectContaining({
      path: at(".agent-hub/registry.json"),
      kind: "modify",
    }),
  ]);
  expect(await box.read(`${store}/SKILL.md`)).toBe(
    skillMd(name, "Version one"),
  );
  expect((await readRegistry()).skills[name]).toEqual(original);

  await engine.apply(plan);
  expect(await box.read(`${store}/SKILL.md`)).toBe(
    skillMd(name, "Version two"),
  );
  await expect(box.read(`${store}/obsolete.txt`)).rejects.toMatchObject({
    code: "ENOENT",
  });
  expect(await readlink(at(symlink))).toBe(originalLink);
  const updated = (await readRegistry()).skills[name];
  expect(updated).toMatchObject({
    source: { treeSha: latest, commit: await git("rev-parse", "HEAD") },
    manifest: { description: "Version two" },
    installedAt: storedAt,
    updatedAt: new Date(time).toISOString(),
    storePath: original.storePath,
  });
  expect(updated.contentHash).not.toBe(original.contentHash);
  expect(await service.checkUpdates()).toEqual([
    { name, current: latest, latest, updateAvailable: false, diagnostics: [] },
  ]);
  expect((await service.planUpdate({ names: [name] })).changes).toEqual([]);
});

function managedGithub(
  name: string,
  repo: string,
  githubFields: Record<string, string> = {},
) {
  return {
    name,
    manifest: { name, description: "Test", frontmatter: {} },
    source: {
      kind: "github",
      repo,
      url: `https://github.com/${repo}`,
      subpath: "skills/test",
      ...githubFields,
    },
    storePath: `/unused/${name}`,
    contentHash: "content-hash",
    installedAt: storedAt,
    updatedAt: storedAt,
  };
}

function registryFile(skills: ReturnType<typeof managedGithub>[]) {
  return JSON.stringify({
    version: 1,
    skills: Object.fromEntries(skills.map((skill) => [skill.name, skill])),
    mcpServers: {},
  });
}

it("isolates GitHub request failures and shares cached checks until the ten-minute boundary", async ({
  onTestFinished,
}) => {
  const token = "test-token-from-environment";
  let time = Date.parse(storedAt);
  const treeSha = sha("a");
  const githubFetch = vi.fn<typeof fetch>(async (input, init) => {
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      `Bearer ${token}`,
    );
    const url = String(input);
    if (url.includes("/limited/")) {
      return new Response(token, {
        status: 403,
        headers: { "x-ratelimit-remaining": "0" },
      });
    }
    if (url.includes("/offline/")) throw new Error(token);
    return Response.json({
      tree: [{ path: "skills/test", type: "tree", sha: treeSha }],
    });
  });
  const { service } = await setup(onTestFinished, {
    files: {
      ".agent-hub/registry.json": registryFile([
        managedGithub("current", "org/shared", { treeSha }),
        managedGithub("old", "org/shared", { treeSha: sha("b") }),
        managedGithub("limited", "org/limited", { treeSha }),
        managedGithub("offline", "org/offline", { treeSha }),
      ]),
    },
    githubFetch,
    now: () => time,
    envVars: { GITHUB_TOKEN: token },
  });

  const results = await service.checkUpdates();
  expect(results).toEqual([
    {
      name: "current",
      current: treeSha,
      latest: treeSha,
      updateAvailable: false,
      diagnostics: [],
    },
    expect.objectContaining({
      name: "limited",
      updateAvailable: false,
      diagnostics: [expect.objectContaining({ code: "GITHUB_RATE_LIMIT" })],
    }),
    expect.objectContaining({
      name: "offline",
      updateAvailable: false,
      diagnostics: [expect.objectContaining({ code: "GITHUB_NETWORK" })],
    }),
    {
      name: "old",
      current: sha("b"),
      latest: treeSha,
      updateAvailable: true,
      diagnostics: [],
    },
  ]);
  expect(JSON.stringify(results)).not.toContain(token);
  expect(githubFetch).toHaveBeenCalledTimes(3);
  time += 10 * 60_000 - 1;
  expect(await service.checkUpdates()).toEqual(results);
  expect(githubFetch).toHaveBeenCalledTimes(3);
  time += 1;
  expect(await service.checkUpdates()).toEqual(results);
  expect(githubFetch).toHaveBeenCalledTimes(6);
});

it("resolves legacy root installs by commit and reports external Skills CLI updates without planning them", async ({
  onTestFinished,
}) => {
  const commit = sha("c");
  const treeSha = sha("d");
  const githubFetch = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.includes("/commits/")) {
      return Response.json({ commit: { tree: { sha: treeSha } } });
    }
    if (url.includes("?recursive=1")) {
      return Response.json({ truncated: true, tree: [] });
    }
    return Response.json({
      tree: [{ path: "external", type: "tree", sha: treeSha }],
    });
  });
  const { service, box } = await setup(onTestFinished, {
    files: {
      ".agent-hub/registry.json": registryFile([
        managedGithub("legacy", "org/root", { subpath: "", commit }),
      ]),
      ".agents/.skill-lock.json": JSON.stringify({
        version: 3,
        skills: {
          external: {
            source: "org/external",
            sourceType: "github",
            skillFolderHash: sha("a"),
            skillPath: "external/SKILL.md",
          },
        },
      }),
    },
    githubFetch,
  });
  expect(await service.checkUpdates()).toEqual([
    expect.objectContaining({
      name: "external",
      current: sha("a"),
      latest: treeSha,
      updateAvailable: true,
      diagnostics: [
        expect.objectContaining({ code: "SKILLS_CLI_REPORT_ONLY" }),
      ],
    }),
    {
      name: "legacy",
      current: treeSha,
      latest: treeSha,
      updateAvailable: false,
      diagnostics: [],
    },
  ]);
  const urls = githubFetch.mock.calls.map(([url]) => url);
  expect(urls).toEqual(
    expect.arrayContaining([
      `https://api.github.com/repos/org/root/commits/${commit}`,
      "https://api.github.com/repos/org/root/commits/HEAD",
      "https://api.github.com/repos/org/external/git/trees/HEAD",
    ]),
  );
  const plan = await service.planUpdate({ names: ["external"] });
  expect(plan).toMatchObject({
    blocking: true,
    changes: [],
    diagnostics: [
      expect.objectContaining({ code: "SKILL_UPDATE_UNSUPPORTED" }),
    ],
  });
  expect(await box.read(".agents/.skill-lock.json")).toContain(sha("a"));
});
