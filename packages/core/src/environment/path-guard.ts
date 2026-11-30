import { lstatSync, realpathSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { AgentHubError } from "@agent-hub/contracts";

export interface PathGuard {
  assertWritable(path: string): void;
  isWritable(path: string): boolean;
}

function isWithin(root: string, path: string): boolean {
  const fromRoot = relative(root, path);
  return (
    fromRoot !== ".." &&
    !fromRoot.startsWith(`..${sep}`) &&
    !isAbsolute(fromRoot)
  );
}

/** Resolve the existing prefix and keep a missing suffix. Fail on dangling links. */
function resolveExistingPrefix(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;

    const parent = dirname(path);
    if (parent === path) throw error;
    const candidate = join(resolveExistingPrefix(parent), basename(path));
    if (lstatSync(candidate, { throwIfNoEntry: false })) {
      return realpathSync.native(candidate);
    }
    return candidate;
  }
}

function resolveEntry(path: string): string {
  const parent = dirname(path);
  if (parent === path) return resolveExistingPrefix(path);
  const candidate = join(resolveExistingPrefix(parent), basename(path));
  const stat = lstatSync(candidate, { throwIfNoEntry: false });
  // A write changes the entry itself, including when that entry is a symlink.
  return stat && !stat.isSymbolicLink()
    ? realpathSync.native(candidate)
    : candidate;
}

export function createPathGuard({
  writableRoots,
  neverTouch,
  sandboxRoot,
}: {
  writableRoots: readonly string[];
  neverTouch: readonly string[];
  sandboxRoot?: string;
}): PathGuard {
  const roots = writableRoots.map((path) => {
    const logical = resolve(path);
    return { logical, physical: resolveExistingPrefix(logical) };
  });
  const protectedPaths = neverTouch.map((path) => {
    const logical = resolve(path);
    return { logical, physical: resolveEntry(logical) };
  });
  const sandbox =
    sandboxRoot === undefined
      ? undefined
      : resolveExistingPrefix(resolve(sandboxRoot));

  function isWritable(path: string): boolean {
    if (
      !isAbsolute(path) ||
      path.includes("\0") ||
      path.split(sep).includes("..")
    )
      return false;

    const logical = resolve(path);
    try {
      const physical = resolveEntry(logical);
      return (
        roots.some(
          (root) =>
            (isWithin(root.logical, logical) ||
              isWithin(root.physical, logical)) &&
            isWithin(root.physical, physical),
        ) &&
        (sandbox === undefined || isWithin(sandbox, physical)) &&
        !protectedPaths.some(
          (entry) =>
            isWithin(entry.logical, logical) ||
            isWithin(entry.physical, physical) ||
            isWithin(resolveEntry(entry.logical), physical),
        )
      );
    } catch {
      return false;
    }
  }

  return {
    isWritable,
    assertWritable(path) {
      if (!isWritable(path)) {
        throw new AgentHubError(
          "PATH_FORBIDDEN",
          `Path is not writable: ${path}`,
        );
      }
    },
  };
}
