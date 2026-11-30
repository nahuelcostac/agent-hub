import type { McpServer } from "@agent-hub/contracts";
import { describe, expect, it } from "vitest";
import * as coreExports from "../index.js";
import {
  collectSecrets,
  isSecretKey,
  looksLikeSecret,
  REDACTION_MASK,
  redactMcpServer,
  redactText,
  redactValue,
} from "./index.js";

// Dynamically constructed synthetic secrets so GitHub secret scanning is never triggered.
const FAKE_OPENAI_KEY = `sk-test-${"FAKE".repeat(6)}`;
const FAKE_ANTHROPIC_KEY = `sk-ant-api03-${"FAKE".repeat(6)}`;
const FAKE_GITHUB_CLASSIC = `ghp_${"FAKE0123".repeat(4)}`;
const FAKE_GITHUB_OAUTH = `gho_${"FAKE9876".repeat(4)}`;
const FAKE_GITHUB_PAT = `github_pat_${"FAKE1234abcd".repeat(3)}`;
const FAKE_SLACK_BOT = `xoxb-${"0000"}-${"1111"}-${"FAKE".repeat(5)}`;
const FAKE_SLACK_USER = `xoxp-${"2222"}-${"3333"}-${"FAKE".repeat(5)}`;
const FAKE_AWS_KEY = `AKIA${"FAKE000011112222"}`;
const FAKE_GOOGLE_KEY = `AIza${"FAKE0123456789abcd"}`;
const FAKE_GITLAB_PAT = `glpat-${"FAKE0123456789abcd"}`;
const FAKE_JWT = [
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
  "eyJzdWIiOiJmYWtlLXVzZXIiLCJyb2xlIjoiZGVtbyJ9",
  `FAKEsig${"0123456789abcdef"}`,
].join(".");
const FAKE_BEARER = `Bearer ${FAKE_OPENAI_KEY}`;
const FAKE_BASIC = `Basic ${"ZmFrZVVzZXI6ZmFrZVBhc3M="}`;
const FAKE_PEM = [
  "-----BEGIN PRIVATE KEY-----",
  "FAKEKEYMATERIAL0000000000000000",
  "-----END PRIVATE KEY-----",
].join("\n");
const FAKE_HIGH_ENTROPY_BASE62 = "rT8vK2mN9pQ4wX7zL3cF6hJ1bD5sY0aE";
const FAKE_HIGH_ENTROPY_20 = "Kj9mP2xQ7vL4nR8wT1yB";
const FAKE_HIGH_ENTROPY_BASE64 = "dGhpcyBpcyBhIHNlY3JldCBrZXk=";
const FAKE_HIGH_ENTROPY_BASE36 = "k9m2x7v4n8w1b3p6q5r0t2y8";
const FAKE_CREDENTIAL_URL = `https://demo-user:fakePass99@mcp.example.com/sse`;
const FAKE_POSTGRES_URL = `postgres://admin:fakePgPass42@db.internal:5432/app`;
const FAKE_QUERY_TOKEN_URL = `https://mcp.example.com/sse?token=fake-query-token-1234`;
const FAKE_QUERY_API_KEY_URL = `https://mcp.example.com/sse?api_key=fake-query-key-5678`;

describe("secrets module exports", () => {
  it("re-exports all public secret utilities from package entry point", () => {
    expect(coreExports.isSecretKey).toBe(isSecretKey);
    expect(coreExports.looksLikeSecret).toBe(looksLikeSecret);
    expect(coreExports.redactValue).toBe(redactValue);
    expect(coreExports.redactMcpServer).toBe(redactMcpServer);
    expect(coreExports.collectSecrets).toBe(collectSecrets);
    expect(coreExports.redactText).toBe(redactText);
    expect(coreExports.REDACTION_MASK).toBe(REDACTION_MASK);
  });
});

