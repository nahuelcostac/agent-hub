import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { createSandbox } from "@agent-hub/testkit";
import { expect, onTestFinished, test } from "vitest";
import { createPathGuard } from "./path-guard.js";

async function sandboxHome() {
  const sandbox = await createSandbox();
  onTestFinished(sandbox.cleanup);
  return sandbox.home;
}

test("allows only strict ancestors of a writable root below HOME", async () => {
  const home = await sandboxHome();
  const parent = join(home, "custom", "codex");
  const config = join(parent, "config.toml");
  const guard = createPathGuard({ writableRoots: [config], neverTouch: [] });

  expect(guard.canCreateAncestor(parent, home)).toBe(true);
  expect(guard.canCreateAncestor(join(home, "custom"), home)).toBe(true);
  expect(guard.isWritable(parent)).toBe(false);
  for (const path of [config, home, join(home, "cust"), join(home, "other")])
    expect(guard.canCreateAncestor(path, home)).toBe(false);
});

test("rejects neverTouch entries, their descendants and aliases", async () => {
  const home = await sandboxHome();
  const protectedDir = join(home, "private");
  const alias = join(home, "alias");
  await mkdir(protectedDir);
  await symlink(protectedDir, alias);
  const guard = createPathGuard({
    writableRoots: [join(alias, "nested", "config.toml")],
    neverTouch: [protectedDir],
  });

  for (const path of [protectedDir, alias, join(alias, "nested")])
    expect(guard.canCreateAncestor(path, home)).toBe(false);
});

test("rejects paths outside HOME, including through a symlink", async () => {
  const home = await sandboxHome();
  const outside = await sandboxHome();
  const link = join(home, "link");
  await symlink(outside, link);
  const guard = createPathGuard({
    writableRoots: [join(link, "nested", "config.toml")],
    neverTouch: [],
  });

  expect(guard.canCreateAncestor(join(link, "nested"), home)).toBe(false);
  expect(guard.canCreateAncestor(join(outside, "nested"), home)).toBe(false);
});

test("rejects an ancestor inside HOME but outside the sandbox", async () => {
  const home = await sandboxHome();
  const parent = join(home, "custom");
  const guard = createPathGuard({
    writableRoots: [join(parent, "config.toml")],
    neverTouch: [],
    sandboxRoot: join(home, "sandbox"),
  });

  expect(guard.canCreateAncestor(parent, home)).toBe(false);
});
