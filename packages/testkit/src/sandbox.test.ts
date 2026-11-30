import { lstat, mkdir, realpath, stat } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";
import { createSandbox, populateSandbox } from "./sandbox.js";
import type { SandboxFixture } from "./types.js";

describe("createSandbox", () => {
  test("creates an empty isolated HOME under tmpdir and removes it on cleanup", async () => {
    const sandbox = await createSandbox();
    const realTmpDir = await realpath(tmpdir());

    expect(sandbox.home).not.toBe(userInfo().homedir);
    expect(sandbox.home.startsWith(`${realTmpDir}${sep}`)).toBe(true);
    expect(sandbox.envVars).toEqual({
      HOME: sandbox.home,
      AGENT_HUB_HOME: join(sandbox.home, ".agent-hub"),
    });
    expect(sandbox.envVars.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(sandbox.envVars.CODEX_HOME).toBeUndefined();
    expect(await sandbox.tree()).toEqual([]);

    await sandbox.cleanup();
    await expect(stat(sandbox.home)).rejects.toThrow();
    // Cleanup is idempotent.
    await expect(sandbox.cleanup()).resolves.toBeUndefined();
  });

  test("includes CLAUDE_CONFIG_DIR and CODEX_HOME only when fixture requests them", async () => {
    const fixture: SandboxFixture = {
      name: "customEnv",
      files: {
        "custom/claude/settings.json": "{}\n",
        "custom/codex/config.toml": 'model = "gpt-5.4"\n',
      },
      env: {
        CLAUDE_CONFIG_DIR: "custom/claude",
        CODEX_HOME: "custom/codex",
      },
    };

    const sandbox = await createSandbox(fixture);
    try {
      expect(sandbox.envVars).toEqual({
        HOME: sandbox.home,
        AGENT_HUB_HOME: join(sandbox.home, ".agent-hub"),
        CLAUDE_CONFIG_DIR: join(sandbox.home, "custom/claude"),
        CODEX_HOME: join(sandbox.home, "custom/codex"),
      });
    } finally {
      await sandbox.cleanup();
    }
  });

  test("supports HOME-relative, parent-relative, and absolute in-sandbox symlinks", async () => {
    const fixture: SandboxFixture = {
      name: "symlinkVariants",
      files: {
        ".agents/skills/demo/SKILL.md":
          "---\nname: demo\ndescription: Demo skill\n---\n",
        ".claude/skills/home-rel": { symlink: ".agents/skills/demo" },
        ".claude/skills/parent-rel": { symlink: "../../.agents/skills/demo" },
      },
    };

    const sandbox = await createSandbox(fixture);
    try {
      const targetReal = await realpath(
        join(sandbox.home, ".agents/skills/demo"),
      );

      for (const rel of [
        ".claude/skills/home-rel",
        ".claude/skills/parent-rel",
      ]) {
        const linkPath = join(sandbox.home, rel);
        expect((await lstat(linkPath)).isSymbolicLink()).toBe(true);
        expect(await realpath(linkPath)).toBe(targetReal);
        expect(await sandbox.read(`${rel}/SKILL.md`)).toContain("name: demo");
      }

      // Also verify an absolute symlink target strictly inside the sandbox.
      await populateSandbox(sandbox.home, {
        name: "absSymlink",
        files: {
          ".claude/skills/abs-in-sandbox": {
            symlink: join(sandbox.home, ".agents/skills/demo"),
          },
        },
      });
      expect(
        await realpath(join(sandbox.home, ".claude/skills/abs-in-sandbox")),
      ).toBe(targetReal);

      expect(await sandbox.tree()).toEqual([
        ".agents/skills/demo/SKILL.md",
        ".claude/skills/abs-in-sandbox -> .agents/skills/demo",
        ".claude/skills/home-rel -> .agents/skills/demo",
        ".claude/skills/parent-rel -> .agents/skills/demo",
      ]);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("marks empty subdirectories in tree() without affecting emptyHome", async () => {
    const sandbox = await createSandbox();
    try {
      await mkdir(join(sandbox.home, ".empty-dir"));
      expect(await sandbox.tree()).toEqual([".empty-dir/"]);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("rejects file paths, read paths, and symlink targets that escape the sandbox", async () => {
    await expect(
      createSandbox({
        name: "escapeFile",
        files: { "../escape.txt": "nope" },
      }),
    ).rejects.toThrow(/escapes sandbox root/);

    await expect(
      createSandbox({
        name: "absFile",
        files: { "/tmp/escape.txt": "nope" },
      }),
    ).rejects.toThrow(/must be relative/);

    await expect(
      createSandbox({
        name: "escapeAbsSymlink",
        files: { ".claude/bad": { symlink: "/etc/hosts" } },
      }),
    ).rejects.toThrow(/escapes sandbox root/);

    await expect(
      createSandbox({
        name: "escapeRelSymlink",
        files: { ".claude/bad": { symlink: "../../../etc/hosts" } },
      }),
    ).rejects.toThrow(/escapes sandbox root/);

    const sandbox = await createSandbox();
    try {
      await expect(sandbox.read("../outside.txt")).rejects.toThrow(
        /escapes sandbox root/,
      );
      await expect(sandbox.read("/etc/hosts")).rejects.toThrow(
        /must be relative/,
      );
      // Verify nothing leaked outside sandbox.
      expect(relative(sandbox.home, sandbox.envVars.AGENT_HUB_HOME)).toBe(
        ".agent-hub",
      );
    } finally {
      await sandbox.cleanup();
    }
  });
});