describe("isSecretKey", () => {
  it.each([
    "GITHUB_TOKEN",
    "github_token",
    "NPM_TOKEN",
    "TOKEN",
    "accessToken",
    "X-Auth-Token",
    "X-Access-Token",
    "OPENAI_API_KEY",
    "anthropic_api_key",
    "apiKey",
    "APIKey",
    "X-Api-Key",
    "x-api-key",
    "Api-Key",
    "API-KEY",
    "OPENAI_APIKEY",
    "PRIVATE_KEY",
    "KEY",
    "GITHUB_PAT",
    "azure_pat",
    "myPat",
    "PAT",
    "AWS_SECRET_ACCESS_KEY",
    "CLIENT_SECRET",
    "mySecretValue",
    "X-Client-Secret",
    "DB_PASSWORD",
    "PGPASSWORD",
    "password",
    "USER_PASSWD",
    "passwd",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "SERVICE_CREDENTIAL",
    "credentialData",
    "Authorization",
    "authorization",
    "AUTHORIZATION",
    "Proxy-Authorization",
    "proxy-authorization",
    "Cookie",
    "cookie",
    "Set-Cookie",
  ])("detects %j as a secret key", (key) => {
    expect(isSecretKey(key)).toBe(true);
  });

  it.each([
    "",
    "   ",
    "KEYBOARD_LAYOUT",
    "keyboard_layout",
    "MONKEY",
    "monkey",
    "DONKEY_CONFIG",
    "TOKENIZER_PATH",
    "tokenizerPath",
    "MAX_TOKENS",
    "TOKEN_LIMIT",
    "TOKEN_URL",
    "KEY_ID",
    "KEY_FILE",
    "KEY_PATH",
    "REDIS_KEY_PREFIX",
    "HOTKEY",
    "API_KEY_ENV",
    "BEARER_TOKEN_ENV_VAR",
    "bearerTokenEnvVar",
    "PATH",
    "FILE_PATH",
    "COMPAT_MODE",
    "PATTERN",
    "PATCH_VERSION",
    "PGHOST",
    "PGDATABASE",
    "PGPORT",
    "PGUSER",
    "PWD",
    "OLDPWD",
    "HOME",
    "NODE_ENV",
    "LOG_LEVEL",
    "PORT",
    "DEBUG",
    "AUTH_MODE",
    "AUTH_TYPE",
    "AUTH_URL",
    "X-Workspace",
    "X-Request-Id",
    "Content-Type",
    "Accept",
    "User-Agent",
  ])("does not flag %j as a secret key", (key) => {
    expect(isSecretKey(key)).toBe(false);
  });
});

