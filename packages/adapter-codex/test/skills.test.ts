import { lstat, readlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AdapterContext,
  createAdapterContext,
  createApplyEngine,
  createBackupService,
  createEnvironment,
  createPathGuard,
  createPlanStore,
} from "@agent-hub/core";
import {
  createSandbox,
  populatedHome,
  type SandboxFixture,
  withComments,
} from "@agent-hub/testkit";
import { afterEach, expect, test, vi } from "vitest";
import { createCodexAdapter } from "../src/index.js";

const adapter = createCodexAdapter();
const config = ".codex/config.toml";
const name = "code-review";
const installedDir = `.agents/skills/${name}`;
const sourceDir = `sources/${name}`;
const skillMd = "---\nname: code-review\ndescription: Review changes.\n---\n";
const linkedSkill: SandboxFixture = {
  name: "codexOnly",
  files: {
    [config]: "",
    [`${sourceDir}/SKILL.md`]: skillMd,
    [installedDir]: { symlink: sourceDir },
  },
};

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function setup(fixture: SandboxFixture) {
  const box = await createSandbox(fixture);
  cleanups.push(box.cleanup);
  const env = createEnvironment({ home: box.home, env: box.envVars });
  const freshContext = () => createAdapterContext(env, adapter);
  return { box, ctx: freshContext(), freshContext };
}

function pathRule(path: string, enabled: boolean) {
  return `[[skills.config]]\npath = ${JSON.stringify(path)}\nenabled = ${enabled}\n`;
}

async function applyChanges({ env, fs, paths }: AdapterContext) {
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
}

test("installs a skill when .agents does not exist", async () => {
  const { box, ctx, freshContext } = await setup({
    name: "no-agents-dir",
    files: { [`${sourceDir}/SKILL.md`]: skillMd },
  });
  const targetDir = join(box.home, sourceDir);
  expect(await adapter.skills.planInstall(ctx, { name, targetDir })).toEqual(
    [],
  );
  await expect(lstat(join(box.home, ".agents"))).rejects.toMatchObject({
    code: "ENOENT",
  });

  await applyChanges(ctx);

  expect(await readlink(join(box.home, installedDir))).toBe(targetDir);
  expect(await adapter.skills.list(freshContext())).toEqual([
    expect.objectContaining({ name, state: "enabled" }),
  ]);
});

test("disables a skill when .codex does not exist", async () => {
  const { box, ctx, freshContext } = await setup({
    name: "no-codex-dir",
    files: { [`${installedDir}/SKILL.md`]: skillMd },
  });
  expect(await adapter.skills.planSetEnabled(ctx, name, false)).toEqual([]);
  await expect(lstat(join(box.home, ".codex"))).rejects.toMatchObject({
    code: "ENOENT",
  });

  await applyChanges(ctx);

  expect(await box.read(config)).toBe(
    pathRule(join(box.home, installedDir, "SKILL.md"), false),
  );
  expect(await adapter.skills.list(freshContext())).toEqual([
    expect.objectContaining({ name, state: "disabled" }),
  ]);
});

const disableByName =
  '[[skills.config]]\nname = "code-review"\nenabled = false\n';

test.each(["LF", "CRLF", "no final newline"] as const)(
  "restores the withComments TOML byte for byte with %s",
  async (ending) => {
    const { box, ctx, freshContext } = await setup(withComments);
    const original = await box.read(config);
    const before =
      ending === "CRLF"
        ? original.replaceAll("\n", "\r\n")
        : ending === "no final newline"
          ? original.trimEnd()
          : original;
    await writeFile(ctx.paths.files.config, before);

    expect(await adapter.skills.planSetEnabled(ctx, name, false)).toEqual([]);
    const rule = pathRule(join(box.home, installedDir, "SKILL.md"), false);
    const expected =
      ending === "CRLF"
        ? before + rule.replaceAll("\n", "\r\n")
        : ending === "no final newline"
          ? `${before}\n${rule.trimEnd()}`
          : before + rule;
    const changes = await ctx.fs.changes();
    expect(changes).toEqual([
      expect.objectContaining({ kind: "modify", before, after: expected }),
    ]);
    expect(await box.read(config)).toBe(before);

    // Simulate applying the disable and enabling in a separate plan.
    await writeFile(ctx.paths.files.config, expected);
    const enableCtx = freshContext();
    expect(await adapter.skills.planSetEnabled(enableCtx, name, true)).toEqual(
      [],
    );
    expect(await enableCtx.fs.readText(ctx.paths.files.config)).toBe(before);
    expect(await box.read(config)).toBe(expected);
  },
);

