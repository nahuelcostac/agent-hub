import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { contentHash } from "@agent-hub/config-io";

// The testkit package is compiled independently of core in the root build.
export interface SandboxFixture {
  name: string;
  files: Record<string, string | { symlink: string }>;
  env?: Partial<Record<"CLAUDE_CONFIG_DIR" | "CODEX_HOME", string>>;
}

interface Sandbox {
  home: string;
  envVars: Record<string, string>;
  cleanup(): Promise<void>;
}

const testkitPackage = "@agent-hub/testkit";
export async function createContractSandbox(
  fixture: SandboxFixture,
): Promise<Sandbox> {
  const { createSandbox } = (await import(testkitPackage)) as {
    createSandbox(fixture: SandboxFixture): Promise<Sandbox>;
  };
  return createSandbox(fixture);
}

export async function snapshotDisk(home: string): Promise<unknown[]> {
  const snapshot: unknown[] = [];

  async function visit(relativePath: string): Promise<void> {
    const path = join(home, relativePath);
    const stat = await lstat(path);
    const metadata = { relativePath, mode: stat.mode, mtime: stat.mtimeMs };
    if (stat.isDirectory()) {
      snapshot.push(metadata);
      for (const name of (await readdir(path)).sort()) {
        await visit(join(relativePath, name));
      }
    } else if (stat.isSymbolicLink()) {
      snapshot.push({ ...metadata, target: await readlink(path) });
    } else {
      snapshot.push({ ...metadata, hash: contentHash(await readFile(path)) });
    }
  }

  await visit("");
  return snapshot;
}
