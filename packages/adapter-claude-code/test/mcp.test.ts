import { join } from "node:path";
import {
  AgentHubError,
  harnessInfoSchema,
  type McpServer,
  mcpPresenceSchema,
} from "@agent-hub/contracts";
import {
  createAdapterContext,
  createEnvironment,
  createPathGuard,
} from "@agent-hub/core";
import {
  createSandbox,
  fakeBinaries,
  fixtures,
  type SandboxFixture,
} from "@agent-hub/testkit";
import { describe, expect, test } from "vitest";
import {
  CLAUDE_CODE_ID,
  createClaudeCodeAdapter,
  resolvePaths,
} from "../src/index.js";

describe("resolvePaths and PathGuard boundaries", () => {
  test("resolves default paths when CLAUDE_CONFIG_DIR is unset", () => {
    const env = createEnvironment({
      env: { HOME: "/virtual/home" },
    });
    const paths = resolvePaths(env);

    expect(paths).toEqual({
      configRoot: "/virtual/home/.claude",
      skillsDir: "/virtual/home/.claude/skills",
      extraSkillDirs: [],
      files: {
        settings: "/virtual/home/.claude/settings.json",
        mcp: "/virtual/home/.claude.json",
      },
      writableRoots: ["/virtual/home/.claude", "/virtual/home/.claude.json"],
      neverTouch: [
        "/virtual/home/.claude/.credentials.json",
        "/virtual/home/.claude/projects",
        "/virtual/home/.claude/sessions",
        "/virtual/home/.claude/history.jsonl",
        "/virtual/home/.claude/file-history",
        "/virtual/home/.claude/cache",
        "/virtual/home/.claude/plugins",
        "/virtual/home/.claude/skills/synced",
      ],
    });
  });

  test("relocates settings, skills, and .claude.json when CLAUDE_CONFIG_DIR is set", () => {
    const env = createEnvironment({
      env: {
        HOME: "/virtual/home",
        CLAUDE_CONFIG_DIR: "/virtual/custom-claude",
      },
    });
    const paths = resolvePaths(env);

    expect(paths.configRoot).toBe("/virtual/custom-claude");
    expect(paths.skillsDir).toBe("/virtual/custom-claude/skills");
    expect(paths.files).toEqual({
      settings: "/virtual/custom-claude/settings.json",
      mcp: "/virtual/custom-claude/.claude.json",
    });
    expect(paths.writableRoots).toEqual(["/virtual/custom-claude"]);
  });

  test("relocates .claude.json even when non-sandbox CLAUDE_CONFIG_DIR points to ~/.claude", () => {
    const env = createEnvironment({
      env: {
        HOME: "/virtual/home",
        CLAUDE_CONFIG_DIR: "/virtual/home/.claude",
      },
    });
    const paths = resolvePaths(env);

    expect(paths.files.mcp).toBe("/virtual/home/.claude/.claude.json");
  });

  test.each([
    [undefined, "/virtual/sandbox/.claude.json"],
    [".claude", "/virtual/sandbox/.claude/.claude.json"],
  ])("resolves sandbox paths with CLAUDE_CONFIG_DIR=%s", (configDir, mcp) => {
    const env = createEnvironment({
      home: "/virtual/sandbox",
      env: configDir === undefined ? {} : { CLAUDE_CONFIG_DIR: configDir },
    });

    expect(resolvePaths(env)).toMatchObject({
      configRoot: "/virtual/sandbox/.claude",
      files: { mcp, settings: "/virtual/sandbox/.claude/settings.json" },
    });
  });

  test("PathGuard allows mcp/settings writes and blocks neverTouch and sibling HOME files", async () => {
    const sandbox = await createSandbox(fixtures.claudeOnly);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const paths = resolvePaths(env);
      const guard = createPathGuard({
        writableRoots: paths.writableRoots,
        neverTouch: paths.neverTouch,
        sandboxRoot: env.homeDir,
      });

      expect(guard.isWritable(paths.files.mcp)).toBe(true);
      expect(guard.isWritable(paths.files.settings)).toBe(true);
      expect(guard.isWritable(join(sandbox.home, "unrelated.json"))).toBe(
        false,
      );
      for (const protectedPath of paths.neverTouch) {
        expect(guard.isWritable(protectedPath)).toBe(false);
      }
    } finally {
      await sandbox.cleanup();
    }
  });
});