test.each([installedDir, sourceDir])(
  "matches the installed skill when a rule uses %s",
  async (selectorDir) => {
    const { box, ctx } = await setup(linkedSkill);
    const selector = join(box.home, selectorDir, "SKILL.md");
    const directoryRule = pathRule(join(box.home, selectorDir), true);
    await writeFile(
      ctx.paths.files.config,
      pathRule(selector, false) + directoryRule,
    );

    expect(await adapter.skills.list(ctx)).toEqual([
      expect.objectContaining({
        name,
        dir: join(box.home, installedDir),
        realDir: join(box.home, sourceDir),
        manifest: expect.objectContaining({
          name,
          description: "Review changes.",
        }),
        isSymlink: true,
        readOnly: false,
        state: "disabled",
        diagnostics: [],
      }),
    ]);
    expect(await adapter.skills.planSetEnabled(ctx, name, true)).toEqual([]);
    expect(await ctx.fs.readText(ctx.paths.files.config)).toBe(directoryRule);
  },
);

test("ignores a rule with both selectors and reports the invalid entry", async () => {
  const { box, ctx } = await setup(linkedSkill);
  const path = JSON.stringify(join(box.home, installedDir, "SKILL.md"));
  const original = `${disableByName}[[skills.config]]\npath = ${path}\nname = "${name}"\nenabled = true\n`;
  await writeFile(ctx.paths.files.config, original);

  const [skill] = await adapter.skills.list(ctx);
  expect(skill.state).toBe("disabled");
  expect(skill.diagnostics).toEqual([
    expect.objectContaining({
      code: "SKILL_CONFIG_INVALID_RULE",
      severity: "warning",
    }),
  ]);
  expect(await ctx.fs.changes()).toEqual([]);
});

test("overrides a native name rule for one document and leaves other matches disabled", async () => {
  const { box, ctx, freshContext } = await setup({
    ...linkedSkill,
    files: {
      ...linkedSkill.files,
      ".codex/skills/legacy-review/SKILL.md": skillMd,
    },
  });
  const file = join(box.home, installedDir, "SKILL.md");
  await writeFile(ctx.paths.files.config, disableByName);
  const states = async (context = ctx) =>
    Object.fromEntries(
      (await adapter.skills.list(context)).map((item) => [
        item.name,
        item.state,
      ]),
    );

  expect(await states()).toEqual({
    [name]: "disabled",
    "legacy-review": "disabled",
  });
  expect(await adapter.skills.planSetEnabled(ctx, name, true)).toEqual([
    expect.objectContaining({
      code: "SKILL_NAME_RULE_OVERRIDDEN",
      severity: "warning",
    }),
  ]);
  const enabledConfig = disableByName + pathRule(file, true);
  expect(await ctx.fs.readText(ctx.paths.files.config)).toBe(enabledConfig);
  expect(await states()).toEqual({
    [name]: "enabled",
    "legacy-review": "disabled",
  });
  expect(await adapter.skills.planSetEnabled(ctx, name, true)).toEqual([]);

  await writeFile(ctx.paths.files.config, enabledConfig);
  const disableCtx = freshContext();
  expect(await adapter.skills.planSetEnabled(disableCtx, name, false)).toEqual(
    [],
  );
  expect(await states(disableCtx)).toEqual({
    [name]: "disabled",
    "legacy-review": "disabled",
  });
  expect(await adapter.skills.planSetEnabled(disableCtx, name, true)).toEqual(
    [],
  );
  expect(await disableCtx.fs.changes()).toEqual([]);
});

test("preserves an earlier path disable superseded by a name enable", async () => {
  const { box, ctx } = await setup(linkedSkill);
  const enableByName = disableByName.replace("false", "true");
  const earlier = pathRule(join(box.home, installedDir, "SKILL.md"), false);
  await writeFile(ctx.paths.files.config, earlier + enableByName);

  expect((await adapter.skills.list(ctx))[0].state).toBe("enabled");
  expect(await adapter.skills.planSetEnabled(ctx, name, false)).toEqual([]);
  expect((await adapter.skills.list(ctx))[0].state).toBe("disabled");
  expect(await adapter.skills.planSetEnabled(ctx, name, true)).toEqual([]);
  expect(await ctx.fs.changes()).toEqual([]);
});

