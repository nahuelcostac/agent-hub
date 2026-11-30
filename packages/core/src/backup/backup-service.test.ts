import {
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { contentHash } from "@agent-hub/config-io";
import type { FileChange } from "@agent-hub/contracts";
import { createSandbox, type Sandbox } from "@agent-hub/testkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createBackupService,
  createEnvironment,
  createPathGuard,
  createPlanningFs,
  type Environment,
} from "../index.js";

let sandbox: Sandbox;
let env: Environment;
let backupRoot: string;

beforeEach(async () => {
  sandbox = await createSandbox();
  env = createEnvironment({ home: sandbox.home, env: sandbox.envVars });
  backupRoot = join(env.agentHubHome, "backups");
});

afterEach(async () => {
  await sandbox.cleanup();
});

function planningFs() {
  return createPlanningFs(
    env,
    createPathGuard({ writableRoots: [env.homeDir], neverTouch: [backupRoot] }),
  );
}

async function applyTestChanges(changes: FileChange[]) {
  for (const change of changes) {
    const { path } = change;
    switch (change.kind) {
      case "delete":
      case "unlink":
        await rm(path);
        break;
      case "remove-dir":
        await rm(path, { recursive: true });
        break;
      case "symlink":
        if (!change.linkTarget) throw new Error("Missing link target");
        await rm(path, { force: true });
        await symlink(change.linkTarget, path);
        break;
      case "create":
      case "modify":
        if (typeof change.after !== "string") throw new Error("Missing text");
        await mkdir(dirname(path), { recursive: true });
        await rm(path, { force: true });
        await writeFile(path, change.after);
        break;
      default:
        throw new Error("Unexpected test change");
    }
  }
}