describe("looksLikeSecret", () => {
  it.each([
    ["OpenAI sk- key", FAKE_OPENAI_KEY],
    ["Anthropic sk-ant- key", FAKE_ANTHROPIC_KEY],
    ["GitHub classic ghp_", FAKE_GITHUB_CLASSIC],
    ["GitHub OAuth gho_", FAKE_GITHUB_OAUTH],
    ["GitHub fine-grained PAT", FAKE_GITHUB_PAT],
    ["Slack bot xoxb-", FAKE_SLACK_BOT],
    ["Slack user xoxp-", FAKE_SLACK_USER],
    ["AWS access key AKIA", FAKE_AWS_KEY],
    ["Google API key AIza", FAKE_GOOGLE_KEY],
    ["GitLab glpat-", FAKE_GITLAB_PAT],
    ["npm token", `npm_${"FAKE0123456789abcd"}`],
    ["HuggingFace token", `hf_${"FAKE0123456789abcd"}`],
    ["JWT-like eyJ...", FAKE_JWT],
    ["Bearer header token", FAKE_BEARER],
    ["lowercase bearer token", `bearer ${"faketoken123456"}`],
    ["Basic auth header", FAKE_BASIC],
    ["PEM private key", FAKE_PEM],
    ["High-entropy 32-char base62", FAKE_HIGH_ENTROPY_BASE62],
    ["High-entropy 20-char mixed", FAKE_HIGH_ENTROPY_20],
    ["High-entropy base64", FAKE_HIGH_ENTROPY_BASE64],
    ["High-entropy base36", FAKE_HIGH_ENTROPY_BASE36],
    ["High-entropy with base64 slashes", "aB3/cD4+eF5/gH6+iJ7/kL8="],
    ["URL with username and password", FAKE_CREDENTIAL_URL],
    ["Postgres URL with credentials", FAKE_POSTGRES_URL],
    [
      "Redis URL with empty username and password",
      "redis://:fakeRedisPass@127.0.0.1:6379/0",
    ],
    [
      "URL with secret token as username",
      `https://${FAKE_GITHUB_CLASSIC}@github.com/org/repo.git`,
    ],
    ["URL with ?token= query param", FAKE_QUERY_TOKEN_URL],
    ["URL with ?api_key= query param", FAKE_QUERY_API_KEY_URL],
    [
      "URL with ?access_token= query param",
      "https://mcp.example.com/sse?access_token=fake1234",
    ],
    [
      "URL with secret value in non-secret query param",
      `https://mcp.example.com/sse?q=${FAKE_OPENAI_KEY}`,
    ],
  ])("detects %s", (_label, value) => {
    expect(looksLikeSecret(value)).toBe(true);
  });

  it.each([
    ["empty string", ""],
    ["whitespace", "   "],
    ["command name npx", "npx"],
    ["CLI flag -y", "-y"],
    ["Unix binary path", "/usr/local/bin/node"],
    ["Unix workspace path", "/Users/demo/workspace/agent-hub"],
    ["Relative path", "../packages/core/dist/index.js"],
    ["Home-relative path", "~/Documents/agent-hub-notes"],
    ["Windows path", "C:\\Users\\demo\\AppData\\Local\\node.exe"],
    ["Plain HTTPS URL", "https://mcp.example.com/sse"],
    [
      "HTTPS URL with non-secret query params",
      "https://mcp.example.com/v1/sse?version=2&mode=readonly",
    ],
    ["Localhost HTTP URL", "http://127.0.0.1:8080/mcp"],
    ["File URL", "file:///Users/demo/workspace/web-app/docs/api.md"],
    ["SSH URL with plain username", "ssh://git@github.com/org/repo.git"],
    [
      "URL with env placeholder in query",
      `https://mcp.example.com/sse?api_key=\${API_KEY}`,
    ],
    [
      "URL with env placeholder in password",
      `postgres://admin:\${PG_PASSWORD}@localhost:5432/app`,
    ],
    ["boolean true", "true"],
    ["boolean false", "false"],
    ["port number", "8080"],
    ["large integer timestamp", "1796050000000"],
    [
      "scoped npm package filesystem",
      "@modelcontextprotocol/server-filesystem",
    ],
    ["scoped npm package postgres", "@modelcontextprotocol/server-postgres"],
    ["plugin spec with @", "example-plugin@official-marketplace"],
    ["MIME type", "application/vnd.github.v3+json"],
    ["email address", "demo-user@example.test"],
    ["ISO-8601 timestamp", "2026-06-15T09:12:34.000Z"],
    ["UUID", "550e8400-e29b-41d4-a716-446655440000"],
    ["model identifier", "claude-sonnet-4-5-20250929"],
    ["snake_case identifier", "tengu_c4w_usage_limit_notifications_enabled"],
    [
      "SCREAMING_SNAKE_CASE identifier",
      "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
    ],
    ["camelCase property name", "hasClaudeMdExternalIncludesWarningShown"],
    ["plain lowercase alphabet", "abcdefghijklmnopqrstuvwxyz"],
    ["long plain word", "supercalifragilisticexpialidocious"],
    [
      "plain prose with spaces",
      "Use /compact to reclaim context in long sessions",
    ],
    ["git SHA-1 hash", "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0"],
    [
      "SHA-256 hex digest",
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    ],
    ["env placeholder", `\${CONTEXT7_API_KEY}`],
    ["Bearer env placeholder", `Bearer \${CONTEXT7_API_KEY}`],
    ["Bearer bare prefix", "Bearer "],
    ["low-entropy repeated digits", "00000000000000000000000000000001"],
    [
      "low-entropy fake user id",
      "fakeuserid000000000000000000000000000000000000000000000000000001",
    ],
  ])("does not flag %s (%j)", (_label, value) => {
    expect(looksLikeSecret(value)).toBe(false);
  });
});

