import { join } from "node:path";
import { createEnvironment } from "@agent-hub/core";
import { createSandbox } from "@agent-hub/testkit";
import { expect, test, vi } from "vitest";
import { createCodexAdapter } from "../src/index.js";

const adapter = createCodexAdapter();
const binary = "/mock/bin/codex";

test("detects the Codex version and reports the shared skills directory", async () => {
  const box = await createSandbox();
  try {
    const which = vi.fn(async () => binary);
    const exec = vi.fn(async () => ({
      code: 0,
      stdout: "codex-cli 0.166.0\n",
      stderr: "",
    }));
    const env = createEnvironment({
      home: box.home,
      env: box.envVars,
      which,
      exec,
    });

    expect(await adapter.detect(env)).toMatchObject({
      installed: true,
      binaryPath: binary,
      version: "0.166.0",
      diagnostics: [
        {
          code: "SHARED_SKILLS_DIRECTORY",
          severity: "warning",
          path: join(box.home, ".agents/skills"),
        },
      ],
    });
    expect(which).toHaveBeenCalledWith("codex");
    expect(exec).toHaveBeenCalledWith(binary, ["--version"], {
      timeoutMs: 3_000,
    });
    expect(adapter.verifiedAgainst).toBe("codex-cli 0.166.0");
  } finally {
    await box.cleanup();
  }
});

test("detects an existing CODEX_HOME without a binary on PATH", async () => {
  const box = await createSandbox({
    name: "codexOnly",
    files: { "custom/config.toml": "" },
    env: { CODEX_HOME: "custom" },
  });
  try {
    const env = createEnvironment({
      home: box.home,
      env: box.envVars,
      which: async () => null,
    });
    const info = await adapter.detect(env);

    expect(info).toMatchObject({
      installed: true,
      configRoot: join(box.home, "custom"),
      files: { config: join(box.home, "custom/config.toml") },
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ code: "HARNESS_BINARY_NOT_FOUND" }),
      ]),
    });
    expect(info.binaryPath).toBeUndefined();
  } finally {
    await box.cleanup();
  }
});

test("reports a version timeout and keeps the harness available", async () => {
  const box = await createSandbox();
  try {
    const env = createEnvironment({
      home: box.home,
      env: box.envVars,
      which: async () => binary,
      exec: async () => ({ code: 124, stdout: "", stderr: "" }),
    });
    const info = await adapter.detect(env);

    expect(info.installed).toBe(true);
    expect(info.version).toBeUndefined();
    expect(info.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "HARNESS_VERSION_UNAVAILABLE",
        message: "Codex did not report its version within 3 seconds.",
      }),
    );
  } finally {
    await box.cleanup();
  }
});
