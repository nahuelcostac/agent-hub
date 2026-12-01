import { constants, lstatSync, type Stats } from "node:fs";
import {
  chmod,
  lchmod,
  mkdir,
  open,
  realpath,
  rmdir,
  symlink,
  unlink,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { atomicWrite } from "@agent-hub/config-io";
import {
  AgentHubError,
  type ApplyResult,
  type ChangePlan,
  type FileChange,
} from "@agent-hub/contracts";
import type {
  RollbackBackupService,
  SnapshotEntry,
} from "../backup/backup-service.js";
import {
  createPathGuard,
  type Environment,
  type PathGuard,
} from "../environment/index.js";
import { diskEntry } from "../planning/backing-fs.js";
import {
  comparePath,
  type DiskNode,
  nodes,
  physicalPath,
  scanTree,
  treeHash,
  within,
} from "./disk-state.js";

export interface ApplyEngine {
  apply(plan: ChangePlan, opts?: { reason?: string }): Promise<ApplyResult>;
}

const disk = { atomicWrite, chmod, mkdir, rmdir, symlink, unlink };

type ChangesAtPath = {
  path: string;
  removal?: FileChange;
  write?: FileChange;
  beforeHash: string | null;
};

function isRemoval(kind: FileChange["kind"]) {
  return kind === "delete" || kind === "unlink" || kind === "remove-dir";
}

function groupChanges(changes: FileChange[], check: (path: string) => void) {
  const grouped = new Map<string, ChangesAtPath>();
  for (const change of changes) {
    check(change.path);
    const logical = resolve(change.path);
    const path = join(physicalPath(dirname(logical)), basename(logical));
    check(path);
    const group = grouped.get(path) ?? { path, beforeHash: change.beforeHash };
    const action = isRemoval(change.kind) ? "removal" : "write";
    if (group[action])
      throw new AgentHubError(
        "VALIDATION",
        "Duplicate change for the same path.",
        { details: { path } },
      );
    group[action] = change;
    group.beforeHash = group.removal
      ? group.removal.beforeHash
      : change.beforeHash;
    grouped.set(path, group);
  }
  for (const { path, removal, write } of grouped.values()) {
    if (
      removal &&
      write?.beforeHash != null &&
      write.beforeHash !== removal.beforeHash
    )
      throw new AgentHubError(
        "VALIDATION",
        "Conflicting preconditions for the same path.",
        { details: { path } },
      );
    for (
      let parent = dirname(path);
      parent !== dirname(parent);
      parent = dirname(parent)
    ) {
      const ancestor = grouped.get(parent);
      if (
        ancestor?.write &&
        ancestor.write.kind !== "copy-dir" &&
        ancestor.write.kind !== "mkdir"
      )
        throw new AgentHubError(
          "VALIDATION",
          "A parent change must create a directory.",
          { details: { path } },
        );
      if (ancestor?.removal && !ancestor.write && write)
        throw new AgentHubError(
          "VALIDATION",
          "Cannot write into a directory being removed.",
          { details: { path } },
        );
    }
  }
  return [...grouped.values()].sort((a, b) => {
    if (within(a.path, b.path)) return a.write ? -1 : 1;
    if (within(b.path, a.path)) return b.write ? 1 : -1;
    return comparePath(a.path + sep, b.path + sep);
  });
}

function assertPreconditions(
  groups: ChangesAtPath[],
  check: (path: string) => void,
) {
  const originals = new Map<string, DiskNode | null>();
  const changed: string[] = [];
  for (const { path, beforeHash } of groups) {
    try {
      const node = scanTree(path, check);
      originals.set(path, node);
      if (treeHash(node) === beforeHash) continue;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "PLAN_STALE" && code !== "ENOENT" && code !== "ENOTDIR")
        throw error;
    }
    changed.push(path);
  }
  if (changed.length)
    throw new AgentHubError("PLAN_STALE", "Paths changed since planning.", {
      details: { paths: changed },
    });
  return originals;
}

async function copyBytes(path: string) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    if (!(await file.stat()).isFile())
      throw new AgentHubError(
        "CONFLICT",
        "The copy source is no longer a regular file.",
      );
    return await file.readFile();
  } finally {
    await file.close();
  }
}