describe("redactValue", () => {
  it.each([
    ["", "••••"],
    ["a", "••••"],
    ["abcd", "••••"],
    ["secret", "••••"],
    ["1234567", "••••"],
    ["12345678", "••••5678"],
    [FAKE_OPENAI_KEY, "••••FAKE"],
    ["my-super-secret-9999", "••••9999"],
    ["token-with-emoji-🔑🔒🔐🔓", "••••🔑🔒🔐🔓"],
  ])("redacts %j to %j", (input, expected) => {
    expect(redactValue(input)).toBe(expected);
  });
});

describe("redactMcpServer", () => {
  it("redacts stdio env secrets by key and by value while keeping fromEnv and non-secrets", () => {
    const server: McpServer = {
      name: "postgres",
      description: "Local database",
      transport: {
        type: "stdio",
        command: "npx",
        args: [
          "-y",
          "@modelcontextprotocol/server-postgres",
          FAKE_POSTGRES_URL,
          `--api-key=${FAKE_OPENAI_KEY}`,
          "--port=5432",
        ],
        cwd: "/Users/demo/workspace/agent-hub",
        env: {
          PGHOST: "127.0.0.1",
          PGDATABASE: "demo_local",
          PGPASSWORD: "short",
          GITHUB_TOKEN: FAKE_GITHUB_CLASSIC,
          CUSTOM_UNMARKED_VAR: FAKE_HIGH_ENTROPY_BASE62,
          MANAGED_SECRET: { fromEnv: "MY_DB_SECRET" },
          KEYBOARD_LAYOUT: "en-US",
          EMPTY_KEY: "",
        },
      },
    };

    const snapshot = structuredClone(server);
    const redacted = redactMcpServer(server);

    // Input must never be mutated.
    expect(server).toEqual(snapshot);
    expect(redacted).not.toBe(server);
    expect(redacted.transport).not.toBe(server.transport);

    expect(redacted).toEqual({
      name: "postgres",
      description: "Local database",
      transport: {
        type: "stdio",
        command: "npx",
        args: [
          "-y",
          "@modelcontextprotocol/server-postgres",
          redactValue(FAKE_POSTGRES_URL),
          `--api-key=${redactValue(FAKE_OPENAI_KEY)}`,
          "--port=5432",
        ],
        cwd: "/Users/demo/workspace/agent-hub",
        env: {
          PGHOST: "127.0.0.1",
          PGDATABASE: "demo_local",
          PGPASSWORD: "••••",
          GITHUB_TOKEN: redactValue(FAKE_GITHUB_CLASSIC),
          CUSTOM_UNMARKED_VAR: redactValue(FAKE_HIGH_ENTROPY_BASE62),
          MANAGED_SECRET: { fromEnv: "MY_DB_SECRET" },
          KEYBOARD_LAYOUT: "en-US",
          EMPTY_KEY: "",
        },
      },
    });

    // Nested { fromEnv } object and arrays must be cloned; mutating output must not affect input.
    if (
      server.transport.type === "stdio" &&
      redacted.transport.type === "stdio"
    ) {
      expect(redacted.transport.env.MANAGED_SECRET).not.toBe(
        server.transport.env.MANAGED_SECRET,
      );
      expect(redacted.transport.args).not.toBe(server.transport.args);

      redacted.transport.args.push("mutated");
      redacted.transport.env.PGHOST = "mutated";
      const clonedRef = redacted.transport.env.MANAGED_SECRET;
      if (typeof clonedRef === "object") {
        clonedRef.fromEnv = "MUTATED_ENV";
      }
      expect(server).toEqual(snapshot);
    }
  });

  it("redacts http header secrets and secret URLs without touching fromEnv or bearerTokenEnvVar", () => {
    const server: McpServer = {
      name: "context7",
      transport: {
        type: "http",
        url: "https://mcp.example.com/sse",
        bearerTokenEnvVar: "CONTEXT7_API_KEY",
        headers: {
          Authorization: FAKE_BEARER,
          "X-Api-Key": { fromEnv: "CONTEXT7_KEY" },
          "X-Workspace": "agent-hub-demo",
          "X-Custom-Header": FAKE_JWT,
        },
      },
    };

    const snapshot = structuredClone(server);
    const redacted = redactMcpServer(server);

    expect(server).toEqual(snapshot);
    expect(redacted).toEqual({
      name: "context7",
      transport: {
        type: "http",
        url: "https://mcp.example.com/sse",
        bearerTokenEnvVar: "CONTEXT7_API_KEY",
        headers: {
          Authorization: redactValue(FAKE_BEARER),
          "X-Api-Key": { fromEnv: "CONTEXT7_KEY" },
          "X-Workspace": "agent-hub-demo",
          "X-Custom-Header": redactValue(FAKE_JWT),
        },
      },
    });
    expect("description" in redacted).toBe(false);
  });

  it("redacts http url when it carries credentials or secret query params", () => {
    const server: McpServer = {
      name: "remote",
      transport: {
        type: "http",
        url: FAKE_QUERY_TOKEN_URL,
        headers: {},
      },
    };

    const redacted = redactMcpServer(server);
    expect(redacted.transport.type).toBe("http");
    if (redacted.transport.type === "http") {
      expect(redacted.transport.url).toBe(redactValue(FAKE_QUERY_TOKEN_URL));
      expect(redacted.transport.url).not.toContain("fake-query-token");
    }
  });
});

