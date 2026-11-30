import {
  type McpServer,
  mcpPresenceSchema,
  type SecretValue,
} from "@agent-hub/contracts";
import { describe, expect, test } from "vitest";
import {
  CLAUDE_CODE_ID,
  formatClaudeSecretValue,
  fromClaudeMcpEntry,
  parseClaudeSecretValue,
  toClaudeMcpEntry,
} from "../src/index.js";

const FAKE_MCP_FILE = "/virtual/home/.claude.json";

describe("Claude Code secret value mapping", () => {
  test.each<{
    label: string;
    native: string;
    canonical: SecretValue;
  }>([
    {
      label: "literal string",
      native: "plain-value",
      canonical: "plain-value",
    },
    {
      label: "whole-string env reference",
      native: `\${API_KEY}`,
      canonical: { fromEnv: "API_KEY" },
    },
    {
      label: "underscore-prefixed env reference",
      native: `\${_INTERNAL_TOKEN_2}`,
      canonical: { fromEnv: "_INTERNAL_TOKEN_2" },
    },
    {
      label: "default-value syntax stays literal",
      native: `\${API_KEY:-fallback}`,
      canonical: `\${API_KEY:-fallback}`,
    },
    {
      label: "embedded env var stays literal",
      native: `prefix-\${API_KEY}-suffix`,
      canonical: `prefix-\${API_KEY}-suffix`,
    },
    {
      label: "multiple env vars stay literal",
      native: `\${HOST}:\${PORT}`,
      canonical: `\${HOST}:\${PORT}`,
    },
  ])("translates $label both ways", ({ native, canonical }) => {
    expect(parseClaudeSecretValue(native)).toEqual(canonical);
    expect(formatClaudeSecretValue(canonical)).toBe(native);
  });
});

describe("harness-formats.md §3 full MCP translation table", () => {
  test.each<{
    label: string;
    canonical: McpServer;
    native: Record<string, unknown>;
  }>([
    {
      label: "stdio minimal (empty args and env)",
      canonical: {
        name: "minimal-stdio",
        transport: {
          type: "stdio",
          command: "my-mcp",
          args: [],
          env: {},
        },
      },
      native: {
        type: "stdio",
        command: "my-mcp",
      },
    },
    {
      label: "stdio with args and literal env",
      canonical: {
        name: "literal-env",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@example/mcp-server"],
          env: {
            LOG_LEVEL: "info",
            HOST: "127.0.0.1",
          },
        },
      },
      native: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@example/mcp-server"],
        env: {
          LOG_LEVEL: "info",
          HOST: "127.0.0.1",
        },
      },
    },
    {
      label: "stdio with env[K] = { fromEnv: K } (same name)",
      canonical: {
        name: "same-env-ref",
        transport: {
          type: "stdio",
          command: "node",
          args: ["./server.js"],
          env: {
            GITHUB_TOKEN: { fromEnv: "GITHUB_TOKEN" },
          },
        },
      },
      native: {
        type: "stdio",
        command: "node",
        args: ["./server.js"],
        env: {
          GITHUB_TOKEN: `\${GITHUB_TOKEN}`,
        },
      },
    },
    {
      label: "stdio with env[K] = { fromEnv: OTHER } (renamed env var)",
      canonical: {
        name: "renamed-env-ref",
        transport: {
          type: "stdio",
          command: "node",
          args: ["./server.js"],
          env: {
            DB_PASSWORD: { fromEnv: "LOCAL_PG_PASS" },
            LITERAL_FLAG: "1",
          },
        },
      },
      native: {
        type: "stdio",
        command: "node",
        args: ["./server.js"],
        env: {
          DB_PASSWORD: `\${LOCAL_PG_PASS}`,
          LITERAL_FLAG: "1",
        },
      },
    },
    {
      label: "http minimal (empty headers, no bearer token)",
      canonical: {
        name: "minimal-http",
        transport: {
          type: "http",
          url: "https://mcp.example.test/api",
          headers: {},
        },
      },
      native: {
        type: "http",
        url: "https://mcp.example.test/api",
      },
    },
    {
      label: "http with literal headers",
      canonical: {
        name: "http-literal-headers",
        transport: {
          type: "http",
          url: "https://mcp.example.test/api",
          headers: {
            "X-Workspace": "agent-hub",
            Authorization: "Bearer literal-demo-token",
          },
        },
      },
      native: {
        type: "http",
        url: "https://mcp.example.test/api",
        headers: {
          "X-Workspace": "agent-hub",
          Authorization: "Bearer literal-demo-token",
        },
      },
    },
    {
      label: "http with headers[H] = { fromEnv: V }",
      canonical: {
        name: "http-env-headers",
        transport: {
          type: "http",
          url: "https://mcp.example.test/api",
          headers: {
            "X-Api-Key": { fromEnv: "MCP_API_KEY" },
            "X-Tenant": { fromEnv: "TENANT_ID" },
            Authorization: { fromEnv: "RAW_AUTH_HEADER" },
          },
        },
      },
      native: {
        type: "http",
        url: "https://mcp.example.test/api",
        headers: {
          "X-Api-Key": `\${MCP_API_KEY}`,
          "X-Tenant": `\${TENANT_ID}`,
          Authorization: `\${RAW_AUTH_HEADER}`,
        },
      },
    },
    {
      label: "http with bearerTokenEnvVar and mixed headers",
      canonical: {
        name: "http-bearer-env",
        transport: {
          type: "http",
          url: "https://mcp.example.test/context7",
          headers: {
            "X-Workspace": "agent-hub-demo",
            "X-Tenant-Id": { fromEnv: "TENANT_ID" },
          },
          bearerTokenEnvVar: "CONTEXT7_API_KEY",
        },
      },
      native: {
        type: "http",
        url: "https://mcp.example.test/context7",
        headers: {
          Authorization: `Bearer \${CONTEXT7_API_KEY}`,
          "X-Workspace": "agent-hub-demo",
          "X-Tenant-Id": `\${TENANT_ID}`,
        },
      },
    },
  ])(
    "round-trips $label (canonical -> native -> canonical)",
    ({ canonical, native }) => {
      const { entry, diagnostics } = toClaudeMcpEntry(
        canonical,
        undefined,
        FAKE_MCP_FILE,
      );
      expect(diagnostics).toEqual([]);
      expect(entry).toEqual(native);

      const presence = fromClaudeMcpEntry(canonical.name, entry, FAKE_MCP_FILE);
      expect(presence).not.toBeNull();
      const parsed = mcpPresenceSchema.parse(presence);
      expect(parsed).toEqual({
        harnessId: CLAUDE_CODE_ID,
        name: canonical.name,
        enabled: true,
        server: canonical,
        nativeExtras: {},
        file: FAKE_MCP_FILE,
        diagnostics: [],
      });
    },
  );
});

