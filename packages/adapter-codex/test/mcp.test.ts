import { join } from "node:path";
import { parseToml, type TomlTable } from "@agent-hub/config-io";
import type { McpServer } from "@agent-hub/contracts";
import { createAdapterContext, createEnvironment } from "@agent-hub/core";
import { runAdapterContractSuite } from "@agent-hub/core/testing";
import {
  createSandbox,
  emptyHome,
  populatedHome,
  type SandboxFixture,
  withComments,
} from "@agent-hub/testkit";
import { afterEach, describe, expect, test } from "vitest";
import { createCodexAdapter } from "../src/index.js";

runAdapterContractSuite(createCodexAdapter, { emptyHome, populatedHome });

const config = ".codex/config.toml";
const adapter = createCodexAdapter();
const cleanups: (() => Promise<void>)[] = [];

test.each([
  [undefined, "/virtual/sandbox/.codex"],
  ["custom-codex", "/virtual/sandbox/custom-codex"],
])("resolves sandbox paths with CODEX_HOME=%s", (codexHome, configRoot) => {
  const env = createEnvironment({
    home: "/virtual/sandbox",
    env: codexHome === undefined ? {} : { CODEX_HOME: codexHome },
  });

  expect(adapter.resolvePaths(env)).toMatchObject({
    configRoot,
    files: { config: join(configRoot, "config.toml") },
  });
});

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function setup(fixture: SandboxFixture = emptyHome) {
  const box = await createSandbox(fixture);
  cleanups.push(box.cleanup);
  const env = createEnvironment({
    home: box.home,
    env: box.envVars,
  });
  const ctx = createAdapterContext(env, adapter);
  return {
    box,
    ctx,
    read: async () => (await ctx.fs.readText(ctx.paths.files.config)) ?? "",
  };
}

function configFixture(text: string): SandboxFixture {
  return { ...emptyHome, files: { [config]: text } };
}

function nativeServer(text: string, name: string) {
  const parsed = parseToml(text);
  if ("code" in parsed) throw new Error(parsed.message);
  return (parsed.value.mcp_servers as TomlTable)[name];
}

const stdio: McpServer = {
  name: "local",
  transport: {
    type: "stdio",
    command: "node",
    args: ["./mcp.js"],
    cwd: "/tmp/example",
    env: {
      LOG_LEVEL: "debug",
      LABEL: `\${LITERAL_TEXT}`,
      MCP_REGION: { fromEnv: "MCP_REGION" },
    },
  },
};

const http: McpServer = {
  name: "remote",
  transport: {
    type: "http",
    url: "https://example.test/mcp",
    headers: {
      "X-Workspace": "agent-hub",
      "X.Tenant": { fromEnv: "MCP_TENANT" },
    },
    bearerTokenEnvVar: "EXAMPLE_BEARER_TOKEN",
  },
};

