import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, contentHash, editJson } from "@agent-hub/config-io";
import type { FileChange } from "@agent-hub/contracts";
import { createSandbox } from "@agent-hub/testkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createBackupService,
  createEnvironment,
  createPathGuard,
  createPlanningFs,
} from "../index.js";
import { createApplyEngine, createPlanStore } from "./index.js";

let sandbox: Awaited<ReturnType<typeof createSandbox>>;
let env: ReturnType<typeof createEnvironment>;
let guard: ReturnType<typeof createPathGuard>;
let backups: ReturnType<typeof createBackupService>;

beforeEach(async () => {
  sandbox = await createSandbox();
  env = createEnvironment({ home: sandbox.home, env: sandbox.envVars });
  guard = createPathGuard({
    writableRoots: [sandbox.home],
    neverTouch: [at("protected"), at("forbidden-copy", "private")],
  });
  backups = createBackupService(env);
});

afterEach(async () => {
  await sandbox.cleanup();
});

function at(...parts: string[]) {
  return join(sandbox.home, ...parts);
}

function planChanges(changes: FileChange[]) {
  return createPlanStore().create({ changes, diagnostics: [], operations: [] });
}

async function mode(path: string) {
  return (await lstat(path)).mode & 0o7777;
}

async function tree(path: string): Promise<unknown> {
  const stat = await lstat(path);
  if (stat.isSymbolicLink()) return [stat.mode, await readlink(path)];
  if (stat.isFile()) return [stat.mode, await readFile(path)];
  return [
    stat.mode,
    await Promise.all(
      (await readdir(path))
        .sort()
        .map(async (name) => [name, await tree(join(path, name))]),
    ),
  ];
}

