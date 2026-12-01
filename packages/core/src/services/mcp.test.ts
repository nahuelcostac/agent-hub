import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { editJson, type JsonEdit, readJsonPath } from "@agent-hub/config-io";
import {
  AgentHubError,
  type Diagnostic,
  type HarnessCapabilities,
  type HarnessId,
  type HarnessInfo,
  MCP_NAME_RE,
  type McpPresence,
  type McpServer,
  mcpServerSchema,
} from "@agent-hub/contracts";
import { createSandbox } from "@agent-hub/testkit";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AdapterContext,
  createAdapterContext,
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
import { createRegistry } from "../registry/index.js";
import { snapshotDisk } from "../testing/sandbox.js";
import { createCatalogService } from "./catalog.js";
import { createMcpService } from "./mcp.js";

interface TestAdapterOptions {
  id: HarnessId;
  displayName: string;
  configDirName: string;
  disableInPlace: boolean;
  transports?: Array<"stdio" | "http" | "sse">;
  extraUpsertDiagnostics?: (server: McpServer) => Diagnostic[];
}

function createTestMcpAdapter(opts: TestAdapterOptions): HarnessAdapter {
  const capabilities: HarnessCapabilities = {
    skills: { install: true, toggle: true },
    mcp: {
      transports: opts.transports ?? ["stdio", "http"],
      disableInPlace: opts.disableInPlace,
    },
  };
  const docsUrl = `https://example.test/${opts.id}`;

  async function readMcpServers(
    ctx: AdapterContext,
  ): Promise<Record<string, unknown>> {
    const text = await ctx.fs.readText(ctx.paths.files.mcp);
    if (text === null) return {};
    const result = readJsonPath(text, ["servers"]);
    if ("code" in result) {
      throw new AgentHubError("VALIDATION", result.message, {
        diagnostics: [
          {
            code: result.code,
            severity: "error",
            message: result.message,
            harnessId: opts.id,
            path: ctx.paths.files.mcp,
          },
        ],
      });
    }
    if (!result.value || typeof result.value !== "object") return {};
    return result.value as Record<string, unknown>;
  }

  async function editMcpFile(
    ctx: AdapterContext,
    edits: JsonEdit[],
  ): Promise<Diagnostic[]> {
    const file = ctx.paths.files.mcp;
    const text = await ctx.fs.readText(file);
    const edited = editJson(text ?? undefined, edits);
    if (typeof edited !== "string") {
      return [
        {
          code: edited.code,
          severity: "error",
          message: edited.message,
          harnessId: opts.id,
          path: file,
        },
      ];
    }
    if (edited !== (text ?? "{}")) {
      ctx.fs.writeText(file, edited, { harnessId: opts.id });
    }
    return [];
  }

  const adapter: HarnessAdapter = {
    id: opts.id,
    displayName: opts.displayName,
    docsUrl,
    verifiedAgainst: "test fixture",
    capabilities,
    resolvePaths(env) {
      const configRoot = join(env.homeDir, opts.configDirName);
      return {
        configRoot,
        skillsDir: join(configRoot, "skills"),
        extraSkillDirs: [],
        files: {
          mcp: join(configRoot, "mcp.json"),
        },
        writableRoots: [configRoot],
        neverTouch: [join(configRoot, "credentials.json")],
      };
    },
    async detect(env): Promise<HarnessInfo> {
      const paths = adapter.resolvePaths(env);
      return {
        id: opts.id,
        displayName: opts.displayName,
        installed: true,
        configRoot: paths.configRoot,
        files: paths.files,
        capabilities,
        docsUrl,
        diagnostics: [],
      };
    },
    skills: {
      async list() {
        return [];
      },
      async planInstall() {
        return [];
      },
      async planUninstall() {
        return [];
      },
      async planSetEnabled() {
        return [];
      },
    },
    mcp: {
      async list(ctx): Promise<McpPresence[]> {
        const servers = await readMcpServers(ctx);
        const presences: McpPresence[] = [];
        for (const [name, rawEntry] of Object.entries(servers)) {
          if (!rawEntry || typeof rawEntry !== "object") continue;
          const { enabled, description, transport, ...nativeExtras } =
            rawEntry as Record<string, unknown>;
          const parsed = mcpServerSchema.safeParse({
            name,
            description,
            transport,
          });
          if (!parsed.success) continue;
          presences.push({
            harnessId: opts.id,
            name,
            enabled: opts.disableInPlace ? enabled !== false : true,
            server: parsed.data,
            nativeExtras,
            file: ctx.paths.files.mcp,
            diagnostics: [],
          });
        }
        return presences;
      },
      async planUpsert(ctx, server, { enabled }) {
        if (!opts.disableInPlace && !enabled) {
          return adapter.mcp.planRemove(ctx, server.name);
        }
        const existing = await readMcpServers(ctx);
        const isExisting = Object.hasOwn(existing, server.name);
        if (!isExisting && !MCP_NAME_RE.test(server.name)) {
          return [
            {
              code: "MCP_NAME_INVALID",
              severity: "error",
              message: `Invalid MCP server name "${server.name}".`,
              harnessId: opts.id,
              path: ctx.paths.files.mcp,
              field: "name",
            },
          ];
        }
        const edits: JsonEdit[] = [
          {
            path: ["servers", server.name, "transport"],
            value: server.transport,
          },
          {
            path: ["servers", server.name, "description"],
            value: server.description,
          },
        ];
        if (opts.disableInPlace) {
          edits.push({
            path: ["servers", server.name, "enabled"],
            value: enabled,
          });
        }
        const editDiags = await editMcpFile(ctx, edits);
        const extraDiags = opts.extraUpsertDiagnostics?.(server) ?? [];
        return [...editDiags, ...extraDiags];
      },
      async planRemove(ctx, name) {
        const existing = await readMcpServers(ctx);
        if (!Object.hasOwn(existing, name)) return [];
        return editMcpFile(ctx, [
          { path: ["servers", name], value: undefined },
        ]);
      },
      async planSetEnabled(ctx, name, enabled) {
        if (!opts.disableInPlace) {
          if (!enabled) {
            return adapter.mcp.planRemove(ctx, name);
          }
          const existing = await readMcpServers(ctx);
          if (Object.hasOwn(existing, name)) return [];
          return [
            {
              code: "MCP_DEFINITION_REQUIRED",
              severity: "error",
              message: `Cannot enable "${name}" without its definition.`,
              harnessId: opts.id,
              path: ctx.paths.files.mcp,
              field: "name",
            },
          ];
        }
        const existing = await readMcpServers(ctx);
        if (!Object.hasOwn(existing, name)) {
          return [
            {
              code: "NOT_FOUND",
              severity: "error",
              message: `MCP server "${name}" not found.`,
              harnessId: opts.id,
              path: ctx.paths.files.mcp,
            },
          ];
        }
        return editMcpFile(ctx, [
          { path: ["servers", name, "enabled"], value: enabled },
        ]);
      },
    },
  };

  return adapter;
}