describe("Codex MCP translation", () => {
  test.each([
    {
      server: stdio,
      native: {
        command: "node",
        args: ["./mcp.js"],
        cwd: "/tmp/example",
        env: { LOG_LEVEL: "debug", LABEL: `\${LITERAL_TEXT}` },
        env_vars: ["MCP_REGION"],
      },
    },
    {
      server: http,
      native: {
        url: "https://example.test/mcp",
        http_headers: { "X-Workspace": "agent-hub" },
        env_http_headers: { "X.Tenant": "MCP_TENANT" },
        bearer_token_env_var: "EXAMPLE_BEARER_TOKEN",
      },
    },
  ])("round-trips $server.transport.type", async ({ server, native }) => {
    const { ctx, read } = await setup();
    expect(
      await adapter.mcp.planUpsert(ctx, server, { enabled: true }),
    ).toEqual([]);
    expect(nativeServer(await read(), server.name)).toEqual(native);
    expect(await adapter.mcp.list(ctx)).toEqual([
      {
        file: ctx.paths.files.config,
        harnessId: "codex",
        enabled: true,
        name: server.name,
        server,
        nativeExtras: {},
        diagnostics: [],
      },
    ]);
  });

  test.each([
    {
      original:
        "[mcp_servers.x]\ncommand = \"node\"\n\n[mcp_servers.x.env]\n  LEVEL  =  'debug' # keep this\n",
      expected:
        '[mcp_servers.x]\ncommand = "node"\n\n[mcp_servers.x.env]\n  LEVEL  =  "info" # keep this\n',
    },
    {
      original:
        "[mcp_servers]\nx = { command = \"node\", env = { LEVEL  =  'debug' }, required = true } # keep this\n",
      expected:
        '[mcp_servers]\nx = { command = "node", env = { LEVEL  =  "info" }, required = true } # keep this\n',
    },
  ])(
    "edits a literal in its existing table format",
    async ({ original, expected }) => {
      const { ctx, read } = await setup(configFixture(original));
      const [existing] = await adapter.mcp.list(ctx);
      expect(existing.server.transport).toEqual({
        type: "stdio",
        command: "node",
        args: [],
        env: { LEVEL: "debug" },
      });
      expect(
        await adapter.mcp.planUpsert(
          ctx,
          {
            name: "x",
            transport: {
              type: "stdio",
              command: "node",
              args: [],
              env: { LEVEL: "info" },
            },
          },
          { enabled: true },
        ),
      ).toEqual([]);
      expect(await read()).toBe(expected);
    },
  );

  test("preserves advanced stdio options, including the native forms of env_vars", async () => {
    const text = `[mcp_servers.local]
command = 'node'
env_vars = [ "REGION", "REGION", { name = "LANG", source = "local" }, { name = "RUNTIME", source = "remote" } ]
required = true # keep
disabled_tools = ["example"]
[mcp_servers.local.tools.example]
approval_mode = "prompt"
`;
    const { ctx, read } = await setup(configFixture(text));
    const [entry] = await adapter.mcp.list(ctx);
    expect(entry.nativeExtras).toEqual({
      required: true,
      disabled_tools: ["example"],
      tools: { example: { approval_mode: "prompt" } },
      env_vars: [
        { name: "LANG", source: "local" },
        { name: "RUNTIME", source: "remote" },
      ],
    });
    expect(entry.server.transport).toMatchObject({
      env: { REGION: { fromEnv: "REGION" }, LANG: { fromEnv: "LANG" } },
    });
    const transport = entry.server.transport;
    if (transport.type !== "stdio") throw new Error("Expected stdio");
    expect(
      await adapter.mcp.planUpsert(
        ctx,
        {
          ...entry.server,
          transport: { ...transport, command: "bun" },
        },
        { enabled: true },
      ),
    ).toEqual([]);
    expect(await read()).toBe(
      text.replace("command = 'node'", 'command = "bun"'),
    );
  });

  test("replaces modeled values and keeps HTTP native options", async () => {
    const text = `[mcp_servers.remote]
url = "https://example.test/old"
bearer_token_env_var = "OLD_ENV_REFERENCE"
http_headers = { "X-Workspace" = "old", "X-Remove" = "obsolete" }
startup_timeout_sec = 10
enabled_tools = ["example"]
[mcp_servers.remote.oauth]
scopes = ["read"]
`;
    const { ctx, read } = await setup(configFixture(text));
    expect(await adapter.mcp.planUpsert(ctx, http, { enabled: true })).toEqual(
      [],
    );
    const [entry] = await adapter.mcp.list(ctx);
    expect(entry.server).toEqual(http);
    expect(entry.nativeExtras).toEqual({
      startup_timeout_sec: 10,
      enabled_tools: ["example"],
      oauth: { scopes: ["read"] },
    });
    expect(await read()).toContain(
      text.slice(
        text.indexOf("startup_timeout_sec"),
        text.indexOf("enabled_tools"),
      ),
    );
    expect(await read()).toContain(
      '[mcp_servers.remote.oauth]\nscopes = ["read"]\n',
    );
  });

  test("removes old managed fields when changing transport", async () => {
    const { ctx, read } = await setup();
    expect(
      await adapter.mcp.planUpsert(ctx, stdio, { enabled: false }),
    ).toEqual([]);
    expect(nativeServer(await read(), stdio.name)).toMatchObject({
      enabled: false,
    });
    const server = { ...http, name: stdio.name };
    expect(
      await adapter.mcp.planUpsert(ctx, server, { enabled: true }),
    ).toEqual([]);
    expect(nativeServer(await read(), server.name)).toEqual({
      url: "https://example.test/mcp",
      http_headers: { "X-Workspace": "agent-hub" },
      env_http_headers: { "X.Tenant": "MCP_TENANT" },
      bearer_token_env_var: "EXAMPLE_BEARER_TOKEN",
      enabled: true,
    });
    expect((await adapter.mcp.list(ctx))[0].server).toEqual(server);
  });

  test("rejects a renamed environment reference without changing the plan", async () => {
    const { ctx, read } = await setup(withComments);
    const before = await read();
    const diagnostics = await adapter.mcp.planUpsert(
      ctx,
      {
        name: "alpha",
        transport: {
          type: "stdio",
          args: [],
          command: "node",
          env: { APP_REGION: { fromEnv: "OTHER_REGION" } },
        },
      },
      { enabled: false },
    );
    expect(diagnostics).toMatchObject([
      {
        code: "MCP_FIELD_UNSUPPORTED",
        severity: "error",
        field: "env.APP_REGION",
      },
    ]);
    expect(await read()).toBe(before);
    expect(await ctx.fs.changes()).toEqual([]);
  });
});

