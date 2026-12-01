import {
  access,
  lstat,
  mkdir,
  readFile,
  readlink,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { editJson, type JsonEdit, readJsonPath } from "@agent-hub/config-io";
import {
  AgentHubError,
  changePlanSchema,
  type Diagnostic,
  type HarnessCapabilities,
  type HarnessId,
  inspectSkillSourceResponseSchema,
  SKILL_NAME_RE,
  type SkillPresence,
} from "@agent-hub/contracts";
import { createSandbox } from "@agent-hub/testkit";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AdapterContext,
  createAdapterRegistry,
  type HarnessAdapter,
} from "../adapters/index.js";
import { createApplyEngine, createPlanStore } from "../apply/index.js";
import { createBackupService } from "../backup/index.js";
import {
  createEnvironment,
  createPathGuard,
  type Environment,
} from "../environment/index.js";
import { createPlanningFs } from "../planning/index.js";
import {
  computeTreeHash,
  createRegistry,
  REGISTRY_VERSION,
  storeDirFor,
} from "../registry/index.js";
import { parseSkillMd } from "../skills/index.js";
import { createSkillSourceResolver } from "../sources/index.js";
import { snapshotDisk } from "../testing/sandbox.js";
import { createCatalogService } from "./catalog.js";
import { createSkillService } from "./skills.js";
import { createSourceStaging } from "./source-staging.js";

function skillMd(
  name: string,
  description: string,
  body = "Instructions.",
): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;
}