async function setupHarness(
  files: Record<string, string> = {},
  customAdapters?: HarnessAdapter[],
  clock?: () => number,
) {
  const sandbox = await createSandbox({
    name: "mcp-service-test",
    files,
  });
  const env: Environment = createEnvironment({
    home: sandbox.home,
    env: sandbox.envVars,
  });

  const codex = createTestMcpAdapter({
    id: "fake-codex",
    displayName: "Fake Codex",
    configDirName: ".fake-codex",
    disableInPlace: true,
  });
  const claude = createTestMcpAdapter({
    id: "fake-claude",
    displayName: "Fake Claude",
    configDirName: ".fake-claude",
    disableInPlace: false,
  });

  const adapterList = customAdapters ?? [claude, codex];
  const adapterRegistry = createAdapterRegistry();
  for (const adapter of adapterList) {
    adapterRegistry.register(adapter);
  }

  const paths = adapterList.map((adapter) => adapter.resolvePaths(env));
  const guard = createPathGuard({
    writableRoots: [
      env.agentHubHome,
      ...paths.flatMap(({ writableRoots }) => writableRoots),
    ],
    neverTouch: paths.flatMap(({ neverTouch }) => neverTouch),
    sandboxRoot: env.homeDir,
  });

  const registry = createRegistry(env);
  const planStore = createPlanStore({ now: clock });
  const backups = createBackupService(env);
  const applyEngine = createApplyEngine({ env, guard, backups });
  const catalog = createCatalogService({
    env,
    adapters: adapterRegistry,
    registry,
  });
  const mcpService = createMcpService({
    env,
    adapters: adapterRegistry,
    registry,
    planStore,
    now: clock,
  });

  async function listFromAdapter(adapter: HarnessAdapter) {
    const fs = createPlanningFs(env, guard);
    return adapter.mcp.list(createAdapterContext(env, adapter, fs));
  }

  async function readRegistryNow() {
    const fs = createPlanningFs(env, guard);
    return registry.read(fs);
  }

  return {
    sandbox,
    env,
    claude,
    codex,
    adapterRegistry,
    registry,
    planStore,
    applyEngine,
    catalog,
    mcpService,
    listFromAdapter,
    readRegistryNow,
  };
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe("createMcpService", () => {
  it("creates an MCP server for two harnesses, applies it, and both list it", async () => {
    // Start from the real clock: the ApplyEngine checks plan expiry with Date.now().
    const t0 = Date.now();
    const t1 = t0 + 5 * 60_000;
    const iso = (ms: number) => new Date(ms).toISOString();
    let nowMs = t0;
    const ctx = await setupHarness({}, undefined, () => nowMs);
    cleanups.push(ctx.sandbox.cleanup);

    const beforeDisk = await snapshotDisk(ctx.sandbox.home);

    const server = {
      name: "github",
      description: "GitHub MCP server",
      transport: {
        type: "stdio" as const,
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-github"],
        env: {
          GITHUB_TOKEN: { fromEnv: "GITHUB_PERSONAL_ACCESS_TOKEN" },
          LOG_LEVEL: "info",
        },
        cwd: "/workspace",
      },
    } satisfies McpServer;

    const plan = await ctx.mcpService.planUpsert({
      server,
      targets: {
        "fake-claude": { enabled: true },
        "fake-codex": { enabled: true },
      },
    });

    // Planning must never touch disk.
    expect(await snapshotDisk(ctx.sandbox.home)).toEqual(beforeDisk);
    expect(plan.blocking).toBe(false);
    expect(plan.diagnostics).toEqual([]);
    expect(plan.operations.map((op) => op.summary)).toEqual([
      "Add server 'github' to Fake Claude",
      "Add server 'github' to Fake Codex",
    ]);
    expect(ctx.planStore.get(plan.id).id).toBe(plan.id);

    await ctx.applyEngine.apply(plan);
    ctx.planStore.markApplied(plan.id);

    const [claudeList, codexList, regData, catalogMcp] = await Promise.all([
      ctx.listFromAdapter(ctx.claude),
      ctx.listFromAdapter(ctx.codex),
      ctx.readRegistryNow(),
      ctx.catalog.mcp(),
    ]);

    expect(claudeList).toHaveLength(1);
    expect(claudeList[0]).toMatchObject({
      harnessId: "fake-claude",
      name: "github",
      enabled: true,
      server,
    });

    expect(codexList).toHaveLength(1);
    expect(codexList[0]).toMatchObject({
      harnessId: "fake-codex",
      name: "github",
      enabled: true,
      server,
    });

    expect(regData.mcpServers.github).toEqual({
      ...server,
      targets: {
        "fake-claude": { enabled: true },
        "fake-codex": { enabled: true },
      },
      createdAt: iso(t0),
      updatedAt: iso(t0),
    });

    const regStat = await lstat(ctx.registry.path);
    expect(regStat.mode & 0o777).toBe(0o600);

    expect(catalogMcp).toHaveLength(1);
    expect(catalogMcp[0]).toMatchObject({
      name: "github",
      managed: true,
      harnesses: {
        "fake-claude": { state: "enabled" },
        "fake-codex": { state: "enabled" },
      },
    });

    // Update server: disable in Codex and drop Claude from targets -> planRemove for Claude.
    nowMs = t1;
    const updatePlan = await ctx.mcpService.planUpsert({
      server: {
        ...server,
        transport: {
          ...server.transport,
          args: ["-y", "@modelcontextprotocol/server-github@latest"],
        },
      },
      targets: {
        "fake-codex": { enabled: false },
      },
    });

    expect(updatePlan.blocking).toBe(false);
    expect(updatePlan.operations.map((op) => op.summary)).toEqual([
      "Remove server 'github' from Fake Claude",
      "Disable 'github' in Fake Codex",
    ]);

    await ctx.applyEngine.apply(updatePlan);

    expect(await ctx.listFromAdapter(ctx.claude)).toEqual([]);
    const codexAfter = await ctx.listFromAdapter(ctx.codex);
    expect(codexAfter).toHaveLength(1);
    expect(codexAfter[0]?.enabled).toBe(false);
    expect(codexAfter[0]?.server.transport).toEqual({
      ...server.transport,
      args: ["-y", "@modelcontextprotocol/server-github@latest"],
    });

    const regAfter = await ctx.readRegistryNow();
    expect(regAfter.mcpServers.github?.createdAt).toBe(iso(t0));
    expect(regAfter.mcpServers.github?.updatedAt).toBe(iso(t1));
    expect(regAfter.mcpServers.github?.targets).toEqual({
      "fake-codex": { enabled: false },
    });
  });

  it("disables in a non-disableInPlace harness and re-enables with the identical definition restored", async () => {
    const ctx = await setupHarness();
    cleanups.push(ctx.sandbox.cleanup);

    const server: McpServer = {
      name: "linear",
      description: "Linear HTTP MCP",
      transport: {
        type: "http",
        url: "https://mcp.linear.example.com/mcp",
        headers: {
          "X-Workspace": "agent-hub",
          Authorization: "Bearer tok_linear_literal_secret_4321",
        },
        bearerTokenEnvVar: "LINEAR_OAUTH_TOKEN",
      },
    };

    const createPlan = await ctx.mcpService.planUpsert({
      server,
      targets: { "fake-claude": { enabled: true } },
    });
    await ctx.applyEngine.apply(createPlan);

    expect(await ctx.listFromAdapter(ctx.claude)).toHaveLength(1);

    // Disable in Fake Claude (disableInPlace=false): entry is removed from harness file, kept in registry.
    const disablePlan = await ctx.mcpService.planToggle({
      name: "linear",
      harnessId: "fake-claude",
      enabled: false,
    });
    expect(disablePlan.blocking).toBe(false);
    expect(disablePlan.operations).toEqual([
      {
        kind: "mcp.toggle",
        summary: "Disable 'linear' in Fake Claude",
        harnessId: "fake-claude",
        subject: "linear",
      },
    ]);

    await ctx.applyEngine.apply(disablePlan);

    expect(await ctx.listFromAdapter(ctx.claude)).toEqual([]);
    const regWhileDisabled = await ctx.readRegistryNow();
    expect(regWhileDisabled.mcpServers.linear?.targets["fake-claude"]).toEqual({
      enabled: false,
    });
    const catalogWhileDisabled = await ctx.catalog.mcp();
    expect(catalogWhileDisabled[0]?.harnesses["fake-claude"]).toEqual({
      state: "disabled",
    });

    // Re-enable in Fake Claude: definition is re-inserted verbatim from the registry.
    const enablePlan = await ctx.mcpService.planToggle({
      name: "linear",
      harnessId: "fake-claude",
      enabled: true,
    });
    expect(enablePlan.blocking).toBe(false);
    expect(enablePlan.operations).toEqual([
      {
        kind: "mcp.toggle",
        summary: "Enable 'linear' in Fake Claude",
        harnessId: "fake-claude",
        subject: "linear",
      },
    ]);

    await ctx.applyEngine.apply(enablePlan);

    const claudeAfterEnable = await ctx.listFromAdapter(ctx.claude);
    expect(claudeAfterEnable).toHaveLength(1);
    expect(claudeAfterEnable[0]?.server).toEqual(server);
    expect(claudeAfterEnable[0]?.enabled).toBe(true);

    const regAfterEnable = await ctx.readRegistryNow();
    expect(regAfterEnable.mcpServers.linear?.targets["fake-claude"]).toEqual({
      enabled: true,
    });
  });

  it("emits MCP_DEFINITION_REQUIRED when enabling an unmanaged absent server on a non-disableInPlace harness", async () => {
    const ctx = await setupHarness();
    cleanups.push(ctx.sandbox.cleanup);

    const plan = await ctx.mcpService.planToggle({
      name: "unmanaged-missing",
      harnessId: "fake-claude",
      enabled: true,
    });

    expect(plan.blocking).toBe(true);
    expect(plan.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MCP_DEFINITION_REQUIRED",
          severity: "error",
          harnessId: "fake-claude",
        }),
      ]),
    );
    await expect(ctx.applyEngine.apply(plan)).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("toggles an unmanaged server in-place on a disableInPlace harness without writing the registry", async () => {
    const ctx = await setupHarness({
      ".fake-codex/mcp.json": JSON.stringify(
        {
          servers: {
            local_only: {
              enabled: true,
              nativeFlag: "keep-me",
              transport: {
                type: "stdio",
                command: "node",
                args: ["server.js"],
                env: {},
              },
            },
          },
        },
        null,
        2,
      ),
    });
    cleanups.push(ctx.sandbox.cleanup);

    const disablePlan = await ctx.mcpService.planToggle({
      name: "local_only",
      harnessId: "fake-codex",
      enabled: false,
    });

    expect(disablePlan.blocking).toBe(false);
    expect(
      disablePlan.changes.some((change) => change.path === ctx.registry.path),
    ).toBe(false);

    await ctx.applyEngine.apply(disablePlan);

    const listed = await ctx.listFromAdapter(ctx.codex);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.enabled).toBe(false);
    expect(listed[0]?.nativeExtras).toEqual({ nativeFlag: "keep-me" });
    expect((await ctx.readRegistryNow()).mcpServers).toEqual({});
  });

  it("preserves existing secrets with { keep: true } without leaking them into summaries or diagnostics", async () => {
    const literalSecret = "ghp_superSecretTokenValue987654321";
    const unmanagedHeaderSecret = "Bearer sk-unmanagedHeaderSecretValue1122";

    const ctx = await setupHarness({
      ".fake-codex/mcp.json": JSON.stringify(
        {
          servers: {
            external_http: {
              enabled: true,
              transport: {
                type: "http",
                url: "https://api.example.com/mcp",
                headers: {
                  Authorization: unmanagedHeaderSecret,
                  "X-Region": "eu",
                },
              },
            },
          },
        },
        null,
        2,
      ),
    });
    cleanups.push(ctx.sandbox.cleanup);

    // 1. Managed server: create with literal secret, then update using { keep: true }.
    const initialPlan = await ctx.mcpService.planUpsert({
      server: {
        name: "github",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "github-mcp@1"],
          env: {
            GITHUB_TOKEN: literalSecret,
            ORG: { fromEnv: "GITHUB_ORG" },
          },
        },
      },
      targets: { "fake-codex": { enabled: true } },
    });
    await ctx.applyEngine.apply(initialPlan);

    const keepPlan = await ctx.mcpService.planUpsert({
      server: {
        name: "github",
        description: "Updated description",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "github-mcp@2"],
          env: {
            GITHUB_TOKEN: { keep: true },
            ORG: { keep: true },
          },
        },
      },
      targets: {
        "fake-codex": { enabled: true },
        "fake-claude": { enabled: true },
      },
    });

    expect(keepPlan.blocking).toBe(false);
    expect(JSON.stringify(keepPlan.operations)).not.toContain(literalSecret);
    expect(JSON.stringify(keepPlan.diagnostics)).not.toContain(literalSecret);

    await ctx.applyEngine.apply(keepPlan);

    const [codexAfter, claudeAfter, regAfter] = await Promise.all([
      ctx.listFromAdapter(ctx.codex),
      ctx.listFromAdapter(ctx.claude),
      ctx.readRegistryNow(),
    ]);

    const expectedEnv = {
      GITHUB_TOKEN: literalSecret,
      ORG: { fromEnv: "GITHUB_ORG" },
    };
    expect(regAfter.mcpServers.github?.transport).toMatchObject({
      type: "stdio",
      args: ["-y", "github-mcp@2"],
      env: expectedEnv,
    });
    expect(
      codexAfter.find((e) => e.name === "github")?.server.transport,
    ).toMatchObject({ env: expectedEnv });
    expect(
      claudeAfter.find((e) => e.name === "github")?.server.transport,
    ).toMatchObject({ env: expectedEnv });

    // 2. Unmanaged server: resolve { keep: true } from harness presence.
    const unmanagedKeepPlan = await ctx.mcpService.planUpsert({
      server: {
        name: "external_http",
        transport: {
          type: "http",
          url: "https://api.example.com/mcp/v2",
          headers: {
            Authorization: { keep: true },
            "X-Region": "us",
          },
        },
      },
      targets: { "fake-codex": { enabled: true } },
    });

    expect(unmanagedKeepPlan.blocking).toBe(false);
    expect(JSON.stringify(unmanagedKeepPlan.operations)).not.toContain(
      unmanagedHeaderSecret,
    );
    expect(JSON.stringify(unmanagedKeepPlan.diagnostics)).not.toContain(
      unmanagedHeaderSecret,
    );

    await ctx.applyEngine.apply(unmanagedKeepPlan);

    const regAfterUnmanaged = await ctx.readRegistryNow();
    expect(regAfterUnmanaged.mcpServers.external_http?.transport).toEqual({
      type: "http",
      url: "https://api.example.com/mcp/v2",
      headers: {
        Authorization: unmanagedHeaderSecret,
        "X-Region": "us",
      },
    });

    // 3. { keep: true } with nothing to keep -> VALIDATION error.
    await expect(
      ctx.mcpService.planUpsert({
        server: {
          name: "brand_new",
          transport: {
            type: "stdio",
            command: "npx",
            args: [],
            env: { SECRET_KEY: { keep: true } },
          },
        },
        targets: { "fake-codex": { enabled: true } },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // 4. { keep: true } on an existing server for a missing key -> VALIDATION error.
    await expect(
      ctx.mcpService.planUpsert({
        server: {
          name: "github",
          transport: {
            type: "stdio",
            command: "npx",
            args: [],
            env: { NON_EXISTENT_TOKEN: { keep: true } },
          },
        },
        targets: { "fake-codex": { enabled: true } },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("imports identical definitions across harnesses into one managed entry and only writes registry.json", async () => {
    const sharedTransport = {
      type: "stdio" as const,
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-postgres"],
      env: {
        DATABASE_URL: "postgres://user:secretpass@localhost:5432/db",
      },
    };

    const ctx = await setupHarness({
      ".fake-claude/mcp.json": JSON.stringify(
        {
          servers: {
            postgres: {
              transport: sharedTransport,
            },
          },
        },
        null,
        2,
      ),
      ".fake-codex/mcp.json": JSON.stringify(
        {
          servers: {
            postgres: {
              enabled: false,
              transport: sharedTransport,
            },
          },
        },
        null,
        2,
      ),
    });
    cleanups.push(ctx.sandbox.cleanup);

    const plan = await ctx.mcpService.planImport({ names: ["postgres"] });

    expect(plan.blocking).toBe(false);
    expect(plan.diagnostics).toEqual([]);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]?.path).toBe(ctx.registry.path);
    expect(plan.operations).toEqual([
      {
        kind: "mcp.import",
        summary: "Import server 'postgres' from Fake Claude, Fake Codex",
        subject: "postgres",
      },
    ]);

    await ctx.applyEngine.apply(plan);

    const regData = await ctx.readRegistryNow();
    expect(regData.mcpServers.postgres).toMatchObject({
      name: "postgres",
      transport: sharedTransport,
      targets: {
        "fake-claude": { enabled: true },
        "fake-codex": { enabled: false },
      },
    });
  });

  it("blocks import with a redacted CONFLICT diagnostic when harnesses have differing definitions", async () => {
    const secretA = "ghp_alphaSecretTokenValue1234";
    const secretB = "ghp_bravoSecretTokenValue1234"; // Same last 4 chars to test unredacted comparison.

    const ctx = await setupHarness({
      ".fake-claude/mcp.json": JSON.stringify(
        {
          servers: {
            github: {
              transport: {
                type: "stdio",
                command: "npx",
                args: ["-y", "github-mcp@1"],
                env: { GITHUB_TOKEN: secretA },
              },
            },
          },
        },
        null,
        2,
      ),
      ".fake-codex/mcp.json": JSON.stringify(
        {
          servers: {
            github: {
              enabled: true,
              transport: {
                type: "stdio",
                command: "npx",
                args: ["-y", "github-mcp@2"],
                env: { GITHUB_TOKEN: secretB },
              },
            },
          },
        },
        null,
        2,
      ),
    });
    cleanups.push(ctx.sandbox.cleanup);

    const plan = await ctx.mcpService.planImport({ names: ["github"] });

    expect(plan.blocking).toBe(true);
    expect(plan.changes).toEqual([]);
    expect(plan.diagnostics).toHaveLength(1);
    expect(plan.diagnostics[0]).toMatchObject({
      code: "CONFLICT",
      severity: "error",
      harnessId: "fake-codex",
    });
    expect(plan.diagnostics[0]?.message).toContain("Fake Claude");
    expect(plan.diagnostics[0]?.message).toContain("Fake Codex");
    expect(plan.diagnostics[0]?.message).toContain("transport.args");
    expect(plan.diagnostics[0]?.message).toContain(
      "transport.env.GITHUB_TOKEN",
    );
    expect(plan.diagnostics[0]?.message).toContain("••••");
    expect(plan.diagnostics[0]?.message).not.toContain(secretA);
    expect(plan.diagnostics[0]?.message).not.toContain(secretB);

    await expect(ctx.applyEngine.apply(plan)).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("detects secret-only conflicts even when both secrets share the same suffix", async () => {
    const secretA = "sk-firstSecretValue9999";
    const secretB = "sk-secondSecretValue9999";

    const ctx = await setupHarness({
      ".fake-claude/mcp.json": JSON.stringify({
        servers: {
          openai: {
            transport: {
              type: "stdio",
              command: "npx",
              args: ["openai-mcp"],
              env: { OPENAI_API_KEY: secretA },
            },
          },
        },
      }),
      ".fake-codex/mcp.json": JSON.stringify({
        servers: {
          openai: {
            enabled: true,
            transport: {
              type: "stdio",
              command: "npx",
              args: ["openai-mcp"],
              env: { OPENAI_API_KEY: secretB },
            },
          },
        },
      }),
    });
    cleanups.push(ctx.sandbox.cleanup);

    const plan = await ctx.mcpService.planImport({ names: ["openai"] });
    expect(plan.blocking).toBe(true);
    expect(plan.diagnostics[0]).toMatchObject({
      code: "CONFLICT",
      severity: "error",
      field: "transport.env",
    });
    expect(plan.diagnostics[0]?.message).not.toContain(secretA);
    expect(plan.diagnostics[0]?.message).not.toContain(secretB);
  });

  it("removes a server from one harness while keeping others and registry, vs removing from all and registry", async () => {
    const ctx = await setupHarness();
    cleanups.push(ctx.sandbox.cleanup);

    const server: McpServer = {
      name: "filesystem",
      transport: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
        env: {},
      },
    };

    await ctx.applyEngine.apply(
      await ctx.mcpService.planUpsert({
        server,
        targets: {
          "fake-claude": { enabled: true },
          "fake-codex": { enabled: true },
        },
      }),
    );

    // 1. Remove from one harness only.
    const removeOnePlan = await ctx.mcpService.planRemove({
      name: "filesystem",
      harnesses: ["fake-codex"],
    });
    expect(removeOnePlan.blocking).toBe(false);
    expect(removeOnePlan.operations).toEqual([
      {
        kind: "mcp.remove",
        summary: "Remove server 'filesystem' from Fake Codex",
        harnessId: "fake-codex",
        subject: "filesystem",
      },
    ]);

    await ctx.applyEngine.apply(removeOnePlan);

    expect(await ctx.listFromAdapter(ctx.codex)).toEqual([]);
    expect(await ctx.listFromAdapter(ctx.claude)).toHaveLength(1);
    const regAfterOne = await ctx.readRegistryNow();
    expect(regAfterOne.mcpServers.filesystem?.targets).toEqual({
      "fake-claude": { enabled: true },
    });

    // 2. Remove without harnesses -> removes from every harness AND from the registry.
    const removeAllPlan = await ctx.mcpService.planRemove({
      name: "filesystem",
    });
    expect(removeAllPlan.blocking).toBe(false);
    expect(removeAllPlan.operations).toEqual([
      {
        kind: "mcp.remove",
        summary: "Remove server 'filesystem' from Fake Claude",
        harnessId: "fake-claude",
        subject: "filesystem",
      },
      {
        kind: "mcp.remove",
        summary: "Remove server 'filesystem' from registry",
        subject: "filesystem",
      },
    ]);

    await ctx.applyEngine.apply(removeAllPlan);

    expect(await ctx.listFromAdapter(ctx.claude)).toEqual([]);
    expect(await ctx.listFromAdapter(ctx.codex)).toEqual([]);
    expect((await ctx.readRegistryNow()).mcpServers).toEqual({});
  });

  it("validates new names, transports, unknown harnesses, and propagates redacted adapter diagnostics", async () => {
    const leakedSecret = "ghp_adapterEchoedSecret8888";
    const noisyAdapter = createTestMcpAdapter({
      id: "noisy-harness",
      displayName: "Noisy Harness",
      configDirName: ".noisy",
      disableInPlace: true,
      transports: ["stdio"],
      extraUpsertDiagnostics: (server) => [
        {
          code: "MCP_FIELD_UNSUPPORTED",
          severity: "warning",
          message: `Ignored field for "${server.name}" with value ${leakedSecret}`,
          harnessId: "noisy-harness",
          field: "transport.cwd",
        },
      ],
    });

    const ctx = await setupHarness(
      {
        ".noisy/mcp.json": JSON.stringify({
          servers: {
            "legacy.server": {
              enabled: true,
              transport: {
                type: "stdio",
                command: "node",
                args: ["legacy.js"],
                env: {},
              },
            },
          },
        }),
      },
      [noisyAdapter],
    );
    cleanups.push(ctx.sandbox.cleanup);

    // Invalid new name -> VALIDATION.
    await expect(
      ctx.mcpService.planUpsert({
        server: {
          name: "invalid.new.name",
          transport: { type: "stdio", command: "npx", args: [], env: {} },
        },
        targets: { "noisy-harness": { enabled: true } },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // Whitespace-only command -> VALIDATION.
    await expect(
      ctx.mcpService.planUpsert({
        server: {
          name: "valid_name",
          transport: { type: "stdio", command: "   ", args: [], env: {} },
        },
        targets: { "noisy-harness": { enabled: true } },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // Unknown target harness -> NOT_FOUND.
    await expect(
      ctx.mcpService.planUpsert({
        server: {
          name: "valid_name",
          transport: { type: "stdio", command: "npx", args: [], env: {} },
        },
        targets: { "unknown-harness": { enabled: true } },
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Unsupported transport for harness -> blocking diagnostic.
    const unsupportedPlan = await ctx.mcpService.planUpsert({
      server: {
        name: "remote_http",
        transport: {
          type: "http",
          url: "https://mcp.example.com",
          headers: {},
        },
      },
      targets: { "noisy-harness": { enabled: true } },
    });
    expect(unsupportedPlan.blocking).toBe(true);
    expect(unsupportedPlan.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "MCP_TRANSPORT_UNSUPPORTED",
          severity: "error",
          harnessId: "noisy-harness",
        }),
      ]),
    );

    // Existing legacy name can still be updated, and adapter diagnostics are propagated & redacted.
    const legacyPlan = await ctx.mcpService.planUpsert({
      server: {
        name: "legacy.server",
        transport: {
          type: "stdio",
          command: "node",
          args: ["legacy-v2.js"],
          env: { API_TOKEN: leakedSecret },
          cwd: "/workspace",
        },
      },
      targets: { "noisy-harness": { enabled: true } },
    });
    expect(legacyPlan.blocking).toBe(false);
    expect(legacyPlan.diagnostics).toEqual([
      expect.objectContaining({
        code: "MCP_FIELD_UNSUPPORTED",
        severity: "warning",
        harnessId: "noisy-harness",
        field: "transport.cwd",
      }),
    ]);
    expect(legacyPlan.diagnostics[0]?.message).not.toContain(leakedSecret);
    expect(legacyPlan.diagnostics[0]?.message).toContain("••••");
  });

  it("handles toggle on disableInPlace managed servers, idempotent disable, and unknown harness errors", async () => {
    const ctx = await setupHarness();
    cleanups.push(ctx.sandbox.cleanup);

    const server: McpServer = {
      name: "docs",
      transport: {
        type: "stdio",
        command: "npx",
        args: ["-y", "docs-mcp"],
        env: {},
      },
    };

    await ctx.applyEngine.apply(
      await ctx.mcpService.planUpsert({
        server,
        targets: {
          "fake-codex": { enabled: true },
          "fake-claude": { enabled: false },
        },
      }),
    );

    // Toggle off managed server in disableInPlace=true harness -> updates harness + registry.
    const disableCodex = await ctx.mcpService.planToggle({
      name: "docs",
      harnessId: "fake-codex",
      enabled: false,
    });
    expect(disableCodex.blocking).toBe(false);
    await ctx.applyEngine.apply(disableCodex);

    const codexList = await ctx.listFromAdapter(ctx.codex);
    expect(codexList).toHaveLength(1);
    expect(codexList[0]?.enabled).toBe(false);
    expect(
      (await ctx.readRegistryNow()).mcpServers.docs?.targets["fake-codex"],
    ).toEqual({ enabled: false });

    // Idempotent disable on already-disabled non-disableInPlace managed server produces no changes.
    const repeatDisable = await ctx.mcpService.planToggle({
      name: "docs",
      harnessId: "fake-claude",
      enabled: false,
    });
    expect(repeatDisable.blocking).toBe(false);
    expect(repeatDisable.changes).toEqual([]);

    // Unknown harness in planToggle and planRemove -> NOT_FOUND.
    await expect(
      ctx.mcpService.planToggle({
        name: "docs",
        harnessId: "missing-harness",
        enabled: true,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      ctx.mcpService.planRemove({
        name: "docs",
        harnesses: ["missing-harness"],
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("handles HTTP import conflicts, missing/already-managed imports, transport-switch keep error, unmanaged remove, and adapter arrays", async () => {
    const tokenA = "Bearer sk-httpSecretAlpha123456";
    const tokenB = "Bearer sk-httpSecretBravo654321";

    const ctx = await setupHarness({
      ".fake-claude/mcp.json": JSON.stringify({
        servers: {
          remote_api: {
            transport: {
              type: "http",
              url: "https://a.example.com/mcp",
              headers: { Authorization: tokenA },
              bearerTokenEnvVar: "TOKEN_A",
            },
          },
          unmanaged_solo: {
            transport: {
              type: "stdio",
              command: "node",
              args: ["solo.js"],
              env: {},
            },
          },
        },
      }),
      ".fake-codex/mcp.json": JSON.stringify({
        servers: {
          remote_api: {
            enabled: true,
            transport: {
              type: "http",
              url: "https://b.example.com/mcp",
              headers: { Authorization: tokenB },
              bearerTokenEnvVar: "TOKEN_B",
            },
          },
        },
      }),
    });
    cleanups.push(ctx.sandbox.cleanup);

    // Also verify createMcpService accepts a plain HarnessAdapter[] array.
    const arrayService = createMcpService({
      env: ctx.env,
      adapters: [ctx.claude, ctx.codex],
      registry: ctx.registry,
      planStore: ctx.planStore,
    });

    // HTTP conflict reports redacted differences and does not leak secrets.
    const conflictPlan = await arrayService.planImport({
      names: ["remote_api"],
    });
    expect(conflictPlan.blocking).toBe(true);
    expect(conflictPlan.changes).toEqual([]);
    expect(conflictPlan.diagnostics[0]).toMatchObject({
      code: "CONFLICT",
      severity: "error",
    });
    expect(conflictPlan.diagnostics[0]?.message).toContain("transport.url");
    expect(conflictPlan.diagnostics[0]?.message).toContain(
      "transport.headers.Authorization",
    );
    expect(conflictPlan.diagnostics[0]?.message).toContain(
      "transport.bearerTokenEnvVar",
    );
    expect(conflictPlan.diagnostics[0]?.message).not.toContain(tokenA);
    expect(conflictPlan.diagnostics[0]?.message).not.toContain(tokenB);

    // Missing server in planImport -> blocking NOT_FOUND diagnostic.
    const missingPlan = await arrayService.planImport({
      names: ["does_not_exist"],
    });
    expect(missingPlan.blocking).toBe(true);
    expect(missingPlan.diagnostics[0]).toMatchObject({
      code: "NOT_FOUND",
      severity: "error",
    });

    // Import unmanaged_solo, then re-import -> non-blocking MCP_ALREADY_MANAGED info diagnostic.
    const importSolo = await arrayService.planImport({
      names: ["unmanaged_solo"],
    });
    expect(importSolo.blocking).toBe(false);
    await ctx.applyEngine.apply(importSolo);

    const reimportSolo = await arrayService.planImport({
      names: ["unmanaged_solo"],
    });
    expect(reimportSolo.blocking).toBe(false);
    expect(reimportSolo.changes).toEqual([]);
    expect(reimportSolo.diagnostics).toEqual([
      expect.objectContaining({
        code: "MCP_ALREADY_MANAGED",
        severity: "info",
      }),
    ]);

    // Switching transport from stdio to http with { keep: true } fails with VALIDATION.
    await expect(
      arrayService.planUpsert({
        server: {
          name: "unmanaged_solo",
          transport: {
            type: "http",
            url: "https://example.com/mcp",
            headers: { Authorization: { keep: true } },
          },
        },
        targets: { "fake-claude": { enabled: true } },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    // Removing an unmanaged server deletes it from harnesses without touching registry.json.
    const removeUnmanaged = await arrayService.planRemove({
      name: "remote_api",
    });
    expect(removeUnmanaged.blocking).toBe(false);
    expect(
      removeUnmanaged.changes.some((c) => c.path === ctx.registry.path),
    ).toBe(false);
    await ctx.applyEngine.apply(removeUnmanaged);
    expect(
      (await ctx.listFromAdapter(ctx.claude)).some(
        (p) => p.name === "remote_api",
      ),
    ).toBe(false);
    expect(
      (await ctx.listFromAdapter(ctx.codex)).some(
        (p) => p.name === "remote_api",
      ),
    ).toBe(false);
  });
});