describe("Claude Code native quirks and extras", () => {
  test("interprets omitted type as stdio", () => {
    const presence = fromClaudeMcpEntry(
      "implicit-stdio",
      {
        command: "npx",
        args: ["-y", "demo-mcp"],
        env: { TOKEN: `\${DEMO_TOKEN}` },
      },
      FAKE_MCP_FILE,
    );
    expect(mcpPresenceSchema.parse(presence)).toEqual({
      harnessId: CLAUDE_CODE_ID,
      name: "implicit-stdio",
      enabled: true,
      server: {
        name: "implicit-stdio",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "demo-mcp"],
          env: { TOKEN: { fromEnv: "DEMO_TOKEN" } },
        },
      },
      nativeExtras: {},
      file: FAKE_MCP_FILE,
      diagnostics: [],
    });
  });

  test("maps streamable-http alias to canonical http", () => {
    const presence = fromClaudeMcpEntry(
      "alias-http",
      {
        type: "streamable-http",
        url: "https://mcp.example.test/streamable",
        headers: { authorization: `Bearer \${STREAM_TOKEN}` },
      },
      FAKE_MCP_FILE,
    );
    expect(mcpPresenceSchema.parse(presence)).toEqual({
      harnessId: CLAUDE_CODE_ID,
      name: "alias-http",
      enabled: true,
      server: {
        name: "alias-http",
        transport: {
          type: "http",
          url: "https://mcp.example.test/streamable",
          headers: {},
          bearerTokenEnvVar: "STREAM_TOKEN",
        },
      },
      nativeExtras: {},
      file: FAKE_MCP_FILE,
      diagnostics: [],
    });
  });

  test("extracts and preserves unmodeled nativeExtras on merge", () => {
    const existing = {
      type: "http",
      url: "https://old.example.test/mcp",
      headers: {
        Authorization: `Bearer \${OLD_TOKEN}`,
        "X-Removed": "gone",
      },
      timeout: 30000,
      alwaysLoad: true,
      headersHelper: "/usr/local/bin/mcp-headers",
      oauth: {
        clientId: "demo-client",
        callbackPort: 4545,
        scopes: ["read"],
      },
      customFutureField: { nested: [1, 2, 3] },
    };

    const parsedBefore = fromClaudeMcpEntry("rich", existing, FAKE_MCP_FILE);
    expect(parsedBefore?.nativeExtras).toEqual({
      timeout: 30000,
      alwaysLoad: true,
      headersHelper: "/usr/local/bin/mcp-headers",
      oauth: {
        clientId: "demo-client",
        callbackPort: 4545,
        scopes: ["read"],
      },
      customFutureField: { nested: [1, 2, 3] },
    });

    const updated: McpServer = {
      name: "rich",
      transport: {
        type: "http",
        url: "https://new.example.test/mcp",
        headers: { "X-New": "kept" },
        bearerTokenEnvVar: "NEW_TOKEN",
      },
    };

    const { entry, diagnostics } = toClaudeMcpEntry(
      updated,
      existing,
      FAKE_MCP_FILE,
    );
    expect(diagnostics).toEqual([]);
    expect(entry).toEqual({
      type: "http",
      url: "https://new.example.test/mcp",
      headers: {
        Authorization: `Bearer \${NEW_TOKEN}`,
        "X-New": "kept",
      },
      timeout: 30000,
      alwaysLoad: true,
      headersHelper: "/usr/local/bin/mcp-headers",
      oauth: {
        clientId: "demo-client",
        callbackPort: 4545,
        scopes: ["read"],
      },
      customFutureField: { nested: [1, 2, 3] },
    });
  });

  test("drops previous transport fields while preserving nativeExtras when switching transport", () => {
    const existing = {
      type: "stdio",
      command: "npx",
      args: ["-y", "old"],
      env: { OLD: "1" },
      timeout: 15000,
    };

    const { entry } = toClaudeMcpEntry(
      {
        name: "migrated",
        transport: {
          type: "http",
          url: "https://mcp.example.test/v2",
          headers: {},
        },
      },
      existing,
      FAKE_MCP_FILE,
    );

    expect(entry).toEqual({
      type: "http",
      url: "https://mcp.example.test/v2",
      timeout: 15000,
    });
  });

  test("omits stdio cwd and emits warning MCP_FIELD_UNSUPPORTED", () => {
    const { entry, diagnostics } = toClaudeMcpEntry(
      {
        name: "with-cwd",
        transport: {
          type: "stdio",
          command: "node",
          args: ["./index.js"],
          env: {},
          cwd: "/Users/demo/project",
        },
      },
      undefined,
      FAKE_MCP_FILE,
    );

    expect(entry).toEqual({
      type: "stdio",
      command: "node",
      args: ["./index.js"],
    });
    expect(diagnostics).toEqual([
      {
        code: "MCP_FIELD_UNSUPPORTED",
        severity: "warning",
        message: expect.stringContaining("cwd"),
        harnessId: CLAUDE_CODE_ID,
        path: FAKE_MCP_FILE,
        field: "transport.cwd",
      },
    ]);
  });

  test.each([
    { type: "sse", url: "https://legacy.example.test/sse" },
    { type: "ws", url: "wss://realtime.example.test/ws" },
  ])(
    "maps unsupported $type transport to read-only presence with MCP_TRANSPORT_UNSUPPORTED",
    ({ type, url }) => {
      const presence = fromClaudeMcpEntry(
        `srv-${type}`,
        {
          type,
          url,
          headers: { Authorization: `Bearer \${LEGACY_TOKEN}` },
          timeout: 10000,
        },
        FAKE_MCP_FILE,
      );

      expect(presence).not.toBeNull();
      const parsed = mcpPresenceSchema.parse(presence);
      expect(parsed).toEqual({
        harnessId: CLAUDE_CODE_ID,
        name: `srv-${type}`,
        enabled: true,
        server: {
          name: `srv-${type}`,
          transport: {
            type: "http",
            url,
            headers: {},
            bearerTokenEnvVar: "LEGACY_TOKEN",
          },
        },
        nativeExtras: {
          type,
          timeout: 10000,
        },
        file: FAKE_MCP_FILE,
        diagnostics: [
          {
            code: "MCP_TRANSPORT_UNSUPPORTED",
            severity: "warning",
            message: expect.stringContaining(type),
            harnessId: CLAUDE_CODE_ID,
            path: FAKE_MCP_FILE,
            field: "transport.type",
          },
        ],
      });
    },
  );
});
