import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { atomicWrite, contentHash } from "../src/index.js";

vi.mock(import("node:fs/promises"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, rename: vi.fn(actual.rename) };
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
