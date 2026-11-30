import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { contentHash } from "@agent-hub/config-io";
import { AgentHubError } from "@agent-hub/contracts";
import { diskEntry, type Entry } from "../planning/backing-fs.js";

export interface DiskNode {
  path: string;
  entry: Entry;
  children: DiskNode[];
}

export function within(root: string, path: string): boolean {
  const suffix = relative(root, path);
  return (
    suffix !== ".." && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
  );
}

export function comparePath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function physicalPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch (error) {
    const parent = dirname(path);
    if (parent === path || (error as NodeJS.ErrnoException).code !== "ENOENT")
      throw error;
    return join(physicalPath(parent), basename(path));
  }
}

export function scanTree(
  path: string,
  check?: (path: string) => void,
): DiskNode | null {
  check?.(path);
  const entry = diskEntry(path);
  if (!entry) return null;
  const children =
    entry.kind === "dir"
      ? entry
          .names()
          .sort()
          .map((name) => {
            const child = scanTree(join(path, name), check);
            if (!child)
              throw new AgentHubError(
                "PLAN_STALE",
                "Directory changed on disk.",
              );
            return child;
          })
      : [];
  return { path, entry, children };
}

export function treeHash(node: DiskNode | null): string | null {
  if (!node) return null;
  const { entry, children } = node;
  if (entry.kind === "file") return contentHash(entry.bytes());
  if (entry.kind === "symlink") return contentHash(entry.target);
  // Match the recursive hash used by PlanningFs.
  return contentHash(
    JSON.stringify(
      children.map((child) => [
        relative(node.path, child.path),
        child.entry.kind,
        treeHash(child),
      ]),
    ),
  );
}

export function* nodes(root: DiskNode): Generator<DiskNode> {
  yield root;
  for (const child of root.children) yield* nodes(child);
}
