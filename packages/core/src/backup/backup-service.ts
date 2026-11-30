import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readlink,
  rename,
  rm,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { atomicWrite, contentHash } from "@agent-hub/config-io";
import {
  AgentHubError,
  type BackupSummary,
  backupSummarySchema,
  type Diagnostic,
} from "@agent-hub/contracts";
import { createPathGuard, type Environment } from "../environment/index.js";
import type { PlanningFs } from "../planning/index.js";

type SnapshotMeta = { reason: string; planId?: string };
type BackupEntry =
  | { path: string; existed: false; kind: "file" }
  | { path: string; existed: true; kind: "dir"; mode: number }
  | { path: string; existed: true; kind: "file"; mode: number; sha256: string }
  | {
      path: string;
      existed: true;
      kind: "symlink";
      mode: number;
      sha256: string;
      target: string;
    };
type Manifest = Omit<BackupSummary, "files"> & { files: BackupEntry[] };

export type SnapshotEntry =
  | { kind: "dir"; mode: number }
  | { kind: "file"; mode: number; bytes: Buffer }
  | { kind: "symlink"; mode: number; target: string };

export interface BackupService {
  snapshot(paths: string[], meta: SnapshotMeta): Promise<BackupSummary>;
  list(): Promise<BackupSummary[]>;
  get(id: string): Promise<BackupSummary>;
  planRestore(id: string, fs: PlanningFs): Promise<Diagnostic[]>;
  prune(policy?: { keep?: number }): Promise<void>;
}

export interface RollbackBackupService extends BackupService {
  snapshot(
    paths: string[],
    meta: SnapshotMeta,
    options?: { includeDirectories?: boolean },
  ): Promise<BackupSummary>;
  readSnapshot(
    id: string,
    paths: ReadonlySet<string>,
  ): Promise<Map<string, SnapshotEntry>>;
}

const backupIdPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z_[a-f0-9]{16}$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
let previousTimestamp = 0;

function snapshotIdentity() {
  // Keep snapshots ordered when several start in the same millisecond.
  previousTimestamp = Math.max(Date.now(), previousTimestamp + 1);
  const createdAt = new Date(previousTimestamp).toISOString();
  const id = `${createdAt.replaceAll(":", "-")}_${randomBytes(8).toString("hex")}`;
  return { id, createdAt };
}

async function statEntry(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function readRegularFile(path: string) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile())
      throw new AgentHubError(
        "VALIDATION",
        "Backup input is not a regular file.",
      );
    return { bytes: await file.readFile(), mode: stat.mode & 0o7777 };
  } finally {
    await file.close();
  }
}

function blobPath(directory: string, index: number) {
  return join(directory, `file-${index}`);
}

async function capture(
  path: string,
  destination: string,
  includeDirectories: boolean,
): Promise<BackupEntry> {
  const stat = await statEntry(path);
  if (!stat) return { path, existed: false, kind: "file" };
  if (stat.isSymbolicLink()) {
    const target = await readlink(path);
    return {
      path,
      existed: true,
      kind: "symlink",
      mode: stat.mode & 0o7777,
      sha256: contentHash(target),
      target,
    };
  }
  if (includeDirectories && stat.isDirectory())
    return { path, existed: true, kind: "dir", mode: stat.mode & 0o7777 };
  if (!stat.isFile())
    throw new AgentHubError(
      "VALIDATION",
      "Backup inputs must be files or symlinks.",
    );
  const { bytes, mode } = await readRegularFile(path);
  await atomicWrite(destination, bytes, { mode: 0o600 });
  return {
    path,
    existed: true,
    kind: "file",
    mode,
    sha256: contentHash(bytes),
  };
}

function invalidBackup() {
  return new AgentHubError("INTERNAL", "Backup data is incomplete or invalid.");
}

