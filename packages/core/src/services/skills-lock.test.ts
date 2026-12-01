import { join, resolve } from "node:path";
import { createSandbox, fixtures } from "@agent-hub/testkit";
import { afterEach, describe, expect, it } from "vitest";
import { createEnvironment, createPathGuard } from "../environment/index.js";
import { createMemoryPlanningFs, createPlanningFs } from "../planning/index.js";
import {
  readSkillsLock,
  resolveSkillsLockPath,
  SKILLS_LOCK_VERSION,
} from "../sources/skills-lock.js";

describe("skills-lock reader", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("resolves default lock path under <home>/.agents/.skill-lock.json", () => {
    const env = createEnvironment({
      home: "/tmp/ah-lock-default",
      env: {},
    });

    expect(resolveSkillsLockPath(env)).toBe(
      resolve("/tmp/ah-lock-default", ".agents", ".skill-lock.json"),
    );
  });

  it("resolves lock path under $XDG_STATE_HOME/skills/.skill-lock.json when set", () => {
    const env = createEnvironment({
      home: "/tmp/ah-lock-xdg",
      env: { XDG_STATE_HOME: "/tmp/ah-lock-xdg/.local/state" },
    });

    expect(resolveSkillsLockPath(env)).toBe(
      resolve(
        "/tmp/ah-lock-xdg",
        ".local",
        "state",
        "skills",
        ".skill-lock.json",
      ),
    );
  });

  it("ignores blank XDG_STATE_HOME and falls back to .agents/.skill-lock.json", () => {
    const env = createEnvironment({
      home: "/tmp/ah-lock-blank-xdg",
      env: { XDG_STATE_HOME: "   " },
    });

    expect(resolveSkillsLockPath(env)).toBe(
      resolve("/tmp/ah-lock-blank-xdg", ".agents", ".skill-lock.json"),
    );
  });

  it("returns empty entries and no diagnostics when lock file is missing", async () => {
    const env = createEnvironment({
      home: "/tmp/ah-lock-missing",
      env: {},
    });
    const fs = createMemoryPlanningFs({});

    const result = await readSkillsLock(env, fs);

    expect(result).toEqual({
      path: resolve("/tmp/ah-lock-missing", ".agents", ".skill-lock.json"),
      entries: {},
      diagnostics: [],
    });
    expect(await fs.changes()).toEqual([]);
  });

  it("reads version 3 lock file from populatedHome sandbox without planning changes", async () => {
    const sandbox = await createSandbox(fixtures.populatedHome);
    cleanups.push(() => sandbox.cleanup());

    const env = createEnvironment({
      home: sandbox.home,
      env: sandbox.envVars,
    });
    const guard = createPathGuard({
      writableRoots: [],
      neverTouch: [],
      sandboxRoot: env.homeDir,
    });
    const fs = createPlanningFs(env, guard);

    const result = await readSkillsLock(env, fs);

    expect(result.path).toBe(join(sandbox.home, ".agents", ".skill-lock.json"));
    expect(result.diagnostics).toEqual([]);
    expect(Object.keys(result.entries).sort()).toEqual([
      "code-review",
      "test-writer",
    ]);
    expect(result.entries["code-review"]).toMatchObject({
      source: "example-org/agent-skills",
      sourceType: "github",
      skillPath: "skills/code-review/SKILL.md",
      skillFolderHash: "fakehash00000000000000000000000000000001",
    });
    expect(await fs.changes()).toEqual([]);
  });

  it("reads version 3 lock file from $XDG_STATE_HOME/skills/.skill-lock.json", async () => {
    const sandbox = await createSandbox({
      name: "xdgLock",
      files: {
        "state/skills/.skill-lock.json": JSON.stringify({
          version: SKILLS_LOCK_VERSION,
          skills: {
            "xdg-skill": {
              source: "example-org/xdg-skills",
              sourceType: "github",
            },
          },
        }),
      },
    });
    cleanups.push(() => sandbox.cleanup());

    const env = createEnvironment({
      home: sandbox.home,
      env: {
        ...sandbox.envVars,
        XDG_STATE_HOME: join(sandbox.home, "state"),
      },
    });
    const fs = createPlanningFs(
      env,
      createPathGuard({
        writableRoots: [],
        neverTouch: [],
        sandboxRoot: env.homeDir,
      }),
    );

    const result = await readSkillsLock(env, fs);

    expect(result.diagnostics).toEqual([]);
    expect(result.entries).toEqual({
      "xdg-skill": {
        source: "example-org/xdg-skills",
        sourceType: "github",
      },
    });
  });

  it.each([
    ["version 2", { version: 2, skills: { foo: { source: "a/b" } } }],
    ["version 4", { version: 4, skills: { foo: { source: "a/b" } } }],
    ["missing version", { skills: { foo: { source: "a/b" } } }],
    ["string version", { version: "3", skills: { foo: { source: "a/b" } } }],
  ])(
    "ignores unsupported lock (%s) and emits a warning diagnostic",
    async (_label, payload) => {
      const lockPath = resolve(
        "/tmp/ah-lock-ver",
        ".agents",
        ".skill-lock.json",
      );
      const env = createEnvironment({ home: "/tmp/ah-lock-ver", env: {} });
      const fs = createMemoryPlanningFs({
        [lockPath]: JSON.stringify(payload),
      });

      const result = await readSkillsLock(env, fs);

      expect(result.entries).toEqual({});
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          code: "SKILLS_LOCK_VERSION_UNSUPPORTED",
          severity: "warning",
          path: lockPath,
          field: "version",
        }),
      ]);
    },
  );

  it("ignores malformed JSON and emits a warning diagnostic", async () => {
    const lockPath = resolve(
      "/tmp/ah-lock-corrupt",
      ".agents",
      ".skill-lock.json",
    );
    const env = createEnvironment({ home: "/tmp/ah-lock-corrupt", env: {} });
    const fs = createMemoryPlanningFs({
      [lockPath]: "{ not valid json",
    });

    const result = await readSkillsLock(env, fs);

    expect(result.entries).toEqual({});
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: "SKILLS_LOCK_INVALID",
        severity: "warning",
        path: lockPath,
      }),
    ]);
  });

  it("skips malformed skill entries while keeping valid v3 entries", async () => {
    const lockPath = resolve(
      "/tmp/ah-lock-partial",
      ".agents",
      ".skill-lock.json",
    );
    const env = createEnvironment({ home: "/tmp/ah-lock-partial", env: {} });
    const fs = createMemoryPlanningFs({
      [lockPath]: JSON.stringify({
        version: 3,
        skills: {
          "good-skill": { source: "org/repo", sourceType: "github" },
          "bad-skill": "not-an-object",
        },
      }),
    });

    const result = await readSkillsLock(env, fs);

    expect(result.entries).toEqual({
      "good-skill": { source: "org/repo", sourceType: "github" },
    });
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: "SKILLS_LOCK_ENTRY_INVALID",
        severity: "warning",
        path: lockPath,
        field: "skills.bad-skill",
      }),
    ]);
  });
});
