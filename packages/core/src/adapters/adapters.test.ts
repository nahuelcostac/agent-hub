import { join } from "node:path";
import { expect, test } from "vitest";
import { createEnvironment } from "../environment/index.js";
import { createMemoryPlanningFs } from "../planning/index.js";
import { createFakeHarnessAdapter } from "../testing/fake-harness.js";
import { createContractSandbox } from "../testing/sandbox.js";
import { createAdapterContext, createAdapterRegistry } from "./index.js";

test("registers and lists adapters by harness ID", () => {
  const registry = createAdapterRegistry();
  const first = createFakeHarnessAdapter();
  const second = { ...createFakeHarnessAdapter(), id: "second-harness" };
  expect(registry.list()).toEqual([]);
  expect(() => registry.get(first.id)).toThrow(
    expect.objectContaining({ code: "NOT_FOUND" }),
  );

  registry.register(first);
  registry.register(second);
  expect(registry.get(first.id)).toBe(first);
  expect(registry.get(second.id)).toBe(second);
  expect(registry.list()).toEqual([first, second]);
});

test("guards a shared planning filesystem with the adapter and sandbox paths", async () => {
  const box = await createContractSandbox({
    name: "adapter-context",
    files: { "home/seed.txt": "" },
  });
  try {
    const home = join(box.home, "home");
    const outside = join(box.home, "outside.txt");
    const env = createEnvironment({ home, env: {} });
    const adapter = createFakeHarnessAdapter();
    const paths = adapter.resolvePaths(env);
    adapter.resolvePaths = () => ({
      ...paths,
      writableRoots: [...paths.writableRoots, box.home],
      neverTouch: [...paths.neverTouch, join(home, "seed.txt")],
    });
    const fs = createMemoryPlanningFs({});
    const ctx = createAdapterContext(env, adapter, fs);
    const blocked = expect.objectContaining({ code: "PATH_FORBIDDEN" });
    ctx.fs.writeText(paths.files.settings, "{}");
    expect(await fs.readText(paths.files.settings)).toBe("{}");
    expect(() => ctx.fs.writeText(outside, "outside sandbox")).toThrow(blocked);
    expect(() => ctx.fs.remove(paths.neverTouch[0])).toThrow(blocked);
    expect(() => ctx.fs.removeDir(paths.configRoot)).toThrow(blocked);
    expect(() => ctx.fs.copyDir(home, paths.configRoot)).toThrow(blocked);

    const scoped = createAdapterContext(env, createFakeHarnessAdapter(), fs);
    expect(() => scoped.fs.symlink(home, join(home, "link"))).toThrow(blocked);
    expect(await fs.changes()).toHaveLength(1);
  } finally {
    await box.cleanup();
  }
});