describe("BackupService", () => {
  it("records and restores modified, deleted, linked and absent paths", async () => {
    const sources = join(env.homeDir, "configs");
    await mkdir(sources);
    const modified = join(sources, "modified");
    const deleted = join(sources, "deleted");
    const linked = join(sources, "linked");
    const absent = join(sources, "absent");
    const absentLink = join(sources, "absent-link");
    const originalText = "Original settings with ünicode\r\n";
    const deletedText = "Deleted configuration\n";
    await writeFile(modified, originalText, { mode: 0o640 });
    await writeFile(deleted, deletedText, { mode: 0o640 });
    await symlink("./missing-target", linked);

    const paths = [modified, deleted, linked, absent, absentLink];
    const originalTree = await sandbox.tree();
    const backup = createBackupService(env);
    const initialMode = (await lstat(modified)).mode & 0o7777;
    const meta = { reason: "Update settings", planId: "test-plan" };
    const summary = await backup.snapshot([...paths, modified], meta);
    expect(summary).toMatchObject(meta);
    expect(summary.files).toEqual([
      { path: modified, kind: "file", existed: true },
      { path: deleted, kind: "file", existed: true },
      { path: linked, kind: "symlink", existed: true },
      { path: absent, kind: "file", existed: false },
      { path: absentLink, kind: "file", existed: false },
    ]);

    const directory = join(backupRoot, summary.id);
    for (const path of [env.agentHubHome, backupRoot, directory]) {
      expect((await lstat(path)).mode & 0o777).toBe(0o700);
    }
    const members = (await readdir(directory)).sort();
    expect(members).toEqual(["file-0", "file-1", "manifest.json"]);
    for (const name of members) {
      expect((await lstat(join(directory, name))).mode & 0o777).toBe(0o600);
    }
    const manifestText = await readFile(
      join(directory, "manifest.json"),
      "utf8",
    );
    expect(manifestText).not.toContain(
      JSON.stringify(originalText).slice(1, -1),
    );
    expect(manifestText).not.toContain(
      JSON.stringify(deletedText).slice(1, -1),
    );
    expect(JSON.parse(manifestText).files).toEqual([
      {
        ...summary.files[0],
        mode: initialMode,
        sha256: contentHash(originalText),
      },
      {
        ...summary.files[1],
        mode: initialMode,
        sha256: contentHash(deletedText),
      },
      {
        ...summary.files[2],
        mode: (await lstat(linked)).mode & 0o7777,
        sha256: contentHash("./missing-target"),
        target: "./missing-target",
      },
      summary.files[3],
      summary.files[4],
    ]);

    await writeFile(modified, "Altered");
    await rm(deleted);
    await symlink("./other-target", deleted);
    await rm(linked);
    await writeFile(linked, "Replaced link");
    await writeFile(absent, "New file");
    await symlink("./other-target", absentLink);

    const reopened = createBackupService(env);
    expect(await reopened.get(summary.id)).toEqual(summary);
    expect(await reopened.list()).toEqual([summary]);

    const fs = planningFs();
    expect(await reopened.planRestore(summary.id, fs)).toEqual([]);
    expect(await readFile(modified, "utf8")).toBe("Altered");
    expect(await readlink(deleted)).toBe("./other-target");
    expect(await readFile(linked, "utf8")).toBe("Replaced link");
    expect(await readFile(absent, "utf8")).toBe("New file");
    expect(await readlink(absentLink)).toBe("./other-target");

    await applyTestChanges(await fs.changes());
    expect(
      (await sandbox.tree()).filter((path) => path.startsWith("configs/")),
    ).toEqual(originalTree);
    expect(await readFile(modified, "utf8")).toBe(originalText);
    expect(await readFile(deleted, "utf8")).toBe(deletedText);
    expect(await readlink(linked)).toBe("./missing-target");
    expect(await lstat(absent).catch(() => null)).toBeNull();
    expect(await lstat(absentLink).catch(() => null)).toBeNull();
  });

  it("keeps the first snapshot in addition to the newest snapshots", async () => {
    const backup = createBackupService(env);
    expect(await backup.list()).toEqual([]);
    const snapshots = await Promise.all(
      Array.from({ length: 23 }, (_, index) =>
        backup.snapshot([], { reason: String(index) }),
      ),
    );
    const ids = snapshots.map(({ id }) => id);
    expect([...ids].sort()).toEqual(ids);

    await backup.prune();
    expect((await backup.list()).map(({ id }) => id)).toEqual([
      ...ids.slice(-20).reverse(),
      ids[0],
    ]);
    await backup.prune({ keep: 2 });
    expect((await backup.list()).map(({ id }) => id)).toEqual([
      ...ids.slice(-2).reverse(),
      ids[0],
    ]);
    await backup.prune({ keep: 0 });
    await backup.prune({ keep: 0 });
    expect(await backup.list()).toEqual([snapshots[0]]);
    await expect(backup.get(ids[1])).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("stores raw bytes and blocks text restore when decoding would change them", async () => {
    const file = join(env.homeDir, "raw");
    const raw = Buffer.from([0, 255, 127]);
    await writeFile(file, raw);
    const backup = createBackupService(env);
    const { id } = await backup.snapshot([file], { reason: "Raw bytes" });
    expect(await readFile(join(backupRoot, id, "file-0"))).toEqual(raw);

    const fs = planningFs();
    expect(await backup.planRestore(id, fs)).toEqual([
      expect.objectContaining({ severity: "error", path: file }),
    ]);
    expect(await fs.changes()).toEqual([]);
  });

  it("removes a created directory when it and its child were originally absent", async () => {
    const directory = join(env.homeDir, "created-directory");
    const child = join(directory, "child");
    const backup = createBackupService(env);
    const { id } = await backup.snapshot([directory, child], {
      reason: "Create",
    });
    await mkdir(directory);
    await writeFile(child, "New file");

    const fs = planningFs();
    expect(await backup.planRestore(id, fs)).toEqual([]);
    const changes = await fs.changes();
    expect(changes).toEqual([
      expect.objectContaining({ path: directory, kind: "remove-dir" }),
    ]);
    await applyTestChanges(changes);
    expect(await lstat(directory).catch(() => null)).toBeNull();
  });

  it("rejects corrupted contents before staging restore operations", async () => {
    const first = join(env.homeDir, "first");
    const second = join(env.homeDir, "second");
    await writeFile(first, "first");
    await writeFile(second, "second");
    const backup = createBackupService(env);
    const { id } = await backup.snapshot([first, second], { reason: "Update" });
    await writeFile(first, "changed");
    await writeFile(join(backupRoot, id, "file-1"), "damaged");

    const fs = planningFs();
    await expect(backup.planRestore(id, fs)).rejects.toMatchObject({
      code: "INTERNAL",
    });
    expect(await fs.changes()).toEqual([]);
  });

  it("does not publish a partial snapshot or accept paths as backup IDs", async () => {
    const backup = createBackupService(env);
    const file = join(env.homeDir, "config");
    await writeFile(file, "content");
    await expect(
      backup.snapshot([file, env.homeDir], { reason: "Includes directory" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await readdir(backupRoot)).toEqual([]);
    await expect(backup.get("../registry.json")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
