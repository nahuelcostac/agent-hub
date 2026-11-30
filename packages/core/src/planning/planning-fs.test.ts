import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { contentHash } from "@agent-hub/config-io";
import { afterEach, expect, test } from "vitest";
import { createEnvironment, createPathGuard } from "../environment/index.js";
import { createMemoryPlanningFs, createPlanningFs } from "./index.js";

// The testkit package is compiled independently of core in the root build.
const testkitPackage = "@agent-hub/testkit";
const { createSandbox } = (await import(testkitPackage)) as {
  createSandbox(fixture?: {
    name: string;
    files: Record<string, string>;
  }): Promise<{
    home: string;
    tree(): Promise<string[]>;
    read(path: string): Promise<string>;
    cleanup(): Promise<void>;
  }>;
};

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function sandbox(files: Record<string, string> = {}) {
  const fixture = await createSandbox({ name: "planning", files });
  cleanups.push(fixture.cleanup);
  return fixture;
}

test("checks directory segments, real parents, protected aliases and sandbox boundaries", async () => {
  const { home } = await sandbox({
    "root/private/data": "",
    "root/config": "",
    "sibling/data": "",
  });
  const at = (...parts: string[]) => join(home, ...parts);
  await symlink(at("sibling"), at("root", "escape"));
  await symlink(at("root", "private"), at("root", "alias"));
  await symlink(at("sibling", "missing"), at("root", "dangling"));
  const guard = createPathGuard({
    writableRoots: [at("root"), at("root-other")],
    neverTouch: [at("root", "private"), at("root", "config")],
    sandboxRoot: home,
  });

  expect(guard.isWritable(at("root", "new", "file"))).toBe(true);
  expect(guard.isWritable(at("root", "escape"))).toBe(true);
  expect(guard.isWritable(at("root", "dangling"))).toBe(true);
  for (const target of [
    at("sibling", "data"),
    at("root-other-extra", "data"),
    at("root", "private"),
    at("root", "alias", "future", "data"),
    at("root", "escape", "a", "b"),
    at("root", "dangling", "data"),
    at("root", "config"),
    `${at("root")}/../sibling/data`,
    `${at("root")}/escape/../config`,
  ]) {
    expect(guard.isWritable(target), target).toBe(false);
    expect(() => guard.assertWritable(target)).toThrow(
      expect.objectContaining({ code: "PATH_FORBIDDEN" }),
    );
  }

  const outside = await sandbox();
  const sandboxGuard = createPathGuard({
    writableRoots: [home, outside.home],
    neverTouch: [],
    sandboxRoot: home,
  });
  expect(sandboxGuard.isWritable(join(outside.home, "new"))).toBe(false);
});

test("reads the final overlay and produces a plan without changing the disk tree or contents", async () => {
  const box = await sandbox({
    "sandbox/settings.json": '{"count": 1}\n',
    "sandbox/same": "same",
    "sandbox/source/skill.md": "skill",
    "sandbox/source/nested/note": "note",
    "sandbox/retired/old.txt": "old",
  });
  const home = join(box.home, "sandbox");
  const at = (...parts: string[]) => join(home, ...parts);
  await mkdir(at("source", "empty"));
  await symlink("settings.json", at("old-link"));
  await symlink("nested/note", at("source", "relative-link"));
  const binary = Buffer.from([0, 255, 128]);
  await writeFile(at("binary"), binary);
  const beforeTree = await box.tree();
  const disk = createPlanningFs(
    createEnvironment({ home, env: {} }),
    createPathGuard({ writableRoots: [box.home], neverTouch: [] }),
  );

  const settings = at("settings.json");
  expect(await disk.readText(settings)).toBe('{"count": 1}\n');
  const stats = await disk.lstat(settings);
  disk.writeText(settings, '{"count": 2}\n');
  expect(await disk.readText(settings)).toBe('{"count": 2}\n');
  disk.writeText(settings, '{"count": 3}\n', { harnessId: "codex" });
  expect(await disk.lstat(settings)).toEqual(stats);
  disk.writeText(at("same"), "same");
  disk.writeText(at("scratch"), "temporary");
  disk.remove(at("scratch"));
  disk.remove(at("old-link"));
  disk.remove(at("binary"));
  disk.symlink("settings.json", at("current"));
  disk.copyDir(at("source"), at("installed"));
  disk.removeDir(at("retired"));

  expect(await disk.readText(at("current"))).toBe('{"count": 3}\n');
  expect(await disk.readlink(at("current"))).toBe("settings.json");
  expect(await disk.realpath(at("current"))).toBe(settings);
  expect(await disk.lstat(at("current"))).toMatchObject({ kind: "symlink" });
  expect(await disk.readdir(at("installed"))).toEqual([
    "empty",
    "nested",
    "relative-link",
    "skill.md",
  ]);
  expect(await disk.readText(at("installed", "relative-link"))).toBe("note");
  expect(await disk.realpath(at("installed", "relative-link"))).toBe(
    at("installed", "nested", "note"),
  );
  expect(await disk.exists(at("retired", "old.txt"))).toBe(false);
  expect(await disk.readdir(at("retired"))).toEqual([]);

  expect(await disk.changes()).toEqual([
    {
      path: settings,
      kind: "modify",
      beforeHash: contentHash('{"count": 1}\n'),
      before: '{"count": 1}\n',
      after: '{"count": 3}\n',
      harnessId: "codex",
    },
    {
      path: at("old-link"),
      kind: "unlink",
      beforeHash: contentHash("settings.json"),
    },
    { path: at("binary"), kind: "delete", beforeHash: contentHash(binary) },
    {
      path: at("current"),
      kind: "symlink",
      beforeHash: null,
      linkTarget: "settings.json",
    },
    {
      path: at("installed"),
      kind: "copy-dir",
      beforeHash: null,
      sourceDir: at("source"),
    },
    {
      path: at("retired"),
      kind: "remove-dir",
      beforeHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    },
  ]);
  expect(await box.tree()).toEqual(beforeTree);
  expect(await box.read("sandbox/settings.json")).toBe('{"count": 1}\n');
  expect(await box.read("sandbox/retired/old.txt")).toBe("old");
});

