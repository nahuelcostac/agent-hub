import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { AgentHubError } from "@agent-hub/contracts";

type FileEntry = { kind: "file"; mode: number; bytes: () => Buffer };
type SymlinkEntry = { kind: "symlink"; mode: number; target: string };
export type LeafEntry = FileEntry | SymlinkEntry;
export type Entry =
  | LeafEntry
  | { kind: "dir"; mode: number; names: () => string[] };

export type Lookup = (path: string) => Entry | null;

export const fileEntry = (bytes: Buffer, mode = 0o100600): FileEntry => ({
  kind: "file",
  mode,
  bytes: () => bytes,
});

export const linkEntry = (target: string): SymlinkEntry => ({
  kind: "symlink",
  mode: 0o120777,
  target,
});

export function diskEntry(path: string): Entry | null {
  let stats: ReturnType<typeof lstatSync>;
  try {
    stats = lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOTDIR") return null;
    throw error;
  }
  if (!stats) return null;
  const { mode } = stats;
  if (stats.isFile())
    return { kind: "file", mode, bytes: () => readFileSync(path) };
  if (stats.isDirectory())
    return { kind: "dir", mode, names: () => readdirSync(path) };
  if (stats.isSymbolicLink())
    return { kind: "symlink", mode, target: readlinkSync(path) };
  throw new AgentHubError("VALIDATION", `Unsupported file type: ${path}`);
}

export function memoryLookup(
  initial: Record<string, string | { symlink: string }>,
): Lookup {
  const entries = new Map<string, Entry>();
  const directories = new Map<string, Set<string>>();

  for (const [input, value] of Object.entries(initial)) {
    const path = resolve(input);
    entries.set(
      path,
      typeof value === "string"
        ? fileEntry(Buffer.from(value))
        : linkEntry(value.symlink),
    );
    for (let child = path; dirname(child) !== child; child = dirname(child)) {
      const parent = dirname(child);
      let names = directories.get(parent);
      if (!names) {
        names = new Set();
        directories.set(parent, names);
        entries.set(parent, {
          kind: "dir",
          mode: 0o40700,
          names: () => [...(directories.get(parent) ?? [])],
        });
      }
      names.add(basename(child));
    }
  }

  return (path) =>
    entries.get(path) ??
    (dirname(path) === path
      ? { kind: "dir", mode: 0o40700, names: () => [] }
      : null);
}
