import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type CatalogMcpServer,
  catalogMcpServerSchema,
  type ManagedMcpServer,
  MCP_NAME_RE,
  type McpPresence,
  type McpServer,
  type McpTransport,
  managedMcpServerSchema,
  mcpNameSchema,
  mcpPresenceSchema,
  mcpServerSchema,
  mcpTransportSchema,
  type SecretValue,
  secretValueSchema,
} from "./mcp.js";

const validStdioTransport: McpTransport = {
  type: "stdio",
  command: "npx",
  args: ["-y", "@modelcontextprotocol/server-filesystem"],
  env: {
    LOG_LEVEL: "info",
    API_KEY: { fromEnv: "EXAMPLE_API_KEY" },
  },
  cwd: "/workspace",
};

const validHttpTransport: McpTransport = {
  type: "http",
  url: "https://mcp.example.com/v1",
  headers: {
    "X-Custom": "value",
    Authorization: { fromEnv: "EXAMPLE_AUTH_HEADER" },
  },
  bearerTokenEnvVar: "EXAMPLE_BEARER_TOKEN",
};

const validServer: McpServer = {
  name: "filesystem",
  description: "Local filesystem MCP server",
  transport: validStdioTransport,
};

describe("MCP_NAME_RE & mcpNameSchema", () => {
  it.each([
    "a",
    "A",
    "filesystem",
    "My_Server-123",
    "_internal",
    "-dash",
    "a".repeat(64),
  ])("accepts valid MCP name: %s", (name) => {
    expect(MCP_NAME_RE.test(name)).toBe(true);
    expect(mcpNameSchema.safeParse(name).success).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["dot", "my.server"],
    ["space", "my server"],
    ["slash", "org/server"],
    ["colon", "ns:server"],
    ["too long (65 chars)", "a".repeat(65)],
  ])("rejects invalid MCP name (%s)", (_label, name) => {
    expect(MCP_NAME_RE.test(name)).toBe(false);
    expect(mcpNameSchema.safeParse(name).success).toBe(false);
  });
});

describe("secretValueSchema", () => {
  it.each([
    ["literal string", "placeholder-value"],
    ["empty literal string", ""],
    ["fromEnv reference", { fromEnv: "EXAMPLE_ENV_VAR" }],
  ])("accepts valid SecretValue (%s)", (_label, input) => {
    const result = secretValueSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<SecretValue>();
    }
  });

  it.each([
    ["empty fromEnv", { fromEnv: "" }],
    ["number", 123],
    ["null", null],
    ["missing fromEnv", { env: "FOO" }],
  ])("rejects invalid SecretValue (%s)", (_label, input) => {
    expect(secretValueSchema.safeParse(input).success).toBe(false);
  });
});

describe("mcpTransportSchema", () => {
  it.each([
    ["stdio full", validStdioTransport],
    [
      "stdio without cwd",
      { type: "stdio", command: "node", args: [], env: {} },
    ],
    ["http full", validHttpTransport],
    [
      "http with env interpolation url",
      {
        type: "http",
        url: ["https://", "$", "{MCP_HOST}/mcp"].join(""),
        headers: {},
      },
    ],
  ])("accepts valid McpTransport (%s)", (_label, input) => {
    const result = mcpTransportSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<McpTransport>();
    }
  });

  it.each([
    [
      "unsupported type sse",
      { type: "sse", url: "https://example.com", headers: {} },
    ],
    ["stdio empty command", { type: "stdio", command: "", args: [], env: {} }],
    ["stdio missing args", { type: "stdio", command: "npx", env: {} }],
    ["http empty url", { type: "http", url: "", headers: {} }],
    ["http missing headers", { type: "http", url: "https://example.com" }],
    [
      "http empty bearerTokenEnvVar",
      {
        type: "http",
        url: "https://example.com",
        headers: {},
        bearerTokenEnvVar: "",
      },
    ],
  ])("rejects invalid McpTransport (%s)", (_label, input) => {
    expect(mcpTransportSchema.safeParse(input).success).toBe(false);
  });
});