describe("Codex MCP range edits", () => {
  test.each([withComments, populatedHome])(
    "changes only the target table in $name",
    async (fixture) => {
      const { box, ctx, read } = await setup(fixture);
      const before = await box.read(config);
      const name = "example_added";
      const server: McpServer = {
        name,
        transport: { type: "stdio", command: "example-mcp", args: [], env: {} },
      };
      const table = `[mcp_servers.${name}]\ncommand = "example-mcp"\n`;

      expect(
        await adapter.mcp.planUpsert(ctx, server, { enabled: true }),
      ).toEqual([]);
      expect(await read()).toBe(before + table);
      expect(await adapter.mcp.planSetEnabled(ctx, name, true)).toEqual([]);
      expect(await read()).toBe(before + table);
      expect(await adapter.mcp.planSetEnabled(ctx, name, false)).toEqual([]);
      expect(await read()).toBe(`${before}${table}enabled = false\n`);
      const disabled = await ctx.fs.changes();
      expect(await adapter.mcp.planSetEnabled(ctx, name, false)).toEqual([]);
      expect(await ctx.fs.changes()).toEqual(disabled);
      expect(await adapter.mcp.planSetEnabled(ctx, name, true)).toEqual([]);
      expect(await read()).toBe(`${before}${table}enabled = true\n`);
      expect(await adapter.mcp.planRemove(ctx, name)).toEqual([]);
      expect(await read()).toBe(before);
      expect(await ctx.fs.changes()).toEqual([]);
      expect(await box.read(config)).toBe(before);
    },
  );

  test("removes an existing table and its subtable while preserving standalone comments", async () => {
    const { ctx, read } = await setup(withComments);
    const before = await read();
    const section = before.slice(
      before.indexOf("[mcp_servers.beta]"),
      before.indexOf("# Commented-out legacy table"),
    );
    expect(await adapter.mcp.planRemove(ctx, "beta")).toEqual([]);
    expect(await read()).toBe(before.replace(section, "\n\n"));
  });

  test("permits existing quoted names and warns only about Codex runtime restrictions", async () => {
    const text = `mcp_servers = { 'a/b.v1' = { command = 'node' }, "bad name" = { command = 'node' } }
model = "example"
`;
    const { ctx, read } = await setup(configFixture(text));
    const [valid, invalid] = await adapter.mcp.list(ctx);
    expect(valid.diagnostics).toEqual([]);
    expect(invalid.diagnostics).toMatchObject([
      { code: "MCP_NAME_UNSUPPORTED", severity: "warning" },
    ]);
    expect(
      await adapter.mcp.planUpsert(ctx, valid.server, { enabled: false }),
    ).toEqual([]);
    expect(await read()).toBe(
      text.replace(
        "'a/b.v1' = { command",
        "'a/b.v1' = { enabled = false, command",
      ),
    );
    expect(await adapter.mcp.planSetEnabled(ctx, "bad name", false)).toEqual(
      [],
    );
    expect(nativeServer(await read(), "bad name")).toMatchObject({
      enabled: false,
    });
    expect(await adapter.mcp.planRemove(ctx, "bad name")).toEqual([]);
    const before = await read();
    expect(before).toContain('model = "example"');
    expect((await adapter.mcp.list(ctx)).map(({ name }) => name)).toEqual([
      "a/b.v1",
    ]);
    expect(
      await adapter.mcp.planUpsert(
        ctx,
        { ...valid.server, name: "new.name" },
        { enabled: true },
      ),
    ).toMatchObject([{ code: "VALIDATION", severity: "error" }]);
    expect(await read()).toBe(before);
  });

  test("adds required quoting when an existing server has only a subtable", async () => {
    const text = `[mcp_servers."nested.name".env]\nREGION = "test"\n`;
    const { ctx, read } = await setup(configFixture(text));
    expect(
      await adapter.mcp.planUpsert(
        ctx,
        {
          name: "nested.name",
          transport: {
            type: "stdio",
            command: "node",
            args: [],
            env: { REGION: "test" },
          },
        },
        { enabled: true },
      ),
    ).toEqual([]);
    expect(await read()).toContain(
      'mcp_servers."nested.name".command = "node"',
    );
    expect(nativeServer(await read(), "nested.name")).toEqual({
      command: "node",
      env: { REGION: "test" },
    });
  });

  test("reports invalid TOML without planning a partial write", async () => {
    const { ctx } = await setup(configFixture("[mcp_servers.unclosed\n"));
    await expect(adapter.mcp.list(ctx)).rejects.toMatchObject({
      code: "VALIDATION",
      diagnostics: [{ code: "TOML_INVALID" }],
    });
    expect(await adapter.mcp.planRemove(ctx, "unclosed")).toMatchObject([
      { code: "TOML_INVALID", severity: "error" },
    ]);
    expect(await ctx.fs.changes()).toEqual([]);
  });

  test("does not follow a config symlink to a protected file", async () => {
    const { ctx } = await setup({
      ...emptyHome,
      files: {
        ".codex/auth.json": "{}",
        [config]: { symlink: ".codex/auth.json" },
      },
    });
    await expect(adapter.mcp.list(ctx)).rejects.toMatchObject({
      code: "PATH_FORBIDDEN",
    });
    expect(
      await adapter.mcp.planUpsert(ctx, http, { enabled: true }),
    ).toMatchObject([{ code: "PATH_FORBIDDEN", severity: "error" }]);
    expect(await ctx.fs.changes()).toEqual([]);
  });

  test("uses CODEX_HOME while resolving writable and legacy skills independently", async () => {
    const alternateConfig = "custom-codex/config.toml";
    const { box, ctx } = await setup({
      ...emptyHome,
      env: { CODEX_HOME: "custom-codex" },
      files: {
        [config]: '[mcp_servers.default]\ncommand = "node"\n',
        [alternateConfig]: "# custom config\n",
      },
    });
    const binaryPath = join(box.home, "bin", "codex");
    const info = await adapter.detect({
      ...ctx.env,
      async which(bin) {
        expect(bin).toBe("codex");
        return binaryPath;
      },
      async exec(bin, args) {
        expect(bin).toBe(binaryPath);
        expect(args).toEqual(["--version"]);
        return { code: 0, stdout: "codex-cli 0.166.0\n", stderr: "" };
      },
    });
    expect(info).toMatchObject({
      installed: true,
      version: "0.166.0",
      binaryPath,
      configRoot: join(box.home, "custom-codex"),
    });
    expect(ctx.paths.skillsDir).toBe(join(box.home, ".agents", "skills"));
    expect(ctx.paths.extraSkillDirs).toEqual([
      { dir: join(box.home, "custom-codex", "skills"), readOnly: true },
    ]);
    expect(await adapter.mcp.list(ctx)).toEqual([]);
    expect(await adapter.mcp.planUpsert(ctx, http, { enabled: true })).toEqual(
      [],
    );
    expect(await ctx.fs.changes()).toMatchObject([
      { path: join(box.home, alternateConfig), harnessId: "codex" },
    ]);
    for (const name of [
      "auth.json",
      "history.jsonl",
      "log/example",
      "sessions/example",
      "rules/example",
      "state_5.sqlite-wal",
      "future.sqlite-shm",
      "memories-next/example",
      "skills/some-skill/SKILL.md",
    ]) {
      expect(() =>
        ctx.fs.writeText(join(info.configRoot, name), "blocked"),
      ).toThrow(expect.objectContaining({ code: "PATH_FORBIDDEN" }));
    }
  });
});