describe("adapter metadata, detect, and #14 skill stubs", () => {
  test("reports expected capabilities and basic detect output", async () => {
    const sandbox = await createSandbox(fixtures.emptyHome);
    try {
      const adapter = createClaudeCodeAdapter();
      expect(adapter.capabilities).toEqual({
        skills: { install: false, toggle: false },
        mcp: { transports: ["stdio", "http"], disableInPlace: false },
      });

      const emptyEnv = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
        which: async () => null,
      });
      const missingInfo = harnessInfoSchema.parse(
        await adapter.detect(emptyEnv),
      );
      expect(missingInfo.installed).toBe(false);
      expect(missingInfo.binaryPath).toBeUndefined();
      expect(missingInfo.version).toBeUndefined();

      const fake = fakeBinaries({
        claude: { version: "2.1.332 (Claude Code)" },
      });
      const installedEnv = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
        which: fake.which,
        exec: fake.exec,
      });
      const installedInfo = harnessInfoSchema.parse(
        await adapter.detect(installedEnv),
      );
      expect(installedInfo).toMatchObject({
        id: CLAUDE_CODE_ID,
        displayName: "Claude Code",
        installed: true,
        version: "2.1.332 (Claude Code)",
        binaryPath: expect.stringContaining("claude"),
      });

      const ctx = createAdapterContext(emptyEnv, adapter);
      expect(await adapter.skills.list(ctx)).toEqual([]);
      for (const diagnostics of [
        await adapter.skills.planInstall(ctx, {
          name: "demo",
          targetDir: join(sandbox.home, "demo"),
        }),
        await adapter.skills.planUninstall(ctx, "demo"),
        await adapter.skills.planSetEnabled(ctx, "demo", false),
      ]) {
        expect(diagnostics).toEqual([
          expect.objectContaining({
            code: "NOT_IMPLEMENTED",
            severity: "warning",
            harnessId: CLAUDE_CODE_ID,
          }),
        ]);
      }
    } finally {
      await sandbox.cleanup();
    }
  });
});