describe("collectSecrets", () => {
  it("collects unique literal secrets across servers and ignores fromEnv, bearerTokenEnvVar, and non-secrets", () => {
    const servers: McpServer[] = [
      {
        name: "one",
        transport: {
          type: "stdio",
          command: "npx",
          args: [
            "-y",
            "@modelcontextprotocol/server-filesystem",
            FAKE_POSTGRES_URL,
          ],
          env: {
            GITHUB_TOKEN: FAKE_GITHUB_CLASSIC,
            DUPLICATE_TOKEN: FAKE_GITHUB_CLASSIC,
            UNLABELED: FAKE_HIGH_ENTROPY_BASE62,
            FROM_ENV_TOKEN: { fromEnv: "GH_TOKEN" },
            NODE_ENV: "development",
            EMPTY_TOKEN: "   ",
          },
        },
      },
      {
        name: "two",
        transport: {
          type: "http",
          url: FAKE_CREDENTIAL_URL,
          bearerTokenEnvVar: "MY_BEARER_VAR",
          headers: {
            Authorization: FAKE_BEARER,
            "X-Workspace": "agent-hub",
            "X-Api-Key": { fromEnv: "API_KEY" },
          },
        },
      },
    ];

    const collected = collectSecrets(servers);

    expect(collected).toEqual([
      FAKE_GITHUB_CLASSIC,
      FAKE_HIGH_ENTROPY_BASE62,
      FAKE_POSTGRES_URL,
      FAKE_CREDENTIAL_URL,
      FAKE_BEARER,
    ]);
    expect(collected).not.toContain("GH_TOKEN");
    expect(collected).not.toContain("MY_BEARER_VAR");
    expect(collected).not.toContain("development");
    expect(collected).not.toContain("agent-hub");
  });
});

