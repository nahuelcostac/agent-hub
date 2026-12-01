import {
  mkdir,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { AgentHubError } from "@agent-hub/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { createEnvironment, createPathGuard } from "../environment/index.js";
import { createMemoryPlanningFs, createPlanningFs } from "../planning/index.js";
import {
  computeTreeHash,
  planRemoveStoredSkill,
  planStoreSkill,
  storeDirFor,
} from "./index.js";

// The testkit package is compiled independently of core in the root build.
const testkitPackage = "@agent-hub/testkit";
const { createSandbox } = (await import(testkitPackage)) as {
  createSandbox(fixture?: {
    name: string;
    files: Record<string, string | { symlink: string }>;
  }): Promise<{
    home: string;
    envVars: Record<string, string>;
    tree(): Promise<string[]>;
    read(path: string): Promise<string>;
    cleanup(): Promise<void>;
  }>;
};

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function makeSandbox(files: Record<string, string> = {}) {
  const box = await createSandbox({ name: "registry-store", files });
  cleanups.push(box.cleanup);
  return box;
}

function isUnderDir(parent: string, target: string): boolean {
  const rel = relative(parent, target);
  return (
    rel !== "" &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

describe("storeDirFor and skill name validation", () => {
  test("builds absolute paths under $AGENT_HUB_HOME/skills for valid skill names", () => {
    const env = createEnvironment({
      home: "/virtual/home",
      env: { AGENT_HUB_HOME: "/virtual/home/hub" },
    });

    for (const name of [
      "a",
      "pdf",
      "code-review",
      "skill_v1.2-beta",
      "0".repeat(64),
    ]) {
      const dir = storeDirFor(env, name);
      expect(dir).toBe(`/virtual/home/hub/skills/${name}`);
      expect(isUnderDir(env.agentHubHome, dir)).toBe(true);
    }
  });

  test("rejects traversal, separators, uppercase, empty, and overly long names", () => {
    const env = createEnvironment({ home: "/virtual/home", env: {} });
    const invalidNames = [
      "",
      ".",
      "..",
      "../escape",
      "nested/skill",
      "nested\\skill",
      "/abs",
      ".hidden",
      "-leading-dash",
      "_leading-underscore",
      "UpperCase",
      "has space",
      "bad\0null",
      "a".repeat(65),
    ];

    for (const name of invalidNames) {
      expect(() => storeDirFor(env, name), name).toThrow(
        expect.objectContaining({
          code: "VALIDATION",
          diagnostics: [
            expect.objectContaining({
              code: "SKILL_NAME_INVALID",
              severity: "error",
              field: "name",
            }),
          ],
        }),
      );
    }
  });
});

describe("planStoreSkill and planRemoveStoredSkill", () => {
  test("plans copy-dir and remove-dir through PlanningFs overlay", async () => {
    const env = createEnvironment({ home: "/virtual/home", env: {} });
    const fs = createMemoryPlanningFs({
      "/staging/pdf/SKILL.md": "# PDF\n",
      "/staging/pdf/scripts/helper.sh": "echo hi\n",
    });

    const dest = planStoreSkill(fs, env, {
      name: "pdf",
      fromDir: "/staging/pdf",
    });
    expect(dest).toBe("/virtual/home/.agent-hub/skills/pdf");
    expect(await fs.readText(`${dest}/SKILL.md`)).toBe("# PDF\n");
    expect(await fs.readdir(dest)).toEqual(["SKILL.md", "scripts"]);

    const changesAfterStore = await fs.changes();
    expect(changesAfterStore).toEqual([
      {
        path: dest,
        kind: "copy-dir",
        beforeHash: null,
        sourceDir: "/staging/pdf",
      },
    ]);
    expect(isUnderDir(env.agentHubHome, changesAfterStore[0].path)).toBe(true);

    // Removing a newly staged (not yet on disk) skill cancels the planned copy.
    const removed = planRemoveStoredSkill(fs, env, "pdf");
    expect(removed).toBe(dest);
    expect(await fs.exists(dest)).toBe(false);
    expect(await fs.changes()).toEqual([]);
  });

  test("validates name and source directory before mutating the overlay", async () => {
    const env = createEnvironment({ home: "/virtual/home", env: {} });
    const fs = createMemoryPlanningFs({
      "/staging/pdf/SKILL.md": "# PDF\n",
    });

    expect(() =>
      planStoreSkill(fs, env, { name: "../escape", fromDir: "/staging/pdf" }),
    ).toThrow(expect.objectContaining({ code: "VALIDATION" }));

    expect(() =>
      planStoreSkill(fs, env, { name: "pdf", fromDir: "   " }),
    ).toThrow(expect.objectContaining({ code: "VALIDATION" }));

    expect(() =>
      planStoreSkill(fs, env, { name: "pdf", fromDir: "/staging/missing" }),
    ).toThrow(expect.objectContaining({ code: "NOT_FOUND" }));

    expect(() => planRemoveStoredSkill(fs, env, "bad/name")).toThrow(
      expect.objectContaining({ code: "VALIDATION" }),
    );

    expect(await fs.changes()).toEqual([]);
  });

  test("plans store and removal strictly under $AGENT_HUB_HOME in a real sandbox without touching disk", async () => {
    const box = await makeSandbox({
      "staging/code-review/SKILL.md": "---\nname: code-review\n---\nReview\n",
      "staging/code-review/refs/checklist.md": "- check edge cases\n",
      ".agent-hub/skills/legacy/SKILL.md": "# Legacy\n",
    });
    const beforeTree = await box.tree();
    const env = createEnvironment({ home: box.home, env: box.envVars });
    const guard = createPathGuard({
      writableRoots: [env.agentHubHome],
      neverTouch: [],
      sandboxRoot: env.homeDir,
    });
    const fs = createPlanningFs(env, guard);

    const storedDest = planStoreSkill(fs, env, {
      name: "code-review",
      fromDir: join(box.home, "staging", "code-review"),
    });
    const removedDir = planRemoveStoredSkill(fs, env, "legacy");

    expect(await fs.readText(join(storedDest, "SKILL.md"))).toContain("Review");
    expect(await fs.exists(removedDir)).toBe(false);

    const changes = await fs.changes();
    expect(changes).toEqual([
      {
        path: storedDest,
        kind: "copy-dir",
        beforeHash: null,
        sourceDir: join(box.home, "staging", "code-review"),
      },
      {
        path: removedDir,
        kind: "remove-dir",
        beforeHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    ]);
    for (const change of changes) {
      expect(isUnderDir(env.agentHubHome, change.path)).toBe(true);
    }
    expect(await box.tree()).toEqual(beforeTree);
  });
});

describe("computeTreeHash", () => {
  test("produces the same sha256 regardless of file creation order or mtimes", async () => {
    const box = await makeSandbox();
    const dirA = join(box.home, "tree-a");
    const dirB = join(box.home, "tree-b");

    // Populate dirA in forward order.
    await mkdir(join(dirA, "alpha", "deep"), { recursive: true });
    await mkdir(join(dirA, "empty-dir"), { recursive: true });
    await mkdir(join(dirA, "zeta"), { recursive: true });
    await writeFile(join(dirA, "SKILL.md"), "# Skill\n");
    await writeFile(
      join(dirA, "alpha", "deep", "data.bin"),
      Buffer.from([0, 1, 255, 42]),
    );
    await writeFile(join(dirA, "zeta", "note.txt"), "hello world");
    await symlink("../zeta/note.txt", join(dirA, "alpha", "link-note"));

    // Populate dirB in reverse order with different timestamps.
    await mkdir(join(dirB, "zeta"), { recursive: true });
    await mkdir(join(dirB, "alpha", "deep"), { recursive: true });
    await mkdir(join(dirB, "empty-dir"), { recursive: true });
    await writeFile(join(dirB, "zeta", "note.txt"), "hello world");
    await symlink("../zeta/note.txt", join(dirB, "alpha", "link-note"));
    await writeFile(
      join(dirB, "alpha", "deep", "data.bin"),
      Buffer.from([0, 1, 255, 42]),
    );
    await writeFile(join(dirB, "SKILL.md"), "# Skill\n");
    await utimes(
      join(dirB, "SKILL.md"),
      new Date(1_700_000_000_000),
      new Date(1_700_000_000_000),
    );

    const hashA = await computeTreeHash(dirA);
    const hashB = await computeTreeHash(dirB);

    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).toBe(hashB);

    // Hashing through a symlink to the root directory returns the same digest.
    const rootLink = join(box.home, "tree-a-link");
    await symlink(dirA, rootLink);
    expect(await computeTreeHash(rootLink)).toBe(hashA);
  });

  test("is sensitive to content, binary bytes, file names, empty dirs, and symlink targets", async () => {
    const box = await makeSandbox({
      "skill/SKILL.md": "# Demo\n",
      "skill/sub/file.txt": "original",
    });
    const dir = join(box.home, "skill");
    await writeFile(join(dir, "raw.bin"), Buffer.from([1, 2, 3, 4]));
    await symlink("sub/file.txt", join(dir, "ref"));

    const baseline = await computeTreeHash(dir);

    // 1. Text content change.
    await writeFile(join(dir, "SKILL.md"), "# Demo!\n");
    const afterTextChange = await computeTreeHash(dir);
    expect(afterTextChange).not.toBe(baseline);
    await writeFile(join(dir, "SKILL.md"), "# Demo\n");
    expect(await computeTreeHash(dir)).toBe(baseline);

    // 2. Binary byte change.
    await writeFile(join(dir, "raw.bin"), Buffer.from([1, 2, 3, 5]));
    expect(await computeTreeHash(dir)).not.toBe(baseline);
    await writeFile(join(dir, "raw.bin"), Buffer.from([1, 2, 3, 4]));
    expect(await computeTreeHash(dir)).toBe(baseline);

    // 3. File rename.
    await rename(join(dir, "sub", "file.txt"), join(dir, "sub", "renamed.txt"));
    expect(await computeTreeHash(dir)).not.toBe(baseline);
    await rename(join(dir, "sub", "renamed.txt"), join(dir, "sub", "file.txt"));
    expect(await computeTreeHash(dir)).toBe(baseline);

    // 4. Empty directory addition.
    await mkdir(join(dir, "empty"));
    expect(await computeTreeHash(dir)).not.toBe(baseline);
    await rm(join(dir, "empty"), { recursive: true });
    expect(await computeTreeHash(dir)).toBe(baseline);

    // 5. Symlink target change (including dangling target).
    await rm(join(dir, "ref"));
    await symlink("sub/missing.txt", join(dir, "ref"));
    const afterLinkChange = await computeTreeHash(dir);
    expect(afterLinkChange).not.toBe(baseline);

    // 6. Regular file with content equal to symlink target has a different hash than the symlink.
    await rm(join(dir, "ref"));
    await writeFile(join(dir, "ref"), "sub/missing.txt");
    expect(await computeTreeHash(dir)).not.toBe(afterLinkChange);

    // 7. Self-referential symlink is hashed by target without infinite recursion.
    await symlink(".", join(dir, "self-loop"));
    const withLoop = await computeTreeHash(dir);
    expect(withLoop).toMatch(/^[a-f0-9]{64}$/);
    expect(withLoop).not.toBe(baseline);
  });

  test("handles empty directories and rejects missing or non-directory paths", async () => {
    const box = await makeSandbox({ "plain.txt": "hello" });
    const emptyDir = join(box.home, "empty");
    await mkdir(emptyDir);

    const hash = await computeTreeHash(emptyDir);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(await computeTreeHash(emptyDir)).toBe(hash);

    await expect(computeTreeHash(join(box.home, "missing"))).rejects.toThrow(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
    await expect(computeTreeHash(join(box.home, "plain.txt"))).rejects.toThrow(
      expect.objectContaining({ code: "VALIDATION" }),
    );
    await expect(computeTreeHash("")).rejects.toBeInstanceOf(AgentHubError);
  });
});
