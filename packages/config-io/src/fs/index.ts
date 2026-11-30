import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, rename, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

export function contentHash(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

async function existingMode(path: string): Promise<number | undefined> {
  try {
    return (await stat(path)).mode & 0o7777;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function syncDirectory(directory: string): Promise<void> {
  let dirHandle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    dirHandle = await open(directory, "r");
    await dirHandle.sync();
  } catch {
    // Opening or fsyncing a directory is not permitted on some platforms/filesystems (e.g. Windows).
  } finally {
    await dirHandle?.close().catch(() => {});
  }
}

/** Replace a file atomically. Use mode for new files only. */
export async function atomicWrite(
  path: string,
  content: string | Buffer,
  { mode = 0o600 }: { mode?: number } = {},
): Promise<void> {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const targetMode = (await existingMode(path)) ?? mode;
  const temporaryPath = join(directory, `.agent-hub-${randomUUID()}.tmp`);
  const file = await open(temporaryPath, "wx", 0o600);

  try {
    try {
      await file.writeFile(content);
      await file.chmod(targetMode);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporaryPath, path);
  } catch (error) {
    await unlink(temporaryPath).catch(() => {});
    throw error;
  }

  await syncDirectory(directory);
}