describe("Claude Code MCP operations", () => {
  test("lists only top-level user-scope mcpServers from populatedHome (ignores project mcpServers)", async () => {
    const sandbox = await createSandbox(fixtures.populatedHome);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);

      const presences = await adapter.mcp.list(ctx);
      expect(presences.map((p) => p.name)).toEqual(["postgres", "context7"]);

      for (const presence of presences) {
        mcpPresenceSchema.parse(presence);
        expect(presence.enabled).toBe(true);
        expect(presence.file).toBe(join(sandbox.home, ".claude.json"));
      }

      const context7 = presences.find((p) => p.name === "context7");
      expect(context7).toEqual({
        harnessId: CLAUDE_CODE_ID,
        name: "context7",
        enabled: true,
        server: {
          name: "context7",
          transport: {
            type: "http",
            url: "https://mcp.example.test/context7",
            headers: { "X-Workspace": "agent-hub-demo" },
            bearerTokenEnvVar: "CONTEXT7_API_KEY",
          },
        },
        nativeExtras: { timeout: 30000 },
        file: join(sandbox.home, ".claude.json"),
        diagnostics: [],
      });
    } finally {
      await sandbox.cleanup();
    }
  });

  test("honors CLAUDE_CONFIG_DIR and ignores ~/.claude.json", async () => {
    const relocatedFixture: SandboxFixture = {
      name: "claude-relocated-mcp",
      env: { CLAUDE_CONFIG_DIR: "custom-claude" },
      files: {
        ".claude.json": JSON.stringify(
          {
            mcpServers: {
              "from-home": {
                type: "stdio",
                command: "echo",
                args: ["home"],
              },
            },
          },
          null,
          2,
        ),
        "custom-claude/.claude.json": JSON.stringify(
          {
            numStartups: 5,
            mcpServers: {
              "from-config-dir": {
                type: "http",
                url: "https://relocated.example.test/mcp",
                headers: {
                  Authorization: `Bearer \${RELOCATED_TOKEN}`,
                },
              },
            },
          },
          null,
          2,
        ),
      },
    };

    const sandbox = await createSandbox(relocatedFixture);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);

      const expectedFile = join(sandbox.home, "custom-claude", ".claude.json");
      expect(ctx.paths.files.mcp).toBe(expectedFile);

      const listed = await adapter.mcp.list(ctx);
      expect(listed.map((p) => p.name)).toEqual(["from-config-dir"]);
      expect(listed[0]?.file).toBe(expectedFile);

      const diagnostics = await adapter.mcp.planUpsert(
        ctx,
        {
          name: "added-relocated",
          transport: {
            type: "stdio",
            command: "npx",
            args: ["-y", "demo"],
            env: { KEY: { fromEnv: "KEY" } },
          },
        },
        { enabled: true },
      );
      expect(diagnostics).toEqual([]);

      const changes = await ctx.fs.changes();
      expect(changes).toHaveLength(1);
      expect(changes[0]?.path).toBe(expectedFile);
      expect((await adapter.mcp.list(ctx)).map((entry) => entry.name)).toEqual([
        "from-config-dir",
        "added-relocated",
      ]);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("planUpsert preserves unknown fields on update and deletes entry when enabled=false", async () => {
    const sandbox = await createSandbox(fixtures.populatedHome);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);

      const updated: McpServer = {
        name: "context7",
        transport: {
          type: "http",
          url: "https://mcp.example.test/context7-v2",
          headers: {
            "X-Workspace": "updated",
            "X-Secret": { fromEnv: "MY_SECRET" },
          },
          bearerTokenEnvVar: "CONTEXT7_V2_KEY",
        },
      };

      expect(
        await adapter.mcp.planUpsert(ctx, updated, { enabled: true }),
      ).toEqual([]);

      const afterUpdate = (await adapter.mcp.list(ctx)).find(
        (entry) => entry.name === "context7",
      );
      expect(afterUpdate?.server).toEqual(updated);
      expect(afterUpdate?.nativeExtras).toEqual({ timeout: 30000 });

      expect(
        await adapter.mcp.planUpsert(ctx, updated, { enabled: false }),
      ).toEqual([]);
      expect((await adapter.mcp.list(ctx)).map((entry) => entry.name)).toEqual([
        "postgres",
      ]);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("planUpsert emits MCP_FIELD_UNSUPPORTED warning for cwd and still plans the entry", async () => {
    const sandbox = await createSandbox(fixtures.emptyHome);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);

      const diagnostics = await adapter.mcp.planUpsert(
        ctx,
        {
          name: "local-tool",
          transport: {
            type: "stdio",
            command: "node",
            args: ["tool.js"],
            env: {},
            cwd: "/tmp/workspace",
          },
        },
        { enabled: true },
      );

      expect(diagnostics).toEqual([
        expect.objectContaining({
          code: "MCP_FIELD_UNSUPPORTED",
          severity: "warning",
          harnessId: CLAUDE_CODE_ID,
          field: "transport.cwd",
        }),
      ]);

      const listed = await adapter.mcp.list(ctx);
      expect(listed).toHaveLength(1);
      expect(listed[0]?.server.transport).toEqual({
        type: "stdio",
        command: "node",
        args: ["tool.js"],
        env: {},
      });
    } finally {
      await sandbox.cleanup();
    }
  });

  test("planSetEnabled removes on false, no-ops on true when present, and returns MCP_DEFINITION_REQUIRED when absent", async () => {
    const sandbox = await createSandbox(fixtures.populatedHome);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);

      // Enabling an already-present server is a no-op.
      expect(await adapter.mcp.planSetEnabled(ctx, "postgres", true)).toEqual(
        [],
      );
      expect(await ctx.fs.changes()).toEqual([]);

      // Disabling removes the entry (ADR-006).
      expect(await adapter.mcp.planSetEnabled(ctx, "postgres", false)).toEqual(
        [],
      );
      expect((await adapter.mcp.list(ctx)).map((entry) => entry.name)).toEqual([
        "context7",
      ]);

      // Disabling again is idempotent.
      const changesAfterDisable = await ctx.fs.changes();
      expect(await adapter.mcp.planSetEnabled(ctx, "postgres", false)).toEqual(
        [],
      );
      expect(await ctx.fs.changes()).toEqual(changesAfterDisable);

      // Re-enabling without definition requires full McpServer via planUpsert.
      const diagnostics = await adapter.mcp.planSetEnabled(
        ctx,
        "postgres",
        true,
      );
      expect(diagnostics).toEqual([
        expect.objectContaining({
          code: "MCP_DEFINITION_REQUIRED",
          severity: "error",
          harnessId: CLAUDE_CODE_ID,
          path: join(sandbox.home, ".claude.json"),
          field: "name",
        }),
      ]);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("accepts existing non-standard keys and validates only new names with MCP_NAME_RE", async () => {
    const legacyFixture: SandboxFixture = {
      name: "legacy-names",
      files: {
        ".claude.json": JSON.stringify(
          {
            mcpServers: {
              "org/legacy.server:v1": {
                type: "stdio",
                command: "legacy-mcp",
                args: ["--flag"],
                alwaysLoad: true,
              },
            },
          },
          null,
          2,
        ),
      },
    };

    const sandbox = await createSandbox(legacyFixture);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);

      // Existing legacy name is readable.
      const listed = await adapter.mcp.list(ctx);
      expect(listed.map((entry) => entry.name)).toEqual([
        "org/legacy.server:v1",
      ]);

      // New invalid names are rejected.
      for (const badName of ["bad.name", "has space", "a/b", "a:b", "a@b"]) {
        const diagnostics = await adapter.mcp.planUpsert(
          ctx,
          {
            name: badName,
            transport: { type: "stdio", command: "echo", args: [], env: {} },
          },
          { enabled: true },
        );
        expect(diagnostics).toEqual([
          expect.objectContaining({
            code: "MCP_NAME_INVALID",
            severity: "error",
            field: "name",
          }),
        ]);
      }
      expect(await ctx.fs.changes()).toEqual([]);

      // Existing legacy key CAN be updated and preserves nativeExtras.
      expect(
        await adapter.mcp.planUpsert(
          ctx,
          {
            name: "org/legacy.server:v1",
            transport: {
              type: "stdio",
              command: "legacy-mcp-v2",
              args: [],
              env: {},
            },
          },
          { enabled: true },
        ),
      ).toEqual([]);
      const updated = (await adapter.mcp.list(ctx))[0];
      expect(updated?.server.transport).toEqual({
        type: "stdio",
        command: "legacy-mcp-v2",
        args: [],
        env: {},
      });
      expect(updated?.nativeExtras).toEqual({ alwaysLoad: true });

      // Existing legacy key CAN be removed.
      expect(await adapter.mcp.planRemove(ctx, "org/legacy.server:v1")).toEqual(
        [],
      );
      expect(await adapter.mcp.list(ctx)).toEqual([]);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("treats existing sse and ws entries as read-only on list and planUpsert", async () => {
    const unsupportedFixture: SandboxFixture = {
      name: "unsupported-transports",
      files: {
        ".claude.json": JSON.stringify(
          {
            mcpServers: {
              legacySse: {
                type: "sse",
                url: "https://legacy.example.test/sse",
                timeout: 12000,
              },
              realtimeWs: {
                type: "ws",
                url: "wss://realtime.example.test/ws",
              },
            },
          },
          null,
          2,
        ),
      },
    };

    const sandbox = await createSandbox(unsupportedFixture);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);

      const listed = await adapter.mcp.list(ctx);
      expect(listed).toHaveLength(2);
      for (const entry of listed) {
        expect(entry.diagnostics).toEqual([
          expect.objectContaining({
            code: "MCP_TRANSPORT_UNSUPPORTED",
            severity: "warning",
          }),
        ]);
      }

      const upsertDiagnostics = await adapter.mcp.planUpsert(
        ctx,
        {
          name: "legacySse",
          transport: {
            type: "http",
            url: "https://legacy.example.test/http",
            headers: {},
          },
        },
        { enabled: true },
      );
      expect(upsertDiagnostics).toEqual([
        expect.objectContaining({
          code: "MCP_TRANSPORT_UNSUPPORTED",
          severity: "error",
          field: "transport.type",
        }),
      ]);
      expect(await ctx.fs.changes()).toEqual([]);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("handles missing and malformed .claude.json safely", async () => {
    const emptyBox = await createSandbox(fixtures.emptyHome);
    try {
      const env = createEnvironment({
        home: emptyBox.home,
        env: emptyBox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);

      expect(await adapter.mcp.planRemove(ctx, "missing")).toEqual([]);
      expect(await ctx.fs.changes()).toEqual([]);
    } finally {
      await emptyBox.cleanup();
    }

    const brokenBox = await createSandbox({
      name: "invalid-claude-json",
      files: { ".claude.json": "{ invalid json" },
    });
    try {
      const env = createEnvironment({
        home: brokenBox.home,
        env: brokenBox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);

      await expect(adapter.mcp.list(ctx)).rejects.toThrow(AgentHubError);
      const diagnostics = await adapter.mcp.planUpsert(
        ctx,
        {
          name: "demo",
          transport: { type: "stdio", command: "echo", args: [], env: {} },
        },
        { enabled: true },
      );
      expect(diagnostics).toEqual([
        expect.objectContaining({
          code: "JSON_INVALID",
          severity: "error",
        }),
      ]);
    } finally {
      await brokenBox.cleanup();
    }
  });
});