async function rollback(
  backupId: string,
  backups: RollbackBackupService,
  touched: Set<string>,
  createdAncestors: Map<string, Stats>,
  check: (path: string) => void,
  checkAncestor: (path: string) => void,
) {
  const originals = touched.size
    ? await backups.readSnapshot(backupId, touched)
    : new Map<string, SnapshotEntry>();
  const topDown = [...touched].sort(comparePath);
  const bottomUp = [...topDown].reverse();
  const parents = new Set(topDown.map(dirname));
  const unchangedLinks = new Set<string>();
  const failures: { path: string; error: unknown }[] = [];
  async function restore(
    path: string,
    operation: () => Promise<void>,
    checkPath = check,
  ) {
    try {
      checkPath(path);
      await operation();
    } catch (error) {
      failures.push({ path, error });
    }
  }
  // Open up copied directories for rollback. Remove replacement leaves
  // before visiting children so an installed symlink is never traversed.
  for (const path of topDown) {
    await restore(path, async () => {
      const current = diskEntry(path);
      if (!current) return;
      const original = originals.get(path);
      if (current.kind === "dir") {
        if ((current.mode & 0o700) !== 0o700)
          await chmod(path, (current.mode & 0o7777) | 0o700);
      } else if (
        current.kind === "symlink" &&
        original?.kind === "symlink" &&
        current.target === original.target &&
        (current.mode & 0o7777) === original.mode &&
        !parents.has(path)
      ) {
        unchangedLinks.add(path);
      } else if (
        current.kind === "symlink" ||
        original?.kind !== "file" ||
        original.mode !== (current.mode & 0o7777)
      ) {
        await unlink(path);
      }
    });
  }
  for (const path of bottomUp) {
    await restore(path, async () => {
      if (
        originals.get(path)?.kind !== "dir" &&
        diskEntry(path)?.kind === "dir"
      )
        await rmdir(path);
    });
  }
  for (const path of topDown) {
    const original = originals.get(path);
    if (!original) continue;
    await restore(path, async () => {
      switch (original.kind) {
        case "dir":
          if (!diskEntry(path)) await mkdir(path, { mode: 0o700 });
          break;
        case "symlink":
          if (unchangedLinks.has(path)) break;
          await symlink(original.target, path);
          if (((diskEntry(path)?.mode ?? 0) & 0o7777) !== original.mode)
            await lchmod(path, original.mode);
          break;
        case "file": {
          const current = diskEntry(path);
          if (
            current?.kind !== "file" ||
            !current.bytes().equals(original.bytes)
          )
            await atomicWrite(path, original.bytes, { mode: original.mode });
          break;
        }
      }
    });
  }
  for (const path of bottomUp) {
    const original = originals.get(path);
    if (original?.kind === "dir")
      await restore(path, () => chmod(path, original.mode));
  }
  // These ancestors are outside the write allowlist. Only remove empty
  // directories created by this apply, after rolling back their contents.
  for (const [path, created] of [...createdAncestors].reverse()) {
    await restore(
      path,
      async () => {
        const current = lstatSync(path, { throwIfNoEntry: false });
        if (
          current?.isDirectory() &&
          current.dev === created.dev &&
          current.ino === created.ino
        )
          await rmdir(path);
      },
      checkAncestor,
    );
  }
  if (failures.length)
    throw new AgentHubError(
      "INTERNAL",
      "Rollback could not restore all paths.",
      {
        details: {
          backupId,
          paths: [...new Set(failures.map(({ path }) => path))],
        },
        cause: new AggregateError(failures.map(({ error }) => error)),
      },
    );
}

