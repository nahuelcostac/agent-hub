import { lstat, readlink } from "node:fs/promises";
import { join } from "node:path";
import { skillPresenceSchema } from "@agent-hub/contracts";
import {
  createAdapterContext,
  createApplyEngine,
  createBackupService,
  createEnvironment,
  createPathGuard,
  createPlanStore,
} from "@agent-hub/core";
import {
  createSandbox,
  fixtures,
  type SandboxFixture,
} from "@agent-hub/testkit";
import { describe, expect, onTestFinished, test } from "vitest";
import { createClaudeCodeAdapter } from "../src/index.js";

const settings = ".claude/settings.json";
const skillMd = (name: string) =>
  `---\nname: ${name}\ndescription: A test skill.\n---\n`;

async function setup(fixture = fixtures.populatedHome) {
  const sandbox = await createSandbox(fixture);
  onTestFinished(() => sandbox.cleanup());
  const adapter = createClaudeCodeAdapter();
  const env = createEnvironment({ home: sandbox.home, env: sandbox.envVars });
  return { sandbox, adapter, ctx: createAdapterContext(env, adapter) };
}

test("installs a skill under a relocated configuration root with missing parents", async () => {
  const { sandbox, adapter, ctx } = await setup({
    name: "missing-relocated-parents",
    env: { CLAUDE_CONFIG_DIR: "custom/claude" },
    files: { "source/review/SKILL.md": skillMd("review") },
  });
  const { env, fs, paths } = ctx;
  const targetDir = join(sandbox.home, "source", "review");
  expect(
    await adapter.skills.planInstall(ctx, { name: "review", targetDir }),
  ).toEqual([]);
  await expect(lstat(join(sandbox.home, "custom"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  const guard = createPathGuard({
    writableRoots: paths.writableRoots,
    neverTouch: paths.neverTouch,
    sandboxRoot: env.homeDir,
  });
  const plan = createPlanStore().create({
    changes: await fs.changes(),
    operations: [],
    diagnostics: [],
  });

  await createApplyEngine({
    env,
    guard,
    backups: createBackupService(env),
  }).apply(plan);

  expect(await readlink(join(paths.skillsDir, "review"))).toBe(targetDir);
});

describe("Claude Code skill discovery", () => {
  test("lists a real directory and a link with their effective paths", async () => {
    const { sandbox, adapter, ctx } = await setup();
    const skills = (await adapter.skills.list(ctx)).map((skill) =>
      skillPresenceSchema.parse(skill),
    );
    expect(skills).toEqual([
      expect.objectContaining({
        name: "code-review",
        dir: join(sandbox.home, ".claude/skills/code-review"),
        realDir: join(sandbox.home, ".agents/skills/code-review"),
        isSymlink: true,
        state: "enabled",
        readOnly: false,
        manifest: expect.objectContaining({ name: "code-review" }),
        diagnostics: [],
      }),
      expect.objectContaining({
        name: "commit-helper",
        dir: join(sandbox.home, ".claude/skills/commit-helper"),
        realDir: join(sandbox.home, ".claude/skills/commit-helper"),
        isSymlink: false,
        state: "enabled",
        readOnly: false,
        manifest: expect.objectContaining({ name: "commit-helper" }),
        diagnostics: [],
      }),
    ]);
  });

  test("uses the directory name for overrides and warns when the manifest disagrees", async () => {
    const { adapter, ctx, sandbox } = await setup({
      name: "override-name",
      files: {
        [settings]: '{"skillOverrides":{"manifest-name":"off"}}\n',
        ".claude/skills/folder-name/SKILL.md": skillMd("manifest-name"),
        ".claude/skills/synced/SKILL.md": skillMd("ignored"),
        ".claude/skills/alias": { symlink: ".claude/skills/synced" },
        ".claude/skills/.hidden/SKILL.md": skillMd("ignored"),
        ".claude/skills/readme.txt": "ignored",
      },
    });
    expect(await adapter.skills.list(ctx)).toEqual([
      expect.objectContaining({
        name: "folder-name",
        state: "enabled",
        manifest: expect.objectContaining({ name: "manifest-name" }),
        diagnostics: [
          expect.objectContaining({
            code: "SKILL_DIR_NAME_MISMATCH",
            severity: "warning",
          }),
        ],
      }),
    ]);
    expect(
      await adapter.skills.planSetEnabled(ctx, "folder-name", false),
    ).toEqual([]);
    expect(await adapter.skills.list(ctx)).toEqual([
      expect.objectContaining({ name: "folder-name", state: "disabled" }),
    ]);
    expect(
      JSON.parse((await ctx.fs.readText(join(sandbox.home, settings))) ?? ""),
    ).toEqual({
      skillOverrides: { "manifest-name": "off", "folder-name": "off" },
    });
  });

  test("reports invalid or missing manifests without hiding other skills", async () => {
    const { adapter, ctx } = await setup({
      name: "invalid-manifests",
      files: {
        ".claude/skills/broken/SKILL.md": "---\nname: [\n---\n",
        ".claude/skills/missing": { symlink: "missing-source" },
        ".claude/skills/valid/SKILL.md": skillMd("valid"),
      },
    });
    expect(await adapter.skills.list(ctx)).toEqual([
      expect.objectContaining({
        name: "broken",
        diagnostics: [expect.objectContaining({ code: "SKILL_YAML_INVALID" })],
      }),
      expect.objectContaining({
        name: "missing",
        isSymlink: true,
        diagnostics: [expect.objectContaining({ code: "SKILL_MD_MISSING" })],
      }),
      expect.objectContaining({ name: "valid", diagnostics: [] }),
    ]);
  });

  test("detects and uses the relocated configuration directory", async () => {
    const { sandbox, adapter, ctx } = await setup({
      name: "relocated-claude",
      env: { CLAUDE_CONFIG_DIR: "custom-claude" },
      files: {
        ...fixtures.claudeOnly.files,
        "custom-claude/settings.json": '{"skillOverrides":{"local":"off"}}\n',
        "custom-claude/skills/local/SKILL.md": skillMd("local"),
      },
    });
    const configRoot = join(sandbox.home, "custom-claude");
    const settingsFile = join(configRoot, "settings.json");
    expect(await adapter.detect(ctx.env)).toMatchObject({
      installed: true,
      configRoot,
      files: { settings: settingsFile, mcp: join(configRoot, ".claude.json") },
      diagnostics: [
        expect.objectContaining({ code: "HARNESS_BINARY_NOT_FOUND" }),
      ],
    });
    expect(await adapter.skills.list(ctx)).toEqual([
      expect.objectContaining({ name: "local", state: "disabled" }),
    ]);
    expect(await adapter.skills.planSetEnabled(ctx, "local", true)).toEqual([]);
    expect(await ctx.fs.changes()).toEqual([
      expect.objectContaining({
        path: settingsFile,
        // The last override is removed together with its now-empty object.
        after: "{}\n",
      }),
    ]);
  });

  test("reports a version timeout without including command output", async () => {
    const { adapter, ctx } = await setup(fixtures.emptyHome);
    const binaryPath = join(ctx.env.homeDir, "bin", "claude");
    const info = await adapter.detect({
      ...ctx.env,
      which: async () => binaryPath,
      exec: async () => ({
        code: 124,
        stdout: "",
        stderr: "private process output",
      }),
    });
    expect(info).toMatchObject({
      installed: true,
      binaryPath,
      diagnostics: [
        expect.objectContaining({
          code: "HARNESS_VERSION_UNAVAILABLE",
          message: "Claude Code did not report its version within 3 seconds.",
        }),
      ],
    });
    expect(info.version).toBeUndefined();
  });
});

describe("Claude Code skill planning", () => {
  test("does not replace a real directory or a link to another target", async () => {
    const { sandbox, adapter, ctx } = await setup();
    for (const name of ["commit-helper", "code-review"]) {
      expect(
        await adapter.skills.planInstall(ctx, {
          name,
          targetDir: join(sandbox.home, ".agents/skills/test-writer"),
        }),
      ).toEqual([expect.objectContaining({ code: "CONFLICT" })]);
    }
    expect(await ctx.fs.changes()).toEqual([]);
  });

  test("treats a relative symlink to the same directory as already installed", async () => {
    const { sandbox, adapter, ctx } = await setup({
      ...fixtures.populatedHome,
      files: {
        ...fixtures.populatedHome.files,
        ".claude/skills/code-review": {
          symlink: "../../.agents/skills/code-review",
        },
      },
    });
    expect(
      await adapter.skills.planInstall(ctx, {
        name: "code-review",
        targetDir: join(sandbox.home, ".agents/skills/code-review"),
      }),
    ).toEqual([]);
    expect(await ctx.fs.changes()).toEqual([]);
  });

  test("refuses to uninstall an unmanaged directory and leaves its override intact", async () => {
    const { adapter, ctx } = await setup(fixtures.claudeOnly);
    expect(await adapter.skills.planUninstall(ctx, "commit-helper")).toEqual([
      expect.objectContaining({ code: "SKILL_NOT_MANAGED" }),
    ]);
    expect(await ctx.fs.changes()).toEqual([]);
  });

  test("unlinks a skill and clears its override without removing the target or peer override", async () => {
    const { sandbox, adapter, ctx } = await setup({
      ...fixtures.populatedHome,
      files: {
        ...fixtures.populatedHome.files,
        [settings]:
          '{"skillOverrides":{"code-review":"on","commit-helper":"off"}}\n',
      },
    });
    expect(await adapter.skills.planUninstall(ctx, "code-review")).toEqual([]);
    expect(await adapter.skills.planUninstall(ctx, "code-review")).toEqual([]);
    expect(await ctx.fs.changes()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "unlink",
          path: join(sandbox.home, ".claude/skills/code-review"),
        }),
        expect.objectContaining({
          kind: "modify",
          path: join(sandbox.home, settings),
          after: '{"skillOverrides":{"commit-helper":"off"}}\n',
        }),
      ]),
    );
    expect(await ctx.fs.changes()).toHaveLength(2);
    expect(
      await ctx.fs.exists(
        join(sandbox.home, ".agents/skills/code-review/SKILL.md"),
      ),
    ).toBe(true);
    expect(await sandbox.tree()).toContain(
      ".claude/skills/code-review -> .agents/skills/code-review",
    );
  });

  test("rejects protected paths and invalid install names without planning changes", async () => {
    const { sandbox, adapter, ctx } = await setup();
    const targetDir = join(sandbox.home, ".agents/skills/code-review");
    for (const name of ["synced", "Synced"]) {
      for (const diagnostics of [
        await adapter.skills.planInstall(ctx, { name, targetDir }),
        await adapter.skills.planUninstall(ctx, name),
        await adapter.skills.planSetEnabled(ctx, name, false),
      ]) {
        expect(diagnostics).toEqual([
          expect.objectContaining({ code: "PATH_FORBIDDEN" }),
        ]);
      }
    }
    for (const name of ["../cache", ".hidden", "New Skill"]) {
      expect(
        await adapter.skills.planInstall(ctx, { name, targetDir }),
      ).toEqual([expect.objectContaining({ code: "SKILL_NAME_INVALID" })]);
    }
    expect(await ctx.fs.changes()).toEqual([]);
  });

  test("keeps the existing link if settings cannot be edited", async () => {
    const { adapter, ctx } = await setup({
      ...fixtures.populatedHome,
      files: {
        ...fixtures.populatedHome.files,
        [settings]: '{"skillOverrides":[]}',
      },
    });
    expect(await adapter.skills.planUninstall(ctx, "code-review")).toEqual([
      expect.objectContaining({ code: "JSON_INVALID" }),
    ]);
    expect(await ctx.fs.changes()).toEqual([]);
  });
});