describe("mcpServerSchema", () => {
  it.each([
    ["full server", validServer],
    [
      "existing server with dot in name and no description",
      { name: "legacy.server", transport: validHttpTransport },
    ],
  ])("accepts valid McpServer (%s)", (_label, input) => {
    const result = mcpServerSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<McpServer>();
    }
  });

  it.each([
    ["empty name", { name: "", transport: validStdioTransport }],
    ["missing transport", { name: "fs" }],
  ])("rejects invalid McpServer (%s)", (_label, input) => {
    expect(mcpServerSchema.safeParse(input).success).toBe(false);
  });
});

describe("managedMcpServerSchema", () => {
  const validManaged: ManagedMcpServer = {
    ...validServer,
    targets: {
      "claude-code": { enabled: true },
      codex: { enabled: false },
    },
    createdAt: "2026-11-30T16:20:00Z",
    updatedAt: "2026-11-30T16:25:00Z",
  };

  it.each([
    ["with multiple targets", validManaged],
    ["with empty targets (unassigned)", { ...validManaged, targets: {} }],
    [
      "with single target",
      { ...validManaged, targets: { "claude-code": { enabled: true } } },
    ],
  ])("accepts valid ManagedMcpServer (%s)", (_label, input) => {
    const result = managedMcpServerSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<ManagedMcpServer>();
    }
  });

  it.each([
    [
      "empty target harness key",
      { ...validManaged, targets: { "": { enabled: true } } },
    ],
    [
      "non-boolean target enabled",
      { ...validManaged, targets: { codex: { enabled: 1 } } },
    ],
    ["invalid createdAt", { ...validManaged, createdAt: "2026-11-30" }],
    ["missing updatedAt", { ...validManaged, updatedAt: undefined }],
  ])("rejects invalid ManagedMcpServer (%s)", (_label, input) => {
    expect(managedMcpServerSchema.safeParse(input).success).toBe(false);
  });
});

describe("mcpPresenceSchema", () => {
  const validPresence: McpPresence = {
    harnessId: "codex",
    name: "filesystem",
    enabled: true,
    server: validServer,
    nativeExtras: { startup_timeout_sec: 15 },
    file: "/home/user/.codex/config.toml",
    diagnostics: [],
  };

  it("accepts valid McpPresence", () => {
    const result = mcpPresenceSchema.safeParse(validPresence);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<McpPresence>();
    }
  });

  it.each([
    ["empty file", { ...validPresence, file: "" }],
    ["non-boolean enabled", { ...validPresence, enabled: "true" }],
    ["non-object nativeExtras", { ...validPresence, nativeExtras: null }],
  ])("rejects invalid McpPresence (%s)", (_label, input) => {
    expect(mcpPresenceSchema.safeParse(input).success).toBe(false);
  });
});

describe("catalogMcpServerSchema", () => {
  const validCatalog: CatalogMcpServer = {
    name: "filesystem",
    managed: true,
    server: validServer,
    harnesses: {
      "claude-code": { state: "enabled" },
      codex: { state: "disabled" },
    },
    conflicts: [],
  };

  it.each([
    ["full catalog MCP server", validCatalog],
    [
      "unmanaged with absent harness",
      {
        ...validCatalog,
        managed: false,
        harnesses: { codex: { state: "absent" as const } },
      },
    ],
  ])("accepts valid CatalogMcpServer (%s)", (_label, input) => {
    const result = catalogMcpServerSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<CatalogMcpServer>();
    }
  });

  it.each([
    [
      "invalid harness state",
      { ...validCatalog, harnesses: { codex: { state: "active" } } },
    ],
    [
      "empty harness key",
      { ...validCatalog, harnesses: { "": { state: "absent" } } },
    ],
  ])("rejects invalid CatalogMcpServer (%s)", (_label, input) => {
    expect(catalogMcpServerSchema.safeParse(input).success).toBe(false);
  });
});