describe("redactText", () => {
  it("replaces every occurrence of known secrets longest-first", () => {
    const shortSecret = "secret-part-1234";
    const fullSecret = `Bearer ${shortSecret}`;
    const text = `First: ${fullSecret}\nSecond: ${shortSecret}\nThird: ${fullSecret}`;

    const redacted = redactText(text, [shortSecret, fullSecret]);

    expect(redacted).toBe("First: ••••\nSecond: ••••\nThird: ••••");
    expect(redacted).not.toContain(shortSecret);
  });

  it("replaces JSON-escaped and TOML-escaped forms of known secrets", () => {
    const trickySecret = 'p@ss"w\\rd\nline2\t/end';
    const jsonEscaped = JSON.stringify(trickySecret).slice(1, -1);
    const jsonSlashEscaped = jsonEscaped.replaceAll("/", "\\/");
    const tomlControlSecret = "ctrl\x7fsecret";

    const text = [
      `json_raw: "${jsonEscaped}"`,
      `json_slash: "${jsonSlashEscaped}"`,
      `toml_literal: '${trickySecret}'`,
      `toml_control: "ctrl\\u007fsecret"`,
      `toml_control_upper: "ctrl\\u007Fsecret"`,
    ].join("\n");

    const redacted = redactText(text, [trickySecret, tomlControlSecret]);

    expect(redacted).toBe(
      [
        'json_raw: "••••"',
        'json_slash: "••••"',
        "toml_literal: '••••'",
        'toml_control: "••••"',
        'toml_control_upper: "••••"',
      ].join("\n"),
    );
  });

  it("safely handles empty secrets and regex metacharacters", () => {
    const regexSecret = "my.$ecret[0]+(test)?*";
    const text = `value="${regexSecret}" other="safe"`;

    const redacted = redactText(text, ["", "   ", regexSecret]);
    expect(redacted).toBe('value="••••" other="safe"');
  });

  it("masks unknown secrets inside double-quoted and single-quoted strings as well as unquoted logs", () => {
    const text = [
      `json_secret = "${FAKE_OPENAI_KEY}"`,
      `toml_literal = '${FAKE_GITLAB_PAT}'`,
      `high_entropy = "${FAKE_HIGH_ENTROPY_BASE62}"`,
      `log: failed request with ${FAKE_BEARER} to ${FAKE_CREDENTIAL_URL}`,
      `log: safe request with Bearer \${CONTEXT7_API_KEY} to https://mcp.example.com/sse`,
    ].join("\n");

    const redacted = redactText(text, []);

    expect(redacted).not.toContain(FAKE_OPENAI_KEY);
    expect(redacted).not.toContain(FAKE_GITLAB_PAT);
    expect(redacted).not.toContain(FAKE_HIGH_ENTROPY_BASE62);
    expect(redacted).not.toContain("fakePass99");
    expect(redacted).toContain(`Bearer \${CONTEXT7_API_KEY}`);
    expect(redacted).toContain("https://mcp.example.com/sse");
  });

  it("masks both JSON-escaped and unquoted multiline PEM private keys", () => {
    const jsonEscapedPem = JSON.stringify(FAKE_PEM);
    const text = `json_key: ${jsonEscapedPem}\nraw_key:\n${FAKE_PEM}\nend`;

    const redacted = redactText(text, []);

    expect(redacted).not.toContain("FAKEKEYMATERIAL");
    expect(redacted).not.toContain("BEGIN PRIVATE KEY");
    expect(redacted).toBe('json_key: "••••"\nraw_key:\n••••\nend');
  });

  it("fully redacts a realistic ~/.claude.json diff without corrupting non-secret entries", () => {
    const customPassword = "local-db-only-pass";
    const secretsBattery = [
      customPassword,
      FAKE_OPENAI_KEY,
      FAKE_ANTHROPIC_KEY,
      FAKE_GITHUB_CLASSIC,
      FAKE_HIGH_ENTROPY_BASE62,
      FAKE_JWT,
      FAKE_CREDENTIAL_URL,
      FAKE_QUERY_API_KEY_URL,
    ];

    const claudeDiff = [
      "--- a/.claude.json",
      "+++ b/.claude.json",
      "@@ -275,28 +275,38 @@",
      '  "hasClaudeMdExternalIncludesWarningShown": false,',
      '  "firstStartTime": "2026-06-15T09:12:34.000Z",',
      '  "mcpServers": {',
      '    "postgres": {',
      '      "type": "stdio",',
      '      "command": "npx",',
      '      "args": ["-y", "@modelcontextprotocol/server-postgres"],',
      '      "env": {',
      '        "PGHOST": "127.0.0.1",',
      '        "PGDATABASE": "demo_local",',
      `-        "PGPASSWORD": "${customPassword}",`,
      `+        "PGPASSWORD": "${FAKE_OPENAI_KEY}",`,
      `+        "BACKUP_KEY": "${FAKE_ANTHROPIC_KEY}",`,
      `+        "GITHUB_TOKEN": "${FAKE_GITHUB_CLASSIC}",`,
      `+        "OPAQUE_SECRET": "${FAKE_HIGH_ENTROPY_BASE62}"`,
      "      }",
      "    },",
      '    "context7": {',
      '      "type": "http",',
      '      "url": "https://mcp.example.test/context7",',
      '      "headers": {',
      `        "Authorization": "Bearer \${CONTEXT7_API_KEY}",`,
      '        "X-Workspace": "agent-hub-demo",',
      `+        "X-Session": "${FAKE_JWT}"`,
      "      }",
      "    },",
      '+    "remote-secret": {',
      '+      "type": "http",',
      `+      "url": "${FAKE_CREDENTIAL_URL}",`,
      `+      "fallbackUrl": "${FAKE_QUERY_API_KEY_URL}"`,
      "+    }",
      "  }",
    ].join("\n");

    // Only customPassword is passed in knownSecrets; the rest must be caught by pattern/entropy detection.
    const redacted = redactText(claudeDiff, [customPassword]);

    for (const secret of secretsBattery) {
      expect(redacted).not.toContain(secret);
    }
    expect(redacted).not.toContain("fakePass99");
    expect(redacted).not.toContain("fake-query-key-5678");

    // Non-secret entries must remain readable in the diff.
    expect(redacted).toContain(
      '"hasClaudeMdExternalIncludesWarningShown": false',
    );
    expect(redacted).toContain('"firstStartTime": "2026-06-15T09:12:34.000Z"');
    expect(redacted).toContain('"command": "npx"');
    expect(redacted).toContain('"@modelcontextprotocol/server-postgres"');
    expect(redacted).toContain('"PGHOST": "127.0.0.1"');
    expect(redacted).toContain('"PGDATABASE": "demo_local"');
    expect(redacted).toContain('"url": "https://mcp.example.test/context7"');
    expect(redacted).toContain(
      `"Authorization": "Bearer \${CONTEXT7_API_KEY}"`,
    );
    expect(redacted).toContain('"X-Workspace": "agent-hub-demo"');
    expect(redacted).toContain('-        "PGPASSWORD": "••••",');
    expect(redacted).toContain('+        "PGPASSWORD": "••••",');
  });

  it("fully redacts a realistic ~/.codex/config.toml diff while preserving comments and non-secrets", () => {
    const tomlDiff = [
      "--- a/.codex/config.toml",
      "+++ b/.codex/config.toml",
      "@@ -340,8 +340,11 @@",
      " # MCP servers",
      " [mcp_servers.postgres]",
      ' command = "npx"',
      ' args = ["-y", "@modelcontextprotocol/server-postgres"]',
      ' cwd = "/Users/demo/workspace/agent-hub"',
      " enabled = true",
      " ",
      " [mcp_servers.postgres.env]",
      `-PGPASSWORD = "${FAKE_OPENAI_KEY}"`,
      `+PGPASSWORD = '${FAKE_SLACK_BOT}'`,
      `+CUSTOM_TOKEN = "${FAKE_AWS_KEY}"`,
    ].join("\n");

    const redacted = redactText(tomlDiff, []);

    expect(redacted).not.toContain(FAKE_OPENAI_KEY);
    expect(redacted).not.toContain(FAKE_SLACK_BOT);
    expect(redacted).not.toContain(FAKE_AWS_KEY);
    expect(redacted).toContain("# MCP servers");
    expect(redacted).toContain('command = "npx"');
    expect(redacted).toContain('cwd = "/Users/demo/workspace/agent-hub"');
    expect(redacted).toContain('-PGPASSWORD = "••••"');
    expect(redacted).toContain("+PGPASSWORD = '••••'");
    expect(redacted).toContain('+CUSTOM_TOKEN = "••••"');
  });
});
