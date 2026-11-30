import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { atomicWrite, contentHash } from "../src/index.js";

vi.mock(import("node:fs/promises"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    open: vi.fn(actual.open),
    rename: vi.fn(actual.rename),
    unlink: vi.fn(actual.unlink),
  };
});

let directory: string;

beforeEach(async () => {
  directory = await fs.mkdtemp(join(tmpdir(), "agent-hub-config-io-"));
});

afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true });
});

test("creates missing directories and preserves the existing 0600 mode on replacement", async () => {
  const path = join(directory, "nested", "private.json");
  await atomicWrite(path, "before");
  expect((await fs.stat(path)).mode & 0o777).toBe(0o600);
  await atomicWrite(path, Buffer.from("after"), { mode: 0o644 });
  expect(await fs.readFile(path, "utf8")).toBe("after");
  expect((await fs.stat(path)).mode & 0o777).toBe(0o600);
  expect(await fs.readdir(dirname(path))).toEqual(["private.json"]);
});

test("uses the requested mode for a new file", async () => {
  const path = join(directory, "config.json");
  await atomicWrite(path, "{}", { mode: 0o640 });
  expect((await fs.stat(path)).mode & 0o777).toBe(0o640);
});

test("a failure before rename leaves the old file intact and removes the temporary file", async () => {
  const path = join(directory, "config.json");
  await fs.writeFile(path, "before", { mode: 0o600 });
  const failure = new Error("Simulated failure before rename");
  vi.mocked(fs.rename).mockImplementationOnce(
    async (temporaryPath, destination) => {
      expect(dirname(String(temporaryPath))).toBe(directory);
      expect(destination).toBe(path);
      expect(await fs.readFile(temporaryPath, "utf8")).toBe("after");
      expect(await fs.readFile(path, "utf8")).toBe("before");
      throw failure;
    },
  );

  await expect(atomicWrite(path, "after")).rejects.toBe(failure);
  expect(await fs.readFile(path, "utf8")).toBe("before");
  expect((await fs.stat(path)).mode & 0o777).toBe(0o600);
  expect(await fs.readdir(directory)).toEqual(["config.json"]);
});

test("hashes strings and buffers as SHA-256 hex", () => {
  const expected =
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  expect(contentHash("abc")).toBe(expected);
  expect(contentHash(Buffer.from("abc"))).toBe(expected);
});

test("rethrows the original error when unlink fails during cleanup", async () => {
  const path = join(directory, "config.json");
  const originalError = new Error("Simulated rename failure");
  vi.mocked(fs.rename).mockRejectedValueOnce(originalError);
  vi.mocked(fs.unlink).mockRejectedValueOnce(
    new Error("EACCES: unlink failed"),
  );

  await expect(atomicWrite(path, "after")).rejects.toBe(originalError);
  expect(fs.unlink).toHaveBeenCalledTimes(1);
});

test("syncs the parent directory after rename and ignores directory-open failures", async () => {
  const path = join(directory, "config.json");
  const actualFs =
    await vi.importActual<typeof import("node:fs/promises")>(
      "node:fs/promises",
    );
  const dirSync = vi.fn().mockResolvedValue(undefined);
  const dirClose = vi.fn().mockResolvedValue(undefined);

  vi.mocked(fs.open).mockImplementation(async (target, flags, mode) => {
    if (String(target) === directory && flags === "r") {
      return {
        sync: dirSync,
        close: dirClose,
      } as unknown as fs.FileHandle;
    }
    return actualFs.open(target, flags, mode);
  });

  await atomicWrite(path, "synced");
  expect(fs.open).toHaveBeenCalledWith(directory, "r");
  expect(dirSync).toHaveBeenCalledTimes(1);
  expect(dirClose).toHaveBeenCalledTimes(1);
  expect(dirSync.mock.invocationCallOrder[0]).toBeGreaterThan(
    vi.mocked(fs.rename).mock.invocationCallOrder.at(-1) ?? 0,
  );

  // Opening a directory fails on platforms like Windows; atomicWrite still succeeds.
  vi.mocked(fs.open).mockImplementation(async (target, flags, mode) => {
    if (String(target) === directory && flags === "r") {
      throw Object.assign(new Error("EPERM: operation not permitted"), {
        code: "EPERM",
      });
    }
    return actualFs.open(target, flags, mode);
  });

  await expect(atomicWrite(path, "windows-ok")).resolves.toBeUndefined();
  expect(await fs.readFile(path, "utf8")).toBe("windows-ok");

  vi.mocked(fs.open).mockImplementation(actualFs.open);
});