async function existsOnDisk(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

interface FakeSkillHarnessOptions {
  id: HarnessId;
  displayName: string;
  configDirName: string;
  capabilities?: Partial<HarnessCapabilities["skills"]>;
}

function createFakeSkillHarness({
  id,
  displayName,
  configDirName,
  capabilities: skillCaps,
}: FakeSkillHarnessOptions): HarnessAdapter {
  const capabilities: HarnessCapabilities = {
    skills: {
      install: skillCaps?.install ?? true,
      toggle: skillCaps?.toggle ?? true,
    },
    mcp: { transports: ["stdio", "http"], disableInPlace: true },
  };
  const docsUrl = `https://example.test/${id}`;

  function issue(code: string, message: string, path?: string): Diagnostic[] {
    return [
      {
        code,
        message,
        severity: "error",
        harnessId: id,
        ...(path ? { path } : {}),
      },
    ];
  }

  async function readDisabled(ctx: AdapterContext): Promise<Set<string>> {
    const text = await ctx.fs.readText(ctx.paths.files.settings);
    const parsed = readJsonPath(text ?? undefined, ["disabled"]);
    if ("code" in parsed) {
      throw new AgentHubError("VALIDATION", parsed.message);
    }
    return new Set(
      Array.isArray(parsed.value)
        ? parsed.value.filter(
            (item): item is string => typeof item === "string",
          )
        : [],
    );
  }

  async function editSettings(
    ctx: AdapterContext,
    edits: JsonEdit[],
  ): Promise<Diagnostic[]> {
    const file = ctx.paths.files.settings;
    const text = await ctx.fs.readText(file);
    const result = editJson(text ?? undefined, edits);
    if (typeof result !== "string") {
      return issue(result.code, result.message, file);
    }
    if (result !== (text ?? "{}")) {
      ctx.fs.writeText(file, result, { harnessId: id });
    }
    return [];
  }

  const adapter: HarnessAdapter = {
    id,
    displayName,
    docsUrl,
    verifiedAgainst: "test fixture",
    capabilities,
    resolvePaths(env) {
      const configRoot = join(env.homeDir, configDirName);
      return {
        configRoot,
        skillsDir: join(configRoot, "skills"),
        extraSkillDirs: [],
        files: {
          settings: join(configRoot, "settings.json"),
          mcp: join(configRoot, "mcp.json"),
        },
        writableRoots: [configRoot],
        neverTouch: [join(configRoot, "credentials.json")],
      };
    },
    async detect(env) {
      const paths = adapter.resolvePaths(env);
      return {
        id,
        displayName,
        installed: true,
        configRoot: paths.configRoot,
        files: paths.files,
        capabilities,
        docsUrl,
        diagnostics: [],
      };
    },
    skills: {
      async list(ctx) {
        const disabled = await readDisabled(ctx);
        const presences: SkillPresence[] = [];
        for (const name of await ctx.fs.readdir(ctx.paths.skillsDir)) {
          const dir = join(ctx.paths.skillsDir, name);
          const entry = await ctx.fs.lstat(dir);
          const skillText = await ctx.fs.readText(join(dir, "SKILL.md"));
          if (skillText === null) continue;
          const parsed = parseSkillMd(skillText);
          presences.push({
            harnessId: id,
            name,
            dir,
            realDir: (await ctx.fs.realpath(dir)) ?? dir,
            isSymlink: entry?.kind === "symlink",
            state: disabled.has(name) ? "disabled" : "enabled",
            readOnly: false,
            ...(parsed.manifest ? { manifest: parsed.manifest } : {}),
            diagnostics: parsed.diagnostics,
          });
        }
        return presences;
      },
      async planInstall(ctx, { name, targetDir }) {
        if (!SKILL_NAME_RE.test(name)) {
          return issue("VALIDATION", "Invalid skill name.");
        }
        const path = join(ctx.paths.skillsDir, name);
        if (await ctx.fs.exists(path)) {
          return (await ctx.fs.readlink(path)) === targetDir
            ? []
            : issue(
                "CONFLICT",
                `A skill named "${name}" already exists in ${displayName}.`,
                path,
              );
        }
        ctx.fs.symlink(targetDir, path, { harnessId: id });
        return [];
      },
      async planUninstall(ctx, name) {
        if (!SKILL_NAME_RE.test(name)) {
          return issue("VALIDATION", "Invalid skill name.");
        }
        const path = join(ctx.paths.skillsDir, name);
        const entry = await ctx.fs.lstat(path);
        if (!entry) return [];
        if (entry.kind !== "symlink") {
          return issue("CONFLICT", "The skill is not a symlink.", path);
        }
        const diagnostics = await adapter.skills.planSetEnabled(
          ctx,
          name,
          true,
        );
        if (diagnostics.length === 0) {
          ctx.fs.remove(path, { harnessId: id });
        }
        return diagnostics;
      },
      async planSetEnabled(ctx, name, enabled) {
        if (!SKILL_NAME_RE.test(name)) {
          return issue("VALIDATION", "Invalid skill name.");
        }
        const path = join(ctx.paths.skillsDir, name);
        if (!(await ctx.fs.exists(path))) {
          return issue("NOT_FOUND", `Skill "${name}" not found.`, path);
        }
        const disabled = await readDisabled(ctx);
        if (enabled) disabled.delete(name);
        else disabled.add(name);
        return editSettings(ctx, [
          {
            path: ["disabled"],
            value: disabled.size > 0 ? [...disabled].sort() : undefined,
          },
        ]);
      },
    },
    mcp: {
      async list() {
        return [];
      },
      async planUpsert() {
        return [];
      },
      async planRemove() {
        return [];
      },
      async planSetEnabled() {
        return [];
      },
    },
  };

  return adapter;
}

interface TestHarnessEnv {
  box: Awaited<ReturnType<typeof createSandbox>>;
  env: Environment;
  adapters: ReturnType<typeof createAdapterRegistry>;
  registry: ReturnType<typeof createRegistry>;
  planStore: ReturnType<typeof createPlanStore>;
  staging: ReturnType<typeof createSourceStaging>;
  applyEngine: ReturnType<typeof createApplyEngine>;
  catalog: ReturnType<typeof createCatalogService>;
  skills: ReturnType<typeof createSkillService>;
  applyPlan: (planId: string) => Promise<void>;
  cleanup: () => Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

async function setupEnv(opts?: {
  files?: Record<string, string | { symlink: string }>;
  harnesses?: HarnessAdapter[];
  now?: () => number;
  stagingTtlMs?: number;
  github?: Parameters<typeof createSkillSourceResolver>[0]["github"];
}): Promise<TestHarnessEnv> {
  const box = await createSandbox({
    name: "skill-service-test",
    files: opts?.files ?? {},
  });
  const env = createEnvironment({ home: box.home, env: box.envVars });
  const stagingTempRoot = join(box.home, ".staging-tmp");
  await mkdir(stagingTempRoot, { recursive: true });

  const adapters = createAdapterRegistry();
  const harnessList = opts?.harnesses ?? [
    createFakeSkillHarness({
      id: "claude-code",
      displayName: "Claude Code",
      configDirName: ".claude",
    }),
    createFakeSkillHarness({
      id: "codex",
      displayName: "Codex",
      configDirName: ".codex",
    }),
  ];
  for (const adapter of harnessList) {
    adapters.register(adapter);
  }

  const paths = harnessList.map((adapter) => adapter.resolvePaths(env));
  const guard = createPathGuard({
    writableRoots: [
      env.agentHubHome,
      ...paths.flatMap((item) => item.writableRoots),
    ],
    neverTouch: paths.flatMap((item) => item.neverTouch),
    sandboxRoot: env.homeDir,
  });

  const backups = createBackupService(env);
  const applyEngine = createApplyEngine({ env, guard, backups });
  const registry = createRegistry(env);
  const planStore = createPlanStore({
    ...(opts?.now ? { now: opts.now } : {}),
  });
  const staging = createSourceStaging({
    ...(opts?.now ? { now: opts.now } : {}),
    ...(opts?.stagingTtlMs ? { ttlMs: opts.stagingTtlMs } : {}),
  });
  const resolver = createSkillSourceResolver({
    env,
    tempDir: () => stagingTempRoot,
    ...(opts?.github ? { github: opts.github } : {}),
  });
  const catalog = createCatalogService({ env, adapters, registry });
  const skills = createSkillService({
    env,
    adapters,
    registry,
    resolver,
    planStore,
    staging,
    ...(opts?.now ? { now: opts.now } : {}),
  });

  const cleanup = async () => {
    await staging.dispose();
    await box.cleanup();
  };
  cleanups.push(cleanup);

  return {
    box,
    env,
    adapters,
    registry,
    planStore,
    staging,
    applyEngine,
    catalog,
    skills,
    async applyPlan(planId: string) {
      const plan = planStore.get(planId);
      await applyEngine.apply(plan);
      planStore.markApplied(planId);
    },
    cleanup,
  };
}

describe("SkillService integration", () => {
  it("installs 2 skills from a local source into 2 harnesses, toggles cleanly, and uninstalls back to pre-install state", async () => {
    // Real clock base: the ApplyEngine checks plan expiry with Date.now().
    const installedAtMs = Date.now();
    const initialSettings = '{\n  "theme": "dark"\n}\n';
    const ctx = await setupEnv({
      files: {
        ".claude/settings.json": initialSettings,
        ".codex/settings.json": initialSettings,
        "local-repo/skills/pdf/SKILL.md": skillMd(
          "pdf",
          "Read and create PDFs",
        ),
        "local-repo/skills/pdf/helper.txt": "pdf helper",
        "local-repo/skills/code-review/SKILL.md": skillMd(
          "code-review",
          "Review pull requests",
        ),
        "local-repo/skills/code-review/nested/rules.md": "Always test.",
      },
      now: () => installedAtMs,
    });

    const repoPath = join(ctx.box.home, "local-repo");
    const inspected = inspectSkillSourceResponseSchema.parse(
      await ctx.skills.inspectSource({ kind: "local", path: repoPath }),
    );
    expect(inspected.resolved).toEqual({
      kind: "local",
      path: resolve(repoPath),
      mode: "copy",
    });
    expect(inspected.skills.map((skill) => skill.name)).toEqual([
      "code-review",
      "pdf",
    ]);

    const beforePlan = await snapshotDisk(ctx.box.home);
    const installPlan = changePlanSchema.parse(
      await ctx.skills.planInstall({
        sourceId: inspected.sourceId,
        skills: ["pdf", "code-review"],
        harnesses: ["claude-code", "codex"],
      }),
    );

    // Planning never mutates the disk.
    expect(await snapshotDisk(ctx.box.home)).toEqual(beforePlan);
    expect(installPlan.blocking).toBe(false);
    expect(installPlan.diagnostics).toEqual([]);
    expect(ctx.planStore.get(installPlan.id)).toEqual(installPlan);
    expect(installPlan.operations).toEqual([
      {
        kind: "skill.install",
        summary: "Install 'pdf' in Claude Code",
        harnessId: "claude-code",
        subject: "pdf",
      },
      {
        kind: "skill.install",
        summary: "Install 'pdf' in Codex",
        harnessId: "codex",
        subject: "pdf",
      },
      {
        kind: "skill.install",
        summary: "Install 'code-review' in Claude Code",
        harnessId: "claude-code",
        subject: "code-review",
      },
      {
        kind: "skill.install",
        summary: "Install 'code-review' in Codex",
        harnessId: "codex",
        subject: "code-review",
      },
    ]);

    await ctx.applyPlan(installPlan.id);

    // Catalog shows both skills managed and enabled in both harnesses.
    const catalogSkills = await ctx.catalog.skills();
    expect(catalogSkills).toEqual([
      {
        name: "code-review",
        description: "Review pull requests",
        managed: true,
        source: { kind: "local", path: resolve(repoPath), mode: "copy" },
        harnesses: {
          "claude-code": {
            state: "enabled",
            dir: join(ctx.box.home, ".claude/skills/code-review"),
            readOnly: false,
          },
          codex: {
            state: "enabled",
            dir: join(ctx.box.home, ".codex/skills/code-review"),
            readOnly: false,
          },
        },
        conflicts: [],
      },
      {
        name: "pdf",
        description: "Read and create PDFs",
        managed: true,
        source: { kind: "local", path: resolve(repoPath), mode: "copy" },
        harnesses: {
          "claude-code": {
            state: "enabled",
            dir: join(ctx.box.home, ".claude/skills/pdf"),
            readOnly: false,
          },
          codex: {
            state: "enabled",
            dir: join(ctx.box.home, ".codex/skills/pdf"),
            readOnly: false,
          },
        },
        conflicts: [],
      },
    ]);

    // Verify symlinks point to canonical store and contentHash matches the stored tree.
    const pdfStore = storeDirFor(ctx.env, "pdf");
    const reviewStore = storeDirFor(ctx.env, "code-review");
    expect(await readlink(join(ctx.box.home, ".claude/skills/pdf"))).toBe(
      pdfStore,
    );
    expect(await readlink(join(ctx.box.home, ".codex/skills/pdf"))).toBe(
      pdfStore,
    );

    const readFs = createPlanningFs(
      ctx.env,
      createPathGuard({ writableRoots: [], neverTouch: [] }),
    );
    const regData = await ctx.registry.read(readFs);
    expect(regData.skills.pdf?.contentHash).toBe(
      await computeTreeHash(pdfStore),
    );
    expect(regData.skills["code-review"]?.contentHash).toBe(
      await computeTreeHash(reviewStore),
    );
    expect(regData.skills.pdf?.installedAt).toBe(
      new Date(installedAtMs).toISOString(),
    );

    // Toggle off and back on in Codex → settings file returns to exact original bytes.
    const disablePlan = changePlanSchema.parse(
      await ctx.skills.planToggle({
        name: "pdf",
        harnessId: "codex",
        enabled: false,
      }),
    );
    expect(disablePlan.blocking).toBe(false);
    expect(disablePlan.operations).toEqual([
      {
        kind: "skill.toggle",
        summary: "Disable 'pdf' in Codex",
        harnessId: "codex",
        subject: "pdf",
      },
    ]);
    await ctx.applyPlan(disablePlan.id);

    const afterDisable = await ctx.catalog.skills();
    expect(
      afterDisable.find((item) => item.name === "pdf")?.harnesses,
    ).toMatchObject({
      "claude-code": { state: "enabled" },
      codex: { state: "disabled" },
    });

    const enablePlan = changePlanSchema.parse(
      await ctx.skills.planToggle({
        name: "pdf",
        harnessId: "codex",
        enabled: true,
      }),
    );
    expect(enablePlan.operations).toEqual([
      {
        kind: "skill.toggle",
        summary: "Enable 'pdf' in Codex",
        harnessId: "codex",
        subject: "pdf",
      },
    ]);
    await ctx.applyPlan(enablePlan.id);

    expect(
      await readFile(join(ctx.box.home, ".codex/settings.json"), "utf8"),
    ).toBe(initialSettings);

    // Disable pdf again in Claude Code before uninstalling to verify uninstall cleans up overrides too.
    const disableBeforeUninstall = await ctx.skills.planToggle({
      name: "pdf",
      harnessId: "claude-code",
      enabled: false,
    });
    await ctx.applyPlan(disableBeforeUninstall.id);

    // Uninstall both skills.
    for (const skillName of ["pdf", "code-review"]) {
      const uninstallPlan = changePlanSchema.parse(
        await ctx.skills.planUninstall({ name: skillName }),
      );
      expect(uninstallPlan.blocking).toBe(false);
      expect(uninstallPlan.operations).toEqual([
        {
          kind: "skill.uninstall",
          summary: `Uninstall '${skillName}' from Claude Code`,
          harnessId: "claude-code",
          subject: skillName,
        },
        {
          kind: "skill.uninstall",
          summary: `Uninstall '${skillName}' from Codex`,
          harnessId: "codex",
          subject: skillName,
        },
        {
          kind: "skill.uninstall",
          summary: `Remove '${skillName}' from Agent Hub`,
          subject: skillName,
        },
      ]);
      await ctx.applyPlan(uninstallPlan.id);
    }

    // Disk matches pre-install state (except backups and empty registry).
    expect(await ctx.catalog.skills()).toEqual([]);
    expect(await existsOnDisk(pdfStore)).toBe(false);
    expect(await existsOnDisk(reviewStore)).toBe(false);
    expect(await existsOnDisk(join(ctx.box.home, ".claude/skills/pdf"))).toBe(
      false,
    );
    expect(await existsOnDisk(join(ctx.box.home, ".codex/skills/pdf"))).toBe(
      false,
    );
    expect(
      await existsOnDisk(join(ctx.box.home, ".claude/skills/code-review")),
    ).toBe(false);
    expect(
      await existsOnDisk(join(ctx.box.home, ".codex/skills/code-review")),
    ).toBe(false);
    expect(
      await readFile(join(ctx.box.home, ".claude/settings.json"), "utf8"),
    ).toBe(initialSettings);
    expect(
      await readFile(join(ctx.box.home, ".codex/settings.json"), "utf8"),
    ).toBe(initialSettings);

    const finalReg = await ctx.registry.read(readFs);
    expect(finalReg).toEqual({
      version: REGISTRY_VERSION,
      skills: {},
      mcpServers: {},
    });
  });

  it("blocks installation when a skill conflicts with an existing external skill", async () => {
    const ctx = await setupEnv({
      files: {
        ".codex/skills/pdf/SKILL.md": skillMd("pdf", "Existing external skill"),
        "local-repo/pdf/SKILL.md": skillMd("pdf", "Incoming skill"),
      },
    });

    const inspected = await ctx.skills.inspectSource({
      kind: "local",
      path: join(ctx.box.home, "local-repo"),
    });

    const beforePlan = await snapshotDisk(ctx.box.home);
    const plan = changePlanSchema.parse(
      await ctx.skills.planInstall({
        sourceId: inspected.sourceId,
        skills: ["pdf"],
        harnesses: ["claude-code", "codex"],
      }),
    );

    expect(plan.blocking).toBe(true);
    expect(plan.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "CONFLICT",
        severity: "error",
        harnessId: "codex",
      }),
    );

    await expect(ctx.applyEngine.apply(plan)).rejects.toMatchObject({
      code: "VALIDATION",
    });
    expect(await snapshotDisk(ctx.box.home)).toEqual(beforePlan);
  });

  it("supports link mode pointing directly to the local directory and leaves it intact on uninstall", async () => {
    const ctx = await setupEnv({
      files: {
        "local-repo/skills/pdf/SKILL.md": skillMd("pdf", "Linked skill"),
        "local-repo/skills/pdf/notes.txt": "live local file",
      },
    });

    const repoPath = join(ctx.box.home, "local-repo");
    const localSkillDir = resolve(repoPath, "skills/pdf");

    // Inspect with default (copy) mode as the HTTP route does, then install with mode: "link".
    const inspected = await ctx.skills.inspectSource({
      kind: "local",
      path: repoPath,
    });

    const plan = changePlanSchema.parse(
      await ctx.skills.planInstall({
        sourceId: inspected.sourceId,
        skills: ["pdf"],
        harnesses: ["claude-code", "codex"],
        mode: "link",
      }),
    );

    expect(plan.blocking).toBe(false);
    expect(plan.changes.some((change) => change.kind === "copy-dir")).toBe(
      false,
    );

    await ctx.applyPlan(plan.id);
    // Even after staging is disposed, linked symlinks stay valid because they target the local directory.
    await ctx.staging.dispose();

    expect(await readlink(join(ctx.box.home, ".claude/skills/pdf"))).toBe(
      localSkillDir,
    );
    expect(await readlink(join(ctx.box.home, ".codex/skills/pdf"))).toBe(
      localSkillDir,
    );
    expect(await existsOnDisk(storeDirFor(ctx.env, "pdf"))).toBe(false);

    const catalogSkills = await ctx.catalog.skills();
    expect(catalogSkills).toMatchObject([
      {
        name: "pdf",
        managed: true,
        source: { kind: "local", path: resolve(repoPath), mode: "link" },
        harnesses: {
          "claude-code": { state: "enabled" },
          codex: { state: "enabled" },
        },
        conflicts: [],
      },
    ]);

    // Uninstall removes symlinks and registry entry without touching the local directory.
    const uninstallPlan = await ctx.skills.planUninstall({ name: "pdf" });
    expect(uninstallPlan.blocking).toBe(false);
    expect(
      uninstallPlan.changes.some((change) => change.kind === "remove-dir"),
    ).toBe(false);
    await ctx.applyPlan(uninstallPlan.id);

    expect(await existsOnDisk(join(ctx.box.home, ".claude/skills/pdf"))).toBe(
      false,
    );
    expect(await existsOnDisk(join(ctx.box.home, ".codex/skills/pdf"))).toBe(
      false,
    );
    expect(await readFile(join(localSkillDir, "notes.txt"), "utf8")).toBe(
      "live local file",
    );
  });

  it("inherits link mode when inspectSource is called with mode: 'link'", async () => {
    const ctx = await setupEnv({
      files: {
        "single-skill/SKILL.md": skillMd("single-skill", "Root skill"),
      },
    });

    const skillRoot = join(ctx.box.home, "single-skill");
    const inspected = await ctx.skills.inspectSource({
      kind: "local",
      path: skillRoot,
      mode: "link",
    });

    const plan = await ctx.skills.planInstall({
      sourceId: inspected.sourceId,
      skills: ["single-skill"],
      harnesses: ["codex"],
    });
    expect(plan.blocking).toBe(false);
    await ctx.applyPlan(plan.id);

    expect(
      await readlink(join(ctx.box.home, ".codex/skills/single-skill")),
    ).toBe(resolve(skillRoot));
  });

  it("allows toggling unmanaged skills but refuses to uninstall or assign them", async () => {
    const initialSettings = '{\n  "keep": true\n}\n';
    const ctx = await setupEnv({
      files: {
        ".claude/settings.json": initialSettings,
        ".claude/skills/external-tool/SKILL.md": skillMd(
          "external-tool",
          "User-installed external skill",
        ),
      },
    });

    // Toggle off
    const disablePlan = await ctx.skills.planToggle({
      name: "external-tool",
      harnessId: "claude-code",
      enabled: false,
    });
    expect(disablePlan.blocking).toBe(false);
    await ctx.applyPlan(disablePlan.id);

    const afterDisable = await ctx.catalog.skills();
    expect(afterDisable).toMatchObject([
      {
        name: "external-tool",
        managed: false,
        harnesses: {
          "claude-code": { state: "disabled" },
          codex: { state: "absent" },
        },
      },
    ]);

    // Toggle back on → original settings file restored
    const enablePlan = await ctx.skills.planToggle({
      name: "external-tool",
      harnessId: "claude-code",
      enabled: true,
    });
    await ctx.applyPlan(enablePlan.id);
    expect(
      await readFile(join(ctx.box.home, ".claude/settings.json"), "utf8"),
    ).toBe(initialSettings);

    // Uninstalling or assigning an unmanaged skill must fail with CONFLICT and leave disk untouched.
    const beforeAttempts = await snapshotDisk(ctx.box.home);
    await expect(
      ctx.skills.planUninstall({ name: "external-tool" }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      diagnostics: [expect.objectContaining({ code: "SKILL_UNMANAGED" })],
    });
    await expect(
      ctx.skills.planAssign({
        name: "external-tool",
        harnessId: "claude-code",
        installed: false,
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      diagnostics: [expect.objectContaining({ code: "SKILL_UNMANAGED" })],
    });
    await expect(
      ctx.skills.planAssign({
        name: "external-tool",
        harnessId: "codex",
        installed: true,
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      diagnostics: [expect.objectContaining({ code: "SKILL_UNMANAGED" })],
    });

    expect(await snapshotDisk(ctx.box.home)).toEqual(beforeAttempts);
    expect(
      await existsOnDisk(
        join(ctx.box.home, ".claude/skills/external-tool/SKILL.md"),
      ),
    ).toBe(true);
  });

  it("assigns and unassigns a managed skill across harnesses without removing the store copy", async () => {
    const ctx = await setupEnv({
      files: {
        "local-repo/pdf/SKILL.md": skillMd("pdf", "PDF helper"),
      },
    });

    const inspected = await ctx.skills.inspectSource({
      kind: "local",
      path: join(ctx.box.home, "local-repo"),
    });
    const installPlan = await ctx.skills.planInstall({
      sourceId: inspected.sourceId,
      skills: ["pdf"],
      harnesses: ["claude-code"],
    });
    await ctx.applyPlan(installPlan.id);

    // Assign to Codex
    const assignPlan = changePlanSchema.parse(
      await ctx.skills.planAssign({
        name: "pdf",
        harnessId: "codex",
        installed: true,
      }),
    );
    expect(assignPlan.blocking).toBe(false);
    expect(assignPlan.operations).toEqual([
      {
        kind: "skill.assign",
        summary: "Install 'pdf' in Codex",
        harnessId: "codex",
        subject: "pdf",
      },
    ]);
    await ctx.applyPlan(assignPlan.id);

    expect((await ctx.catalog.skills())[0]?.harnesses).toMatchObject({
      "claude-code": { state: "enabled" },
      codex: { state: "enabled" },
    });

    // Unassign from Claude Code
    const unassignPlan = changePlanSchema.parse(
      await ctx.skills.planAssign({
        name: "pdf",
        harnessId: "claude-code",
        installed: false,
      }),
    );
    expect(unassignPlan.blocking).toBe(false);
    expect(unassignPlan.operations).toEqual([
      {
        kind: "skill.assign",
        summary: "Remove 'pdf' from Claude Code",
        harnessId: "claude-code",
        subject: "pdf",
      },
    ]);
    await ctx.applyPlan(unassignPlan.id);

    expect((await ctx.catalog.skills())[0]?.harnesses).toMatchObject({
      "claude-code": { state: "absent" },
      codex: { state: "enabled" },
    });
    expect(await existsOnDisk(storeDirFor(ctx.env, "pdf"))).toBe(true);
  });

  it("preserves an unmanaged external copy in another harness when uninstalling a managed skill", async () => {
    const ctx = await setupEnv({
      files: {
        "local-repo/pdf/SKILL.md": skillMd("pdf", "Managed PDF"),
        ".codex/skills/pdf/SKILL.md": skillMd("pdf", "External Codex PDF"),
      },
    });

    // Install into Claude Code only (no conflict with Codex).
    const inspected = await ctx.skills.inspectSource({
      kind: "local",
      path: join(ctx.box.home, "local-repo"),
    });
    const installPlan = await ctx.skills.planInstall({
      sourceId: inspected.sourceId,
      skills: ["pdf"],
      harnesses: ["claude-code"],
    });
    expect(installPlan.blocking).toBe(false);
    await ctx.applyPlan(installPlan.id);

    // Uninstall removes Claude Code symlink + store + registry, leaving Codex's external directory untouched.
    const uninstallPlan = await ctx.skills.planUninstall({ name: "pdf" });
    expect(uninstallPlan.blocking).toBe(false);
    expect(uninstallPlan.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "SKILL_EXTERNAL_PRESERVED",
        severity: "warning",
        harnessId: "codex",
      }),
    );
    await ctx.applyPlan(uninstallPlan.id);

    expect(await existsOnDisk(join(ctx.box.home, ".claude/skills/pdf"))).toBe(
      false,
    );
    expect(await existsOnDisk(storeDirFor(ctx.env, "pdf"))).toBe(false);
    expect(
      (await lstat(join(ctx.box.home, ".codex/skills/pdf"))).isDirectory(),
    ).toBe(true);
    expect(
      await readFile(join(ctx.box.home, ".codex/skills/pdf/SKILL.md"), "utf8"),
    ).toContain("External Codex PDF");
  });

  it("produces blocking plans for invalid skills, missing skills in source, already-managed skills, and unsupported capabilities", async () => {
    const readOnlyHarness = createFakeSkillHarness({
      id: "limited",
      displayName: "Limited Harness",
      configDirName: ".limited",
      capabilities: { install: false, toggle: false },
    });
    const ctx = await setupEnv({
      files: {
        "local-repo/skills/broken/SKILL.md":
          "---\nname: broken\n---\nNo description.\n",
        "local-repo/skills/valid/SKILL.md": skillMd("valid", "Valid skill"),
      },
      harnesses: [
        createFakeSkillHarness({
          id: "claude-code",
          displayName: "Claude Code",
          configDirName: ".claude",
        }),
        readOnlyHarness,
      ],
    });

    const inspected = await ctx.skills.inspectSource({
      kind: "local",
      path: join(ctx.box.home, "local-repo"),
    });

    // Invalid skill in source → blocking plan with parser error diagnostics.
    const invalidPlan = await ctx.skills.planInstall({
      sourceId: inspected.sourceId,
      skills: ["broken"],
      harnesses: ["claude-code"],
    });
    expect(invalidPlan.blocking).toBe(true);
    expect(invalidPlan.diagnostics.some((d) => d.severity === "error")).toBe(
      true,
    );
    expect(invalidPlan.changes).toEqual([]);

    // Skill not found in inspected source → blocking plan.
    const missingPlan = await ctx.skills.planInstall({
      sourceId: inspected.sourceId,
      skills: ["does-not-exist"],
      harnesses: ["claude-code"],
    });
    expect(missingPlan.blocking).toBe(true);
    expect(missingPlan.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "SKILL_NOT_IN_SOURCE",
        severity: "error",
      }),
    );

    // Unsupported harness capability → blocking plan.
    const unsupportedInstall = await ctx.skills.planInstall({
      sourceId: inspected.sourceId,
      skills: ["valid"],
      harnesses: ["limited"],
    });
    expect(unsupportedInstall.blocking).toBe(true);
    expect(unsupportedInstall.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "HARNESS_CAPABILITY_UNSUPPORTED",
        harnessId: "limited",
      }),
    );

    const unsupportedToggle = await ctx.skills.planToggle({
      name: "valid",
      harnessId: "limited",
      enabled: false,
    });
    expect(unsupportedToggle.blocking).toBe(true);
    expect(unsupportedToggle.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "HARNESS_CAPABILITY_UNSUPPORTED",
        harnessId: "limited",
      }),
    );

    // Install valid once, then installing again produces blocking CONFLICT diagnostic.
    const firstInstall = await ctx.skills.planInstall({
      sourceId: inspected.sourceId,
      skills: ["valid"],
      harnesses: ["claude-code"],
    });
    expect(firstInstall.blocking).toBe(false);
    await ctx.applyPlan(firstInstall.id);

    const duplicateInstall = await ctx.skills.planInstall({
      sourceId: inspected.sourceId,
      skills: ["valid"],
      harnesses: ["claude-code"],
    });
    expect(duplicateInstall.blocking).toBe(true);
    expect(duplicateInstall.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "CONFLICT",
        severity: "error",
      }),
    );
  });

  it("handles GitHub sources, rejects link mode for GitHub, and validates expired/unknown inputs", async () => {
    // Real clock base: the ApplyEngine checks plan expiry with Date.now().
    let clock = Date.now();
    let githubStagingDir = "";
    const ctx = await setupEnv({
      now: () => clock,
      stagingTtlMs: 60_000,
      github: async () => {
        await mkdir(join(githubStagingDir, "skills/remote-pdf"), {
          recursive: true,
        });
        await writeFile(
          join(githubStagingDir, "skills/remote-pdf/SKILL.md"),
          skillMd("remote-pdf", "Remote PDF skill"),
        );
        return {
          resolved: {
            kind: "github",
            repo: "acme/skills",
            ref: "main",
            commit: "abc1234",
            url: "https://github.com/acme/skills",
          },
          stagingDir: githubStagingDir,
          skills: [
            {
              name: "remote-pdf",
              relPath: "skills/remote-pdf",
              manifest: {
                name: "remote-pdf",
                description: "Remote PDF skill",
                frontmatter: {
                  name: "remote-pdf",
                  description: "Remote PDF skill",
                },
              },
              files: ["SKILL.md"],
              diagnostics: [],
            },
          ],
        };
      },
    });
    githubStagingDir = join(ctx.box.home, "gh-staging");

    const inspected = await ctx.skills.inspectSource({
      kind: "github",
      input: "acme/skills",
    });

    // Link mode rejected for GitHub sources.
    await expect(
      ctx.skills.planInstall({
        sourceId: inspected.sourceId,
        skills: ["remote-pdf"],
        harnesses: ["claude-code"],
        mode: "link",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // Empty skills list rejected.
    await expect(
      ctx.skills.planInstall({
        sourceId: inspected.sourceId,
        skills: [],
        harnesses: ["claude-code"],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // Unknown harness rejected.
    await expect(
      ctx.skills.planInstall({
        sourceId: inspected.sourceId,
        skills: ["remote-pdf"],
        harnesses: ["nonexistent-harness"],
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Copy install succeeds and records GitHub subpath metadata.
    const plan = await ctx.skills.planInstall({
      sourceId: inspected.sourceId,
      skills: ["remote-pdf"],
      harnesses: ["claude-code"],
    });
    expect(plan.blocking).toBe(false);
    await ctx.applyPlan(plan.id);

    const skills = await ctx.catalog.skills();
    expect(skills).toMatchObject([
      {
        name: "remote-pdf",
        managed: true,
        source: {
          kind: "github",
          repo: "acme/skills",
          ref: "main",
          subpath: "skills/remote-pdf",
          commit: "abc1234",
          url: "https://github.com/acme/skills",
        },
      },
    ]);

    // After staging TTL expires, sourceId is rejected and staging dir cleaned up.
    clock += 60_000;
    await expect(
      ctx.skills.planInstall({
        sourceId: inspected.sourceId,
        skills: ["remote-pdf"],
        harnesses: ["codex"],
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await ctx.staging.prune();
    expect(await existsOnDisk(githubStagingDir)).toBe(false);

    // Nonexistent skill uninstall/assign throws NOT_FOUND.
    await expect(
      ctx.skills.planUninstall({ name: "never-installed" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      ctx.skills.planAssign({
        name: "never-installed",
        harnessId: "codex",
        installed: true,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("handles deduplication, hub-only installs, missing store dir on assign, unmanaged conflict on unassign, and preserves registry mcpServers", async () => {
    const existingRegistry = JSON.stringify(
      {
        version: REGISTRY_VERSION,
        skills: {},
        mcpServers: {
          github: {
            name: "github",
            transport: {
              type: "stdio",
              command: "npx",
              args: ["-y", "@modelcontextprotocol/server-github"],
              env: {},
            },
            targets: { "claude-code": { enabled: true } },
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        },
      },
      null,
      2,
    );
    const ctx = await setupEnv({
      files: {
        ".agent-hub/registry.json": existingRegistry,
        ".codex/skills/pdf/SKILL.md": skillMd("pdf", "External Codex copy"),
        "local-repo/pdf/SKILL.md": skillMd("pdf", "Managed PDF"),
      },
    });

    // Also exercise passing adapters as a plain array without an explicit staging instance.
    const standalone = createSkillService({
      env: ctx.env,
      adapters: ctx.adapters.list(),
      registry: ctx.registry,
      resolver: createSkillSourceResolver({
        env: ctx.env,
        tempDir: () => join(ctx.box.home, ".staging-tmp"),
      }),
      planStore: ctx.planStore,
    });

    const inspected = await standalone.inspectSource({
      kind: "local",
      path: join(ctx.box.home, "local-repo"),
    });

    // Install into Agent Hub only (harnesses: []) with duplicate skill name deduplicated.
    const hubOnlyPlan = await standalone.planInstall({
      sourceId: inspected.sourceId,
      skills: ["pdf", "pdf"],
      harnesses: [],
    });
    expect(hubOnlyPlan.blocking).toBe(false);
    expect(hubOnlyPlan.operations).toEqual([
      {
        kind: "skill.install",
        summary: "Install 'pdf' in Agent Hub",
        subject: "pdf",
      },
    ]);
    await ctx.applyPlan(hubOnlyPlan.id);

    // Assigning with installed: false to Codex must block because Codex holds an external directory, not our symlink.
    const unsafeUnassign = await standalone.planAssign({
      name: "pdf",
      harnessId: "codex",
      installed: false,
    });
    expect(unsafeUnassign.blocking).toBe(true);
    expect(unsafeUnassign.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "CONFLICT",
        severity: "error",
        harnessId: "codex",
      }),
    );

    // Toggling an absent skill produces a blocking plan with NOT_FOUND diagnostic.
    const missingToggle = await standalone.planToggle({
      name: "pdf",
      harnessId: "claude-code",
      enabled: false,
    });
    expect(missingToggle.blocking).toBe(true);
    expect(missingToggle.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "NOT_FOUND",
        severity: "error",
        harnessId: "claude-code",
      }),
    );

    // Uninstall preserves existing mcpServers in registry.json.
    const uninstallPlan = await standalone.planUninstall({ name: "pdf" });
    expect(uninstallPlan.blocking).toBe(false);
    await ctx.applyPlan(uninstallPlan.id);

    const readFs = createPlanningFs(
      ctx.env,
      createPathGuard({ writableRoots: [], neverTouch: [] }),
    );
    const finalReg = await ctx.registry.read(readFs);
    expect(finalReg.skills).toEqual({});
    expect(Object.keys(finalReg.mcpServers)).toEqual(["github"]);
  });
});