test("guards all mutations including recursive targets and staged symlink parents", async () => {
  const { home } = await sandbox({
    "allowed/occupied/protected": "private",
    "allowed/source/protected": "new",
    "outside/file": "outside",
  });
  const allowed = join(home, "allowed");
  const outside = join(home, "outside");
  const disk = createPlanningFs(
    createEnvironment({ home: allowed, env: {} }),
    createPathGuard({
      writableRoots: [home],
      neverTouch: [
        join(allowed, "occupied", "protected"),
        join(allowed, "destination", "protected"),
      ],
    }),
  );
  const outsideFile = join(outside, "file");
  const staged = join(allowed, "staged");
  disk.symlink(outside, staged);
  for (const mutate of [
    () => disk.writeText(outsideFile, "changed"),
    () => disk.symlink(allowed, outsideFile),
    () => disk.remove(outsideFile),
    () => disk.copyDir(join(allowed, "source"), join(outside, "copy")),
    () => disk.removeDir(outside),
    () => disk.writeText(join(staged, "file"), "changed"),
    () => disk.removeDir(join(allowed, "occupied")),
    () => disk.copyDir(join(allowed, "source"), join(allowed, "destination")),
  ]) {
    expect(mutate).toThrow(expect.objectContaining({ code: "PATH_FORBIDDEN" }));
  }
  expect(await disk.changes()).toEqual([
    { path: staged, kind: "symlink", beforeHash: null, linkTarget: outside },
  ]);
});

test("keeps the original disk precondition if the source file changes during planning", async () => {
  const { home } = await sandbox({ settings: "original" });
  const settings = join(home, "settings");
  const disk = createPlanningFs(
    createEnvironment({ home, env: {} }),
    createPathGuard({ writableRoots: [home], neverTouch: [] }),
  );
  expect(await disk.readText(settings)).toBe("original");
  await writeFile(settings, "external");
  disk.writeText(settings, "planned");
  expect(await disk.changes()).toEqual([
    {
      path: settings,
      kind: "modify",
      beforeHash: contentHash("original"),
      before: "original",
      after: "planned",
    },
  ]);
});

test("the memory overlay composes aliases, file replacements, and canceled directories", async () => {
  const fs = createMemoryPlanningFs({
    "/workspace/config": "old",
    "/workspace/source/child": "copy",
    "/workspace/link": { symlink: "config" },
    "/workspace/alias": { symlink: "source" },
  });
  fs.remove("/workspace/config");
  fs.writeText("/workspace/config", "final");
  fs.symlink("source/child", "/workspace/link");
  fs.writeText("/workspace/alias/child", "changed", {
    harnessId: "claude-code",
  });
  fs.copyDir("/workspace/source", "/workspace/canceled");
  fs.removeDir("/workspace/canceled");

  expect(await fs.realpath("/workspace/link")).toBe("/workspace/source/child");
  expect(await fs.readText("/workspace/link")).toBe("changed");
  expect(await fs.exists("/workspace/canceled")).toBe(false);
  expect(await fs.changes()).toEqual([
    {
      path: "/workspace/config",
      kind: "modify",
      beforeHash: contentHash("old"),
      before: "old",
      after: "final",
    },
    {
      path: "/workspace/link",
      kind: "symlink",
      beforeHash: contentHash("config"),
      linkTarget: "source/child",
    },
    {
      path: "/workspace/source/child",
      kind: "modify",
      beforeHash: contentHash("copy"),
      before: "copy",
      after: "changed",
      harnessId: "claude-code",
    },
  ]);
});

test("a directory replacement hides old children and keeps later writes", async () => {
  const fs = createMemoryPlanningFs({
    "/source/added": "base",
    "/source/removed": "omit",
    "/dest/before": "old",
  });
  fs.removeDir("/dest");
  fs.copyDir("/source", "/dest");
  fs.writeText("/dest/added", "updated");
  fs.remove("/dest/removed");
  expect(await fs.readText("/dest/added")).toBe("updated");
  expect(await fs.readdir("/dest")).toEqual(["added"]);
  expect(await fs.changes()).toEqual([
    {
      path: "/dest",
      kind: "copy-dir",
      beforeHash: expect.any(String),
      sourceDir: "/source",
    },
    {
      path: "/dest/added",
      kind: "create",
      beforeHash: null,
      before: null,
      after: "updated",
    },
    { path: "/dest/removed", kind: "delete", beforeHash: null },
  ]);
});