test("uninstalls a link and removes matching path rules without changing its source", async () => {
  const { box, ctx } = await setup(linkedSkill);
  const link = join(box.home, installedDir);
  const source = join(box.home, sourceDir);
  const untouched = `# Keep these rules.\n${disableByName}${pathRule(source, false)}`;
  const original =
    pathRule(join(link, "SKILL.md"), false) +
    untouched +
    pathRule(join(source, "SKILL.md"), true);
  await writeFile(ctx.paths.files.config, original);

  expect(await adapter.skills.planUninstall(ctx, name)).toEqual([]);
  expect(await adapter.skills.list(ctx)).toEqual([]);
  expect(await ctx.fs.changes()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "unlink", path: link }),
      expect.objectContaining({
        kind: "modify",
        before: original,
        after: untouched,
      }),
    ]),
  );
  expect(await ctx.fs.changes()).toHaveLength(2);
  expect(await box.read(`${sourceDir}/SKILL.md`)).toBe(skillMd);
  expect(await box.read(config)).toBe(original);
});

test("blocks installation over a real directory and refuses to uninstall it", async () => {
  const { box, ctx } = await setup(populatedHome);
  const targetDir = join(box.home, sourceDir);

  expect(await adapter.skills.planInstall(ctx, { name, targetDir })).toEqual([
    expect.objectContaining({ code: "CONFLICT", severity: "error" }),
  ]);
  expect(await adapter.skills.planUninstall(ctx, name)).toEqual([
    expect.objectContaining({ code: "SKILL_NOT_MANAGED", severity: "error" }),
  ]);
  expect(await ctx.fs.changes()).toEqual([]);
});

test("accepts reinstalling the same target, rejects conflicts, and validates install names", async () => {
  const { box, ctx } = await setup(linkedSkill);
  const targetDir = join(box.home, sourceDir);

  expect(await adapter.skills.planInstall(ctx, { name, targetDir })).toEqual(
    [],
  );
  expect(
    await adapter.skills.planInstall(ctx, { name, targetDir: box.home }),
  ).toEqual([expect.objectContaining({ code: "CONFLICT" })]);
  for (const invalid of ["../example", ".system", "UPPER"]) {
    expect(
      await adapter.skills.planInstall(ctx, { name: invalid, targetDir }),
    ).toEqual([expect.objectContaining({ code: "SKILL_NAME_INVALID" })]);
  }
  expect(await ctx.fs.changes()).toEqual([]);
});

test("reads legacy skills from CODEX_HOME, skips hidden entries, and writes only the custom config", async () => {
  const customConfig = "custom/config.toml";
  const { box, ctx } = await setup({
    ...linkedSkill,
    env: { CODEX_HOME: "custom" },
    files: {
      ...linkedSkill.files,
      [customConfig]: "# Custom config\n",
      [config]: "# Default config\n",
      "custom/skills/legacy-review/SKILL.md": skillMd.replace(
        name,
        "legacy-review",
      ),
      "custom/skills/.system/bundled/SKILL.md": skillMd,
      "custom/skills/.hidden/SKILL.md": skillMd,
      ".agents/skills/.hidden/SKILL.md": skillMd,
      ".codex/skills/ignored/SKILL.md": skillMd,
    },
  });
  const legacy = join(box.home, "custom/skills/legacy-review");
  expect(await adapter.skills.list(ctx)).toEqual([
    expect.objectContaining({ name, readOnly: false }),
    expect.objectContaining({
      name: "legacy-review",
      dir: legacy,
      readOnly: true,
      diagnostics: [
        expect.objectContaining({ code: "SKILL_LEGACY_DIRECTORY" }),
      ],
    }),
  ]);
  expect(
    await adapter.skills.planSetEnabled(ctx, "legacy-review", false),
  ).toEqual([
    expect.objectContaining({ code: "SKILL_READ_ONLY", path: legacy }),
  ]);
  expect(await adapter.skills.planUninstall(ctx, "legacy-review")).toEqual([
    expect.objectContaining({ code: "SKILL_NOT_MANAGED", path: legacy }),
  ]);
  expect(await adapter.skills.planSetEnabled(ctx, name, false)).toEqual([]);
  expect(await ctx.fs.changes()).toEqual([
    expect.objectContaining({
      kind: "modify",
      path: join(box.home, customConfig),
    }),
  ]);
});

test("does not read a SKILL.md that resolves to a protected file", async () => {
  const { ctx } = await setup({
    name: "codexOnly",
    files: {
      ".codex/auth.json": "fixture",
      [`${installedDir}/SKILL.md`]: { symlink: ".codex/auth.json" },
    },
  });
  const read = vi.spyOn(ctx.fs, "readText");

  expect(await adapter.skills.list(ctx)).toEqual([]);
  expect(read.mock.calls).toEqual([[ctx.paths.files.config]]);
  expect(await ctx.fs.changes()).toEqual([]);
});
