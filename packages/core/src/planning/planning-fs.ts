import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from "node:path";
import { contentHash } from "@agent-hub/config-io";
import {
  AgentHubError,
  type FileChange,
  type HarnessId,
} from "@agent-hub/contracts";
import {
  createPathGuard,
  type Environment,
  type PathGuard,
} from "../environment/index.js";
import {
  diskEntry,
  type Entry,
  fileEntry,
  type LeafEntry,
  type Lookup,
  linkEntry,
  memoryLookup,
} from "./backing-fs.js";

type Meta = { harnessId?: HarnessId };

export interface PlanningFs {
  readText(path: string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  lstat(path: string): Promise<{ kind: Entry["kind"]; mode: number } | null>;
  readlink(path: string): Promise<string | null>;
  realpath(path: string): Promise<string | null>;
  readdir(path: string): Promise<string[]>;

  writeText(path: string, content: string, meta?: Meta): void;
  symlink(target: string, path: string, meta?: Meta): void;
  remove(path: string, meta?: Meta): void;
  copyDir(sourceDir: string, destDir: string): void;
  removeDir(path: string): void;
  changes(): Promise<FileChange[]>;
}

type Mutation =
  | { kind: "entry"; entry: LeafEntry; meta?: Meta }
  | { kind: "absent"; meta?: Meta }
  | { kind: "copy-dir"; sourceDir: string };

type Original = { kind: Entry["kind"]; hash: string; text?: string };

function isChild(parent: string, path: string): boolean {
  const suffix = relative(parent, path);
  return (
    suffix !== "" &&
    suffix !== ".." &&
    !suffix.startsWith(`..${sep}`) &&
    !isAbsolute(suffix)
  );
}

function pathParts(path: string): string[] {
  return path.slice(parse(path).root.length).split(sep).filter(Boolean);
}

function walkPath(
  input: string,
  lookup: Lookup,
  { followLeaf = true, allowMissing = false } = {},
): { path: string; entry: Entry | null } {
  const absolute = resolve(input);
  let path = parse(absolute).root;
  let parts = pathParts(absolute);
  let links = 0;

  while (parts.length > 0) {
    const part = parts.shift();
    if (!part || part === ".") continue;
    if (part === "..") {
      path = dirname(path);
      continue;
    }

    const next = join(path, part);
    const entry = lookup(next);
    if (entry?.kind === "symlink" && (followLeaf || parts.length > 0)) {
      links += 1;
      if (links > 40)
        throw new AgentHubError("VALIDATION", `Too many symlinks: ${input}`);
      if (isAbsolute(entry.target)) path = parse(entry.target).root;
      parts = [...pathParts(entry.target), ...parts];
      continue;
    }
    if (
      (!entry && !allowMissing) ||
      (entry && entry.kind !== "dir" && parts.length > 0)
    ) {
      return { path: absolute, entry: null };
    }
    path = next;
  }

  return { path, entry: lookup(path) };
}

function entryHash(path: string, entry: Entry, lookup: Lookup): string {
  if (entry.kind === "file") return contentHash(entry.bytes());
  if (entry.kind === "symlink") return contentHash(entry.target);
  const children = entry
    .names()
    .sort()
    .map((name) => {
      const childPath = join(path, name);
      const child = lookup(childPath);
      if (!child)
        throw new AgentHubError(
          "PLAN_STALE",
          `Directory changed while planning: ${path}`,
        );
      return [name, child.kind, entryHash(childPath, child, lookup)];
    });
  return contentHash(JSON.stringify(children));
}

function fileText(bytes: Buffer): string | undefined {
  const text = bytes.toString("utf8");
  if (!bytes.includes(0) && Buffer.from(text).equals(bytes)) return text;
}

function createOverlay(
  base: Lookup,
  assertWritable: PathGuard["assertWritable"],
): PlanningFs {
  const mutations = new Map<string, Mutation>();
  const originals = new Map<string, Original | null>();

  function backingPath(path: string, start = path): string | null {
    for (let cursor = start; ; cursor = dirname(cursor)) {
      const mutation = mutations.get(cursor);
      if (mutation?.kind === "copy-dir")
        return join(mutation.sourceDir, relative(cursor, path));
      if (mutation) return null;
      if (dirname(cursor) === cursor) return path;
    }
  }

  function underlying(path: string): Entry | null {
    const mutation = mutations.get(path);
    if (mutation?.kind === "entry") return mutation.entry;
    const diskPath = backingPath(path);
    return diskPath === null ? null : base(diskPath);
  }

  function namesFor(path: string, names: string[]): string[] {
    const children = new Set(names);
    for (const [target, mutation] of mutations) {
      if (!isChild(path, target)) continue;
      const name = relative(path, target).split(sep)[0];
      if (mutation.kind !== "absent") children.add(name);
      else if (dirname(target) === path) children.delete(name);
    }
    return [...children].sort();
  }

  const lookup: Lookup = (path) => {
    const entry = underlying(path);
    if (entry && entry.kind !== "dir") return entry;
    if (entry) return { ...entry, names: () => namesFor(path, entry.names()) };
    const children = namesFor(path, []);
    return children.length
      ? { kind: "dir", mode: 0o40700, names: () => children }
      : null;
  };

  function captureOriginal(
    path: string,
    entry: Entry | null,
    bytes?: Buffer,
  ): void {
    if (originals.has(path)) return;
    if (entry?.kind === "file") {
      const content = bytes ?? entry.bytes();
      originals.set(path, {
        kind: "file",
        hash: contentHash(content),
        text: fileText(content),
      });
    } else {
      originals.set(
        path,
        entry && { kind: entry.kind, hash: entryHash(path, entry, base) },
      );
    }
  }

  function writablePath(input: string): string {
    assertWritable(input);
    const normalized = resolve(input);
    const parent = walkPath(dirname(normalized), lookup, {
      allowMissing: true,
    });
    const path =
      dirname(normalized) === normalized
        ? normalized
        : join(parent.path, basename(normalized));
    if (path !== normalized) assertWritable(path);

    // Do not make a missing directory visible below a removed or non-directory entry.
    for (
      let cursor = dirname(path);
      cursor !== path;
      cursor = dirname(cursor)
    ) {
      const entry = underlying(cursor);
      if (
        mutations.get(cursor)?.kind === "absent" ||
        (entry && entry.kind !== "dir")
      ) {
        throw new AgentHubError(
          "CONFLICT",
          `Parent is not a directory: ${cursor}`,
        );
      }
      if (entry || dirname(cursor) === cursor) break;
    }
    return path;
  }

  function replace(path: string, mutation: Mutation): void {
    if (!originals.has(path)) captureOriginal(path, base(path));
    for (const target of mutations.keys()) {
      if (isChild(path, target)) mutations.delete(target);
    }
    const parentBacking = backingPath(path, dirname(path));
    if (
      mutation.kind === "absent" &&
      !originals.get(path) &&
      parentBacking === path
    ) {
      mutations.delete(path);
    } else {
      mutations.set(path, mutation);
    }
  }

  function assertTreeWritable(
    entry: Entry | null,
    source: string,
    dest: string,
    lookupEntry: Lookup,
  ): void {
    assertWritable(dest);
    if (entry?.kind !== "dir") return;
    for (const name of entry.names()) {
      const child = join(source, name);
      assertTreeWritable(
        lookupEntry(child),
        child,
        join(dest, name),
        lookupEntry,
      );
    }
  }

  function setFile(path: string, entry: LeafEntry | null, meta?: Meta): void {
    const current = lookup(path);
    if (current?.kind === "dir") {
      throw new AgentHubError("CONFLICT", `Path is a directory: ${path}`);
    }
    if (entry?.kind === "file" && current?.kind === "file")
      entry.mode = current.mode;
    replace(
      path,
      entry
        ? { kind: "entry", entry, meta: meta && { ...meta } }
        : { kind: "absent", meta: meta && { ...meta } },
    );
  }

  function makeChange(path: string, mutation: Mutation): FileChange | null {
    const before = originals.get(path);
    const beforeHash = before?.hash ?? null;
    const previousText =
      before?.text === undefined ? {} : { before: before.text, after: null };
    if (mutation.kind === "copy-dir") {
      return {
        path,
        kind: "copy-dir",
        beforeHash,
        sourceDir: mutation.sourceDir,
        ...previousText,
      };
    }

    const baselinePath =
      dirname(path) === path ? path : backingPath(path, dirname(path));
    let baselineKind = before?.kind;
    let baselineHash = before?.hash;
    if (baselinePath !== path) {
      const baseline = baselinePath === null ? null : base(baselinePath);
      baselineKind = baseline?.kind;
      baselineHash =
        baseline && baselinePath
          ? entryHash(baselinePath, baseline, base)
          : undefined;
    }

    const change = { path, beforeHash, ...mutation.meta, ...previousText };
    if (mutation.kind === "absent") {
      if (!baselineKind) return null;
      const kind =
        baselineKind === "symlink"
          ? "unlink"
          : baselineKind === "dir"
            ? "remove-dir"
            : "delete";
      return { ...change, kind };
    }

    const after = mutation.entry;
    if (
      baselineKind === after.kind &&
      baselineHash === entryHash(path, after, lookup)
    )
      return null;
    if (after.kind === "file") {
      return {
        ...change,
        kind: before ? "modify" : "create",
        ...(!before && { before: null }),
        after: after.bytes().toString("utf8"),
      };
    }
    return { ...change, kind: "symlink", linkTarget: after.target };
  }

  return {
    async readText(path) {
      const resolved = walkPath(path, lookup);
      if (resolved.entry?.kind !== "file") return null;
      const bytes = resolved.entry.bytes();
      if (backingPath(resolved.path) === resolved.path)
        captureOriginal(resolved.path, resolved.entry, bytes);
      return bytes.toString("utf8");
    },
    async exists(path) {
      return walkPath(path, lookup, { followLeaf: false }).entry !== null;
    },
    async lstat(path) {
      const { entry } = walkPath(path, lookup, { followLeaf: false });
      return entry && { kind: entry.kind, mode: entry.mode };
    },
    async readlink(path) {
      const { entry } = walkPath(path, lookup, { followLeaf: false });
      return entry?.kind === "symlink" ? entry.target : null;
    },
    async realpath(path) {
      const result = walkPath(path, lookup);
      return result.entry ? result.path : null;
    },
    async readdir(path) {
      const { entry } = walkPath(path, lookup);
      return entry?.kind === "dir" ? entry.names() : [];
    },
    writeText(path, content, meta) {
      setFile(writablePath(path), fileEntry(Buffer.from(content)), meta);
    },
    symlink(target, input, meta) {
      const path = writablePath(input);
      if (!target || target.includes("\0")) {
        throw new AgentHubError("VALIDATION", "Invalid symlink target");
      }
      setFile(path, linkEntry(target), meta);
    },
    remove(path, meta) {
      setFile(writablePath(path), null, meta);
    },
    copyDir(input, dest) {
      const path = writablePath(dest);
      // FileChange stores a source path for ApplyEngine to read from disk.
      const source = walkPath(input, base);
      if (source.entry?.kind !== "dir") {
        throw new AgentHubError(
          "NOT_FOUND",
          `Source directory not found: ${input}`,
        );
      }
      if (
        source.path === path ||
        isChild(path, source.path) ||
        isChild(source.path, path)
      ) {
        throw new AgentHubError(
          "CONFLICT",
          `Copy source and destination overlap: ${path}`,
        );
      }
      assertTreeWritable(lookup(path), path, path, lookup);
      assertTreeWritable(source.entry, source.path, path, base);
      replace(path, { kind: "copy-dir", sourceDir: source.path });
    },
    removeDir(input) {
      const path = writablePath(input);
      const entry = lookup(path);
      if (entry && entry.kind !== "dir") {
        throw new AgentHubError("CONFLICT", `Path is not a directory: ${path}`);
      }
      assertTreeWritable(entry, path, path, lookup);
      replace(path, { kind: "absent" });
    },
    async changes() {
      const changes: FileChange[] = [];
      for (const [path, mutation] of mutations) {
        assertWritable(path);
        if (mutation.kind === "copy-dir") {
          const { sourceDir } = mutation;
          const source = base(sourceDir);
          if (
            source?.kind !== "dir" ||
            [...mutations.keys()].some(
              (target) =>
                target === sourceDir ||
                isChild(sourceDir, target) ||
                isChild(target, sourceDir),
            )
          ) {
            throw new AgentHubError(
              "CONFLICT",
              `Copy source changed in the plan: ${sourceDir}`,
            );
          }
          assertTreeWritable(source, sourceDir, path, base);
        }
        if (mutation.kind !== "entry")
          assertTreeWritable(base(path), path, path, base);
        const change = makeChange(path, mutation);
        if (change) changes.push(change);
      }
      return changes;
    },
  };
}

export function createPlanningFs(
  env: Environment,
  guard: PathGuard,
): PlanningFs {
  const sandbox = env.sandbox
    ? createPathGuard({
        writableRoots: [env.homeDir],
        neverTouch: [],
        sandboxRoot: env.homeDir,
      })
    : undefined;

  return createOverlay(diskEntry, (path) => {
    guard.assertWritable(path);
    sandbox?.assertWritable(path);
  });
}

export function createMemoryPlanningFs(
  initial: Record<string, string | { symlink: string }>,
): PlanningFs {
  return createOverlay(memoryLookup(initial), () => {});
}