export function createApplyEngine({
  env,
  guard,
  backups,
  fsOps,
}: {
  env: Environment;
  guard: PathGuard;
  backups: RollbackBackupService;
  fsOps?: Partial<typeof disk>;
}): ApplyEngine {
  const fs = { ...disk, ...fsOps };
  const agentHubHome = physicalPath(env.agentHubHome);
  const backupRoot = join(agentHubHome, "backups");
  const boundary = createPathGuard({
    writableRoots: [env.sandbox ? env.homeDir : resolve(sep)],
    neverTouch: [backupRoot],
    ...(env.sandbox && { sandboxRoot: env.homeDir }),
  });
  const applied = new Set<string>();
  let lastApply: Promise<unknown> = Promise.resolve();

  function check(path: string) {
    guard.assertWritable(path);
    boundary.assertWritable(path);
  }

  function checkCanonicalParent(path: string) {
    if (physicalPath(dirname(path)) !== dirname(path))
      throw new AgentHubError(
        "PATH_FORBIDDEN",
        "The destination parent has changed.",
      );
  }

  function checkDestination(path: string) {
    check(path);
    checkCanonicalParent(path);
  }

  function checkAncestorDestination(path: string) {
    if (!guard.canCreateAncestor(path, env.homeDir))
      throw new AgentHubError(
        "PATH_FORBIDDEN",
        `Cannot create a parent directory at: ${path}`,
      );
    boundary.assertWritable(path);
    checkCanonicalParent(path);
  }

  function checkDirectoryCreation(path: string): boolean {
    if (guard.isWritable(path)) {
      checkDestination(path);
      return true;
    }
    checkAncestorDestination(path);
    return false;
  }

  async function apply(plan: ChangePlan, reason: string): Promise<ApplyResult> {
    if (applied.has(plan.id))
      throw new AgentHubError("CONFLICT", "Plan has already been applied.");
    if (Date.now() >= Date.parse(plan.expiresAt))
      throw new AgentHubError("PLAN_EXPIRED", "Plan has expired.");
    if (
      plan.blocking ||
      plan.diagnostics.some(({ severity }) => severity === "error")
    )
      throw new AgentHubError(
        "VALIDATION",
        "A blocking plan cannot be applied.",
      );

    const groups = groupChanges(plan.changes, check);
    const originals = assertPreconditions(groups, check);
    const copies = new Map<string, DiskNode>();
    const paths = new Set<string>();
    for (const { path, write, removal } of groups) {
      const original = originals.get(path);
      const isBackupParent = within(path, backupRoot);
      if (isBackupParent && (removal || write?.kind !== "mkdir"))
        throw new AgentHubError(
          "PATH_FORBIDDEN",
          "Change would replace backup storage.",
        );
      if (!isBackupParent) paths.add(path);
      if (
        original &&
        (removal?.kind === "remove-dir" || write?.kind === "copy-dir")
      )
        for (const node of nodes(original)) paths.add(node.path);
      if (!write) continue;

      for (
        let parent = dirname(path);
        !diskEntry(parent);
        parent = dirname(parent)
      ) {
        if (checkDirectoryCreation(parent) && !within(parent, backupRoot))
          paths.add(parent);
      }
      if (
        (write.kind === "create" || write.kind === "modify") &&
        typeof write.after !== "string"
      )
        throw new AgentHubError("VALIDATION", "Missing file contents in plan.");
      if (
        write.kind === "symlink" &&
        (!write.linkTarget || write.linkTarget.includes("\0"))
      )
        throw new AgentHubError(
          "VALIDATION",
          "Invalid symlink target in plan.",
        );
      if (write.kind !== "copy-dir") continue;
      if (!write.sourceDir)
        throw new AgentHubError("VALIDATION", "Missing copy source in plan.");
      const source = await realpath(write.sourceDir).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
          throw new AgentHubError(
            "NOT_FOUND",
            "Copy source directory not found.",
          );
        },
      );
      if (
        [backupRoot, ...groups.map(({ path }) => path)].some(
          (target) => within(source, target) || within(target, source),
        )
      )
        throw new AgentHubError(
          "CONFLICT",
          "Copy source overlaps a changed path or backup storage.",
        );
      const tree = scanTree(source);
      if (tree?.entry.kind !== "dir")
        throw new AgentHubError(
          "VALIDATION",
          "Copy source must be a directory.",
        );
      for (const node of nodes(tree)) {
        const destination = join(path, relative(tree.path, node.path));
        check(destination);
        // An existing link in the old tree is backed up as a leaf.
        if (physicalPath(dirname(destination)) === dirname(destination))
          paths.add(destination);
      }
      copies.set(path, tree);
    }

    const { id: backupId } = await backups.snapshot(
      [...paths].sort(),
      { reason, planId: plan.id },
      { includeDirectories: true },
    );
    // Backup creation may itself create an ancestor of the backup directory.
    assertPreconditions(
      groups.filter(({ path }) => !within(path, backupRoot)),
      check,
    );

    const touched = new Set<string>();
    const createdAncestors = new Map<string, Stats>();
    const copyModes = new Map<string, number>();
    async function mutate(path: string, operation: () => Promise<unknown>) {
      checkDestination(path);
      touched.add(path);
      await operation();
    }

    async function ensureDirectory(path: string): Promise<void> {
      const current = diskEntry(path);
      if (current?.kind === "dir") return;
      if (current)
        throw new AgentHubError(
          "CONFLICT",
          "A parent path is not a directory.",
          { details: { path } },
        );
      await ensureDirectory(dirname(path));
      const writable = checkDirectoryCreation(path);
      await fs.mkdir(path, {
        mode: within(agentHubHome, path) ? 0o700 : 0o755,
      });
      if (writable) {
        touched.add(path);
      } else {
        const created = lstatSync(path, { throwIfNoEntry: false });
        if (created?.isDirectory()) createdAncestors.set(path, created);
      }
    }

    async function removeTree(root: DiskNode): Promise<void> {
      for (const child of root.children) await removeTree(child);
      const { path, entry } = root;
      copyModes.delete(path);
      await mutate(path, () =>
        entry.kind === "dir" ? fs.rmdir(path) : fs.unlink(path),
      );
    }

    async function copyTree(root: DiskNode, dest: string): Promise<void> {
      for (const { path: source, entry } of nodes(root)) {
        const path = join(dest, relative(root.path, source));
        switch (entry.kind) {
          case "dir":
            await ensureDirectory(path);
            copyModes.set(path, entry.mode & 0o7777);
            break;
          case "file": {
            const bytes = await copyBytes(source);
            await mutate(path, () =>
              fs.atomicWrite(path, bytes, { mode: entry.mode & 0o7777 }),
            );
            break;
          }
          case "symlink":
            await mutate(path, () => fs.symlink(entry.target, path));
            break;
        }
      }
    }

    try {
      for (const { path, removal, write } of groups) {
        checkDestination(path);
        if (removal) {
          const current = diskEntry(path);
          const expected =
            removal.kind === "remove-dir"
              ? "dir"
              : removal.kind === "unlink"
                ? "symlink"
                : "file";
          if (current && current.kind !== expected)
            throw new AgentHubError(
              "CONFLICT",
              "The removal does not match the entry type.",
              { details: { path } },
            );
          const tree = scanTree(path, check);
          if (tree) await removeTree(tree);
        }
        if (!write) continue;
        if (write.kind === "mkdir") {
          await ensureDirectory(path);
          continue;
        }
        await ensureDirectory(dirname(path));
        const current = diskEntry(path);
        const tree = copies.get(path);
        if (tree) {
          const previous = scanTree(path, check);
          if (previous) await removeTree(previous);
          await copyTree(tree, path);
          continue;
        }
        if (current?.kind === "dir")
          throw new AgentHubError(
            "CONFLICT",
            "The destination is a directory.",
            { details: { path } },
          );
        if (write.kind === "symlink" || current?.kind === "symlink") {
          if (current) await mutate(path, () => fs.unlink(path));
        }
        if (write.kind === "symlink" && write.linkTarget) {
          const target = write.linkTarget;
          await mutate(path, () => fs.symlink(target, path));
        } else if (typeof write.after === "string") {
          const contents = write.after;
          const previous = originals.get(path)?.entry;
          const mode =
            previous?.kind === "file"
              ? previous.mode & 0o7777
              : within(agentHubHome, dirname(path))
                ? 0o600
                : 0o644;
          await mutate(path, () => fs.atomicWrite(path, contents, { mode }));
        }
      }
      for (const path of [...copyModes.keys()].sort(comparePath).reverse()) {
        const mode = copyModes.get(path);
        if (mode !== undefined) await mutate(path, () => fs.chmod(path, mode));
      }
    } catch (error) {
      if (touched.size || createdAncestors.size) {
        try {
          await rollback(
            backupId,
            backups,
            touched,
            createdAncestors,
            checkDestination,
            checkAncestorDestination,
          );
        } catch (rollbackError) {
          throw new AgentHubError(
            "INTERNAL",
            "Apply failed and rollback was incomplete.",
            {
              details: { backupId },
              cause: new AggregateError([error, rollbackError]),
            },
          );
        }
      }
      throw error;
    }

    applied.add(plan.id);
    return {
      planId: plan.id,
      backupId,
      appliedAt: new Date().toISOString(),
      changed: groups.map(({ path }) => path),
    };
  }

  return {
    apply(plan, { reason = "Apply change plan" } = {}) {
      const input = structuredClone(plan);
      const result = lastApply.then(() => apply(input, reason));
      lastApply = result.catch(() => {});
      return result;
    },
  };
}