function parseManifest(text: string, id: string): Manifest {
  try {
    const raw = JSON.parse(text) as {
      files: { mode?: unknown; sha256?: unknown; target?: unknown }[];
    };
    const summary = backupSummarySchema.parse(raw);
    if (summary.id !== id) throw invalidBackup();
    const files = summary.files.map((entry, index): BackupEntry => {
      if (!entry.existed && entry.kind === "file")
        return { path: entry.path, existed: false, kind: "file" };
      const { mode, sha256, target } = raw.files[index];
      const { path, kind } = entry;
      if (
        !entry.existed ||
        typeof mode !== "number" ||
        !Number.isInteger(mode) ||
        mode < 0 ||
        mode > 0o7777
      ) {
        throw invalidBackup();
      }
      if (kind === "dir") return { path, existed: true, kind, mode };
      if (typeof sha256 !== "string" || !sha256Pattern.test(sha256))
        throw invalidBackup();
      if (kind === "file") return { path, existed: true, kind, mode, sha256 };
      if (
        kind !== "symlink" ||
        typeof target !== "string" ||
        !target ||
        target.includes("\0") ||
        contentHash(target) !== sha256
      )
        throw invalidBackup();
      return { path, existed: true, kind, mode, sha256, target };
    });
    if (new Set(files.map(({ path }) => path)).size !== files.length)
      throw invalidBackup();
    return { ...summary, files };
  } catch {
    throw invalidBackup();
  }
}

function checkedSummary(manifest: Manifest): BackupSummary {
  return backupSummarySchema.parse(manifest);
}