describe("Claude Code settings golden preservation", () => {
  const originalSettings = fixtures.claudeOnly.files[settings];
  if (typeof originalSettings !== "string")
    throw new Error("Missing fixture settings.");

  test.each([
    ["realistic existing override", originalSettings],
    ["no overrides", '{\r\n\t"unknown": [1,2]\r\n}\r\n'],
    [
      "pre-existing empty overrides",
      '{"skillOverrides": {  }, "unknown":true}\n',
    ],
    ["no settings file", null],
  ])("round-trips %s to the original bytes", async (_label, original) => {
    const fixture: SandboxFixture = {
      name: "golden-skills",
      files: {
        ".claude/skills/commit-helper/SKILL.md": skillMd("commit-helper"),
        ...(original !== null && { [settings]: original }),
      },
    };
    const { sandbox, adapter, ctx } = await setup(fixture);
    const path = join(sandbox.home, settings);
    expect(
      await adapter.skills.planSetEnabled(ctx, "commit-helper", false),
    ).toEqual([]);
    const disabled = await ctx.fs.readText(path);
    expect(JSON.parse(disabled ?? "").skillOverrides["commit-helper"]).toBe(
      "off",
    );
    expect(await ctx.fs.changes()).toHaveLength(1);
    expect(
      await adapter.skills.planSetEnabled(ctx, "commit-helper", true),
    ).toEqual([]);
    expect(await ctx.fs.readText(path)).toBe(original);
    expect(await ctx.fs.changes()).toEqual([]);
  });

  test("removes a new overrides object after re-enabling both skills", async () => {
    const original = '{"unknown":true}\n';
    const { sandbox, adapter, ctx } = await setup({
      ...fixtures.populatedHome,
      files: { ...fixtures.populatedHome.files, [settings]: original },
    });
    for (const enabled of [false, true]) {
      for (const name of ["code-review", "commit-helper"]) {
        expect(await adapter.skills.planSetEnabled(ctx, name, enabled)).toEqual(
          [],
        );
      }
    }
    expect(await ctx.fs.readText(join(sandbox.home, settings))).toBe(original);
    expect(await ctx.fs.changes()).toEqual([]);
  });
});
