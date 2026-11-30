import { stat } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { dirname } from "node:path";
import { expect, test } from "vitest";

test("uses a temporary HOME inside the test worker", async () => {
  const home = process.env.HOME;
  expect(home).toBeDefined();
  if (!home) {
    throw new Error("HOME is missing from the Vitest worker");
  }

  expect(home).not.toBe(userInfo().homedir);
  expect(dirname(home)).toBe(tmpdir().replace(/\/$/, ""));
  expect((await stat(home)).isDirectory()).toBe(true);
});