export function createBackupService(env: Environment): RollbackBackupService {
  const root = resolve(env.agentHubHome, "backups");
  const sandbox = env.sandbox
    ? createPathGuard({
        writableRoots: [env.homeDir],
        sandboxRoot: env.homeDir,
        neverTouch: [],
      })
    : undefined;

  function assertSnapshotPath(path: string) {
    const fromRoot = relative(root, path);
    if (
      !isAbsolute(path) ||
      resolve(path) !== path ||
      path.includes("\0") ||
      (fromRoot !== ".." &&
        !fromRoot.startsWith(`..${sep}`) &&
        !isAbsolute(fromRoot))
    ) {
      throw new AgentHubError("PATH_FORBIDDEN", "Invalid backup input path.");
    }
    sandbox?.assertWritable(path);
  }

  async function checkRoot() {
    sandbox?.assertWritable(root);
    const stat = await statEntry(root);
    if (stat && (!stat.isDirectory() || (stat.mode & 0o077) !== 0))
      throw new AgentHubError(
        "PATH_FORBIDDEN",
        "Backup storage must be a private directory.",
      );
    return stat !== null;
  }

  async function loadManifest(id: string): Promise<Manifest> {
    if (!backupIdPattern.test(id) || !(await checkRoot()))
      throw new AgentHubError("NOT_FOUND", "Backup not found.");
    const directory = join(root, id);
    const stat = await statEntry(directory);
    if (!stat?.isDirectory())
      throw new AgentHubError("NOT_FOUND", "Backup not found.");
    if ((stat.mode & 0o077) !== 0) throw invalidBackup();
    try {
      const { bytes } = await readRegularFile(join(directory, "manifest.json"));
      return parseManifest(bytes.toString("utf8"), id);
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === "ENOENT" &&
        !(await statEntry(directory))
      ) {
        throw new AgentHubError("NOT_FOUND", "Backup not found.");
      }
      throw invalidBackup();
    }
  }

  async function loadBytes(id: string, index: number, sha256: string) {
    try {
      const { bytes } = await readRegularFile(blobPath(join(root, id), index));
      if (contentHash(bytes) === sha256) return bytes;
    } catch {
      throw invalidBackup();
    }
    throw invalidBackup();
  }

  async function list() {
    if (!(await checkRoot())) return [];
    const entries = await readdir(root, { withFileTypes: true });
    const ids = entries
      .filter(
        (entry) => entry.isDirectory() && backupIdPattern.test(entry.name),
      )
      .map((entry) => entry.name)
      .sort()
      .reverse();
    const summaries: BackupSummary[] = [];
    for (const id of ids) {
      try {
        summaries.push(checkedSummary(await loadManifest(id)));
      } catch (error) {
        // Retention can remove a snapshot after the directory scan.
        if (!(error instanceof AgentHubError && error.code === "NOT_FOUND"))
          throw error;
      }
    }
    return summaries;
  }

  return {
    async snapshot(paths, meta, { includeDirectories = false } = {}) {
      const uniquePaths = [...new Set(paths)];
      for (const path of uniquePaths) assertSnapshotPath(path);
      if (
        typeof meta.reason !== "string" ||
        (meta.planId !== undefined &&
          (typeof meta.planId !== "string" || !meta.planId))
      )
        throw new AgentHubError("VALIDATION", "Invalid backup metadata.");
      const identity = snapshotIdentity();
      try {
        if (!(await checkRoot())) {
          await mkdir(root, { recursive: true, mode: 0o700 });
          await checkRoot();
        }
        const stage = await mkdtemp(join(root, ".pending-"));
        try {
          const files: BackupEntry[] = [];
          for (const [index, path] of uniquePaths.entries()) {
            files.push(
              await capture(path, blobPath(stage, index), includeDirectories),
            );
          }
          const manifest = {
            ...identity,
            reason: meta.reason,
            planId: meta.planId,
            files,
          };
          const summary = checkedSummary(manifest);
          await atomicWrite(
            join(stage, "manifest.json"),
            JSON.stringify(manifest),
            {
              mode: 0o600,
            },
          );
          await rename(stage, join(root, identity.id));
          return summary;
        } catch (error) {
          await rm(stage, { recursive: true, force: true });
          throw error;
        }
      } catch (error) {
        if (error instanceof AgentHubError) throw error;
        throw new AgentHubError("INTERNAL", "Could not create backup.");
      }
    },
    list,
    async get(id) {
      return checkedSummary(await loadManifest(id));
    },
    async planRestore(id, fs) {
      const manifest = await loadManifest(id);
      const operations: (() => void)[] = [];
      const diagnostics: Diagnostic[] = [];

      // Validate all backup data before adding operations to the overlay.
      const entries = [...manifest.files.entries()].sort(
        ([, a], [, b]) => b.path.length - a.path.length,
      );
      for (const [index, entry] of entries) {
        const { path } = entry;
        assertSnapshotPath(path);
        const current = await fs.lstat(path);
        if (!entry.existed) {
          if (current?.kind === "dir")
            operations.push(() => fs.removeDir(path));
          else if (current) operations.push(() => fs.remove(path));
          continue;
        }
        if (entry.kind === "dir") {
          if (current?.kind !== "dir") {
            diagnostics.push({
              code: "VALIDATION",
              severity: "error",
              path,
              message:
                "The planning filesystem cannot recreate this directory.",
            });
          }
          continue;
        }
        if (current?.kind === "dir") {
          diagnostics.push({
            code: "CONFLICT",
            severity: "error",
            path,
            message: "Restore destination is a directory.",
          });
          continue;
        }
        if (entry.kind === "symlink") {
          operations.push(() => fs.symlink(entry.target, path));
          continue;
        }
        const bytes = await loadBytes(id, index, entry.sha256);
        const text = bytes.toString("utf8");
        if (!Buffer.from(text).equals(bytes)) {
          diagnostics.push({
            code: "VALIDATION",
            severity: "error",
            path,
            message:
              "The planning filesystem cannot restore this file as text.",
          });
          continue;
        }
        operations.push(() => fs.writeText(path, text));
      }

      if (diagnostics.length === 0) {
        for (const apply of operations) apply();
      }
      return diagnostics;
    },
    async prune({ keep = 20 } = {}) {
      if (!Number.isSafeInteger(keep) || keep < 0)
        throw new AgentHubError(
          "VALIDATION",
          "Backup retention must be a non-negative integer.",
        );
      const backups = await list();
      for (const { id } of backups.slice(keep, -1)) {
        await rm(join(root, id), { recursive: true, force: true });
      }
    },
    async readSnapshot(id, paths) {
      const manifest = await loadManifest(id);
      const entries = new Map<string, SnapshotEntry>();
      for (const [index, entry] of manifest.files.entries()) {
        const { path } = entry;
        if (!entry.existed || !paths.has(path)) continue;
        // The destination may have a different type now. The apply engine
        // checks its path when restoring it, after restoring its ancestors.
        const { kind, mode } = entry;
        switch (kind) {
          case "dir":
            entries.set(path, { kind, mode });
            break;
          case "symlink":
            entries.set(path, { kind, mode, target: entry.target });
            break;
          case "file":
            entries.set(path, {
              kind,
              mode,
              bytes: await loadBytes(id, index, entry.sha256),
            });
            break;
        }
      }
      return entries;
    },
  };
}