describe("ApplyEngine", () => {
  it("uses private permissions below Agent Hub Home and standard permissions elsewhere", async () => {
    const config = at("custom", "codex", "config.toml");
    const registry = join(env.agentHubHome, "nested", "registry.json");
    const guard = createPathGuard({
      writableRoots: [config, registry],
      neverTouch: [],
    });
    const engine = createApplyEngine({ env, guard, backups });
    const plan = planChanges([
      { kind: "create", path: config, beforeHash: null, after: "" },
      { kind: "create", path: registry, beforeHash: null, after: "{}" },
    ]);

    await engine.apply(plan);

    expect(await mode(at("custom"))).toBe(0o755 & ~process.umask());
    expect(await mode(at("custom", "codex"))).toBe(0o755 & ~process.umask());
    expect(await mode(join(env.agentHubHome, "nested"))).toBe(
      0o700 & ~process.umask(),
    );
  });

  it("restricts ancestor creation to parents of a writable change", async () => {
    const ancestor = at("custom");
    const guard = createPathGuard({
      writableRoots: [join(ancestor, "config.toml")],
      neverTouch: [],
    });
    const engine = createApplyEngine({ env, guard, backups });
    for (const change of [
      { kind: "mkdir", path: ancestor, beforeHash: null },
      { kind: "create", path: ancestor, beforeHash: null, after: "" },
      { kind: "mkdir", path: at("unrelated"), beforeHash: null },
    ] satisfies FileChange[]) {
      await expect(engine.apply(planChanges([change]))).rejects.toMatchObject({
        code: "PATH_FORBIDDEN",
      });
    }
    expect(await sandbox.tree()).toEqual([]);
  });

  it("removes implicitly created roots and ancestors after a failed write", async () => {
    const existing = at("existing");
    await mkdir(existing);
    const ancestor = join(existing, "custom");
    const root = join(ancestor, ".agents", "skills");
    const file = join(root, "review", "SKILL.md");
    const guard = createPathGuard({ writableRoots: [root], neverTouch: [] });
    const failure = new Error("Injected write failure");
    const write = vi.fn(atomicWrite).mockImplementationOnce(async (...args) => {
      await atomicWrite(...args);
      throw failure;
    });
    const engine = createApplyEngine({
      env,
      guard,
      backups,
      fsOps: { atomicWrite: write },
    });
    const plan = planChanges([
      { kind: "create", path: file, beforeHash: null, after: "Review" },
    ]);

    await expect(engine.apply(plan)).rejects.toBe(failure);
    expect(await readdir(existing)).toEqual([]);
    await expect(engine.apply(plan)).resolves.toMatchObject({
      planId: plan.id,
    });
    expect(await readFile(file, "utf8")).toBe("Review");
  });

  it("keeps an ancestor directory that replaces one created during apply", async () => {
    const ancestor = at("custom");
    const original = at("moved");
    const file = join(ancestor, "config.toml");
    const guard = createPathGuard({ writableRoots: [file], neverTouch: [] });
    const failure = new Error("Injected write failure");
    const engine = createApplyEngine({
      env,
      guard,
      backups,
      fsOps: {
        atomicWrite: async () => {
          await rename(ancestor, original);
          await mkdir(ancestor);
          throw failure;
        },
      },
    });

    await expect(
      engine.apply(
        planChanges([
          { kind: "create", path: file, beforeHash: null, after: "" },
        ]),
      ),
    ).rejects.toBe(failure);
    expect(await readdir(ancestor)).toEqual([]);
    expect(await readdir(original)).toEqual([]);
  });

  it("applies a PlanningFs plan with text, links, directory overlays and private files", async () => {
    const work = at("work");
    await mkdir(at("work", "source", "empty"), { recursive: true });
    await mkdir(at("work", "dest"));
    await writeFile(at("work", "dest", "old"), "old");
    await writeFile(at("work", "source", "keep"), "original", { mode: 0o640 });
    await writeFile(at("work", "source", "omit"), "omit");
    await symlink("keep", at("work", "source", "relative-link"));
    await symlink("settings.json", at("work", "old-link"));
    await symlink("settings.json", at("work", "replace-with-file"));
    const config = join(work, "settings.json");
    const original = '{\r\n\t"unknown": true,\r\n\t"count": 1\r\n}\r\n';
    await writeFile(config, original, { mode: 0o600 });
    const expected = original.replace('"count": 1', '"count": 2');
    const registry = join(env.agentHubHome, "registry.json");

    const fs = createPlanningFs(env, guard);
    const edited = editJson((await fs.readText(config)) ?? "", [
      { path: ["count"], value: 2 },
    ]);
    expect(edited).toBe(expected);
    fs.writeText(config, expected);
    fs.writeText(join(work, "nested", "new", "file"), "new text");
    fs.writeText(registry, "{}");
    fs.symlink("settings.json", join(work, "current"));
    fs.remove(join(work, "old-link"));
    fs.writeText(join(work, "replace-with-file"), "new file");
    fs.copyDir(join(work, "source"), join(work, "dest"));
    fs.remove(join(work, "dest", "omit"));
    fs.writeText(join(work, "dest", "keep"), "edited after copying");
    const plan = planChanges((await fs.changes()).reverse());
    const engine = createApplyEngine({ env, guard, backups });
    const result = await engine.apply(plan, { reason: "Update config" });

    expect(result.planId).toBe(plan.id);
    expect(result.changed.slice().sort()).toEqual(
      plan.changes.map(({ path }) => path).sort(),
    );
    expect(await backups.get(result.backupId)).toMatchObject({
      reason: "Update config",
      planId: plan.id,
    });
    expect(await readFile(config, "utf8")).toBe(expected);
    expect(await mode(config)).toBe(0o600);
    expect(await readFile(join(work, "nested", "new", "file"), "utf8")).toBe(
      "new text",
    );
    expect(await mode(join(work, "nested", "new", "file"))).toBe(0o644);
    expect(await mode(registry)).toBe(0o600);
    expect(await readlink(join(work, "current"))).toBe("settings.json");
    await expect(lstat(join(work, "old-link"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(await readFile(join(work, "replace-with-file"), "utf8")).toBe(
      "new file",
    );
    expect((await readdir(join(work, "dest"))).sort()).toEqual([
      "empty",
      "keep",
      "relative-link",
    ]);
    expect(await readFile(join(work, "dest", "keep"), "utf8")).toBe(
      "edited after copying",
    );
    expect(await mode(join(work, "dest", "keep"))).toBe(0o640);
    expect(await readlink(join(work, "dest", "relative-link"))).toBe("keep");
    await expect(engine.apply(plan)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("puts directory creation and removal in dependency order and unlinks before relinking", async () => {
    await mkdir(at("old"));
    await writeFile(at("old", "child"), "child");
    await symlink("first-target", at("link"));
    const fs = createPlanningFs(env, guard);
    fs.removeDir(at("old"));
    const changes: FileChange[] = [
      ...(await fs.changes()),
      {
        kind: "create",
        path: at("new", "child"),
        beforeHash: null,
        after: "new child",
      },
      { kind: "mkdir", path: at("new"), beforeHash: null },
      {
        kind: "symlink",
        path: at("link"),
        beforeHash: null,
        linkTarget: "second-target",
      },
      {
        kind: "unlink",
        path: at("link"),
        beforeHash: contentHash("first-target"),
      },
      {
        kind: "delete",
        path: at("old", "child"),
        beforeHash: contentHash("child"),
      },
    ];
    const engine = createApplyEngine({ env, guard, backups });
    const result = await engine.apply(planChanges(changes));
    expect(result.changed).toEqual([
      at("link"),
      at("new"),
      at("new", "child"),
      at("old", "child"),
      at("old"),
    ]);
    expect(await readlink(at("link"))).toBe("second-target");
    expect(await readFile(at("new", "child"), "utf8")).toBe("new child");
    await expect(lstat(at("old"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports every stale path without opening a backup or writing to disk", async () => {
    await mkdir(at("work", "dir"), { recursive: true });
    await writeFile(at("work", "file"), "old");
    await writeFile(at("work", "dir", "child"), "old child");
    const fs = createPlanningFs(env, guard);
    fs.writeText(at("work", "file"), "new");
    fs.removeDir(at("work", "dir"));
    fs.writeText(at("untouched"), "new");
    const plan = planChanges(await fs.changes());
    await writeFile(at("work", "file"), "external");
    await writeFile(at("work", "dir", "child"), "external child");
    const before = await tree(sandbox.home);
    const engine = createApplyEngine({ env, guard, backups });
    await expect(engine.apply(plan)).rejects.toMatchObject({
      code: "PLAN_STALE",
      details: { paths: [at("work", "dir"), at("work", "file")] },
    });
    expect(await tree(sandbox.home)).toEqual(before);
    expect(await backups.list()).toEqual([]);
  });

  it("restores bytes, modes, links and empty directories after a writer fails", async () => {
    const work = at("work");
    await mkdir(join(work, "a-deleted", "empty"), { recursive: true });
    await chmod(join(work, "a-deleted", "empty"), 0o751);
    await writeFile(
      join(work, "a-deleted", "binary"),
      Buffer.from([0, 255, 128]),
      { mode: 0o640 },
    );
    await symlink("../b-settings", join(work, "a-deleted", "link"));
    await writeFile(join(work, "b-settings"), "old text", { mode: 0o600 });
    await symlink("b-settings", join(work, "c-link"));
    const fs = createPlanningFs(env, guard);
    fs.removeDir(join(work, "a-deleted"));
    fs.writeText(join(work, "b-settings"), "new text");
    fs.remove(join(work, "c-link"));
    fs.writeText(join(work, "d-created", "nested", "file"), "new file");
    fs.writeText(join(work, "e-last"), "last file");
    const plan = planChanges((await fs.changes()).reverse());
    const before = await tree(work);
    const failure = new Error("Injected write failure");
    const writer = vi
      .fn(atomicWrite)
      .mockImplementationOnce(atomicWrite)
      .mockImplementationOnce(atomicWrite)
      .mockImplementationOnce(async (...args) => {
        await atomicWrite(...args);
        throw failure;
      });
    const engine = createApplyEngine({
      env,
      guard,
      backups,
      fsOps: { atomicWrite: writer },
    });
    await expect(engine.apply(plan)).rejects.toBe(failure);
    expect(writer).toHaveBeenCalledTimes(3);
    expect(await tree(work)).toEqual(before);
    expect(await backups.list()).toHaveLength(1);
    await expect(engine.apply(plan)).resolves.toMatchObject({
      planId: plan.id,
    });
  });

  it("restores the original destination when copying fails partway through", async () => {
    await mkdir(at("work", "source", "nested"), { recursive: true });
    await mkdir(at("work", "dest", "empty"), { recursive: true });
    await writeFile(at("work", "source", "nested", "file"), "copied");
    await symlink("absent", at("work", "source", "link"));
    await writeFile(at("work", "dest", "link"), "formerly a file", {
      mode: 0o600,
    });
    await symlink("link", at("work", "dest", "old-link"));
    const fs = createPlanningFs(env, guard);
    fs.copyDir(at("work", "source"), at("work", "dest"));
    const before = await tree(at("work"));
    const failure = new Error("Injected copy failure");
    const engine = createApplyEngine({
      env,
      guard,
      backups,
      fsOps: {
        atomicWrite: async () => {
          throw failure;
        },
      },
    });
    await expect(engine.apply(planChanges(await fs.changes()))).rejects.toBe(
      failure,
    );
    expect(await tree(at("work"))).toEqual(before);
  });

  it("keeps an unchanged destination entry when a write fails before changing it", async () => {
    const file = at("existing");
    await writeFile(file, "original", { mode: 0o600 });
    const inode = (await lstat(file)).ino;
    const failure = new Error("Injected write failure before writing");
    const engine = createApplyEngine({
      env,
      guard,
      backups,
      fsOps: {
        atomicWrite: async () => {
          throw failure;
        },
      },
    });
    const plan = planChanges([
      {
        kind: "modify",
        path: file,
        beforeHash: contentHash("original"),
        after: "new",
      },
    ]);
    await expect(engine.apply(plan)).rejects.toBe(failure);
    expect(await readFile(file, "utf8")).toBe("original");
    expect((await lstat(file)).ino).toBe(inode);
  });

  it("removes a replacement symlink before rolling back its old children", async () => {
    const work = at("work");
    const dest = join(work, "dest");
    await mkdir(join(dest, "nested"), { recursive: true });
    await mkdir(join(work, "source"));
    await mkdir(at("protected", "child"), { recursive: true });
    await writeFile(join(dest, "nested", "child"), "old child");
    await writeFile(at("protected", "child", "keep"), "untouched");
    await symlink(at("protected"), join(work, "source", "nested"));
    const fs = createPlanningFs(env, guard);
    fs.copyDir(join(work, "source"), dest);
    fs.writeText(join(work, "last"), "last file");
    const before = await tree(work);
    const protectedBefore = await tree(at("protected"));
    const failure = new Error("Injected final write failure");
    const engine = createApplyEngine({
      env,
      guard,
      backups,
      fsOps: {
        atomicWrite: async () => {
          throw failure;
        },
      },
    });
    await expect(engine.apply(planChanges(await fs.changes()))).rejects.toBe(
      failure,
    );
    expect(await tree(work)).toEqual(before);
    expect(await tree(at("protected"))).toEqual(protectedBefore);
  });

  it("refuses expired or blocking plans without creating a backup", async () => {
    const plan = planChanges([
      { kind: "create", path: at("file"), beforeHash: null, after: "new" },
    ]);
    const engine = createApplyEngine({ env, guard, backups });
    const expired = { ...plan, expiresAt: new Date(0).toISOString() };
    await expect(engine.apply(expired)).rejects.toMatchObject({
      code: "PLAN_EXPIRED",
    });
    await expect(
      engine.apply({ ...plan, blocking: true }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await sandbox.tree()).toEqual([]);
  });

  it("serializes concurrent applications and does not apply the same ID twice", async () => {
    const engine = createApplyEngine({ env, guard, backups });
    const plan = planChanges([]);
    const first = engine.apply(plan);
    const second = engine.apply(plan);
    await expect(second).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(first).resolves.toMatchObject({ planId: plan.id });
    expect(await backups.list()).toHaveLength(1);
  });

  it("checks recursively affected paths with PathGuard before taking a backup", async () => {
    await mkdir(at("source"));
    await writeFile(at("source", "private"), "source");
    await writeFile(at("protected"), "protected");
    await symlink("protected", at("alias"));
    const engine = createApplyEngine({ env, guard, backups });
    await expect(
      engine.apply(
        planChanges([
          {
            kind: "copy-dir",
            path: at("forbidden-copy"),
            sourceDir: at("source"),
            beforeHash: null,
          },
        ]),
      ),
    ).rejects.toMatchObject({ code: "PATH_FORBIDDEN" });
    await expect(
      engine.apply(
        planChanges([
          {
            kind: "modify",
            path: at("protected"),
            beforeHash: contentHash("protected"),
            after: "new",
          },
        ]),
      ),
    ).rejects.toMatchObject({ code: "PATH_FORBIDDEN" });
    await engine.apply(
      planChanges([
        {
          kind: "modify",
          path: at("alias"),
          beforeHash: contentHash("protected"),
          after: "new",
        },
      ]),
    );
    expect(await readFile(at("protected"), "utf8")).toBe("protected");
    expect(await readFile(at("alias"), "utf8")).toBe("new");
  });
});
