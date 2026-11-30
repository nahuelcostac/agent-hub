import type { CatalogMcpServer } from "../model/mcp.js";

export const mcpServersFixture: CatalogMcpServer[] = [
  {
    name: "filesystem",
    managed: true,
    server: {
      name: "filesystem",
      description:
        "Read and write files inside explicitly allowed workspace directories.",
      transport: {
        type: "stdio",
        command: "npx",
        args: [
          "-y",
          "@modelcontextprotocol/server-filesystem",
          "/Users/demo/workspace",
        ],
        env: {
          LOG_LEVEL: "info",
        },
        cwd: "/Users/demo/workspace",
      },
    },
    harnesses: {
      "claude-code": { state: "enabled" },
      codex: { state: "enabled" },
    },
    conflicts: [],
  },
  {
    name: "github",
    managed: true,
    server: {
      name: "github",
      description:
        "Inspect repositories, issues, and pull requests via the GitHub API.",
      transport: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-github"],
        env: {
          GITHUB_PERSONAL_ACCESS_TOKEN: "••••7f3a",
        },
      },
    },
    harnesses: {
      "claude-code": { state: "enabled" },
      codex: { state: "disabled" },
    },
    conflicts: [],
  },
  {
    name: "linear",
    managed: true,
    server: {
      name: "linear",
      description:
        "Query and update Linear issues over remote streamable HTTP.",
      transport: {
        type: "http",
        url: "https://mcp.linear.example.com/mcp",
        headers: {
          "X-Workspace-Slug": "agent-hub",
          "X-Linear-Api-Key": { fromEnv: "LINEAR_API_KEY" },
        },
        bearerTokenEnvVar: "LINEAR_OAUTH_TOKEN",
      },
    },
    harnesses: {
      "claude-code": { state: "enabled" },
      codex: { state: "absent" },
    },
    conflicts: [],
  },
  {
    name: "postgres-analytics",
    managed: false,
    server: {
      name: "postgres-analytics",
      description:
        "Run read-only SQL queries against the local analytics database.",
      transport: {
        type: "stdio",
        command: "uvx",
        args: ["mcp-server-postgres", "--read-only"],
        env: {
          DATABASE_URL: { fromEnv: "ANALYTICS_DATABASE_URL" },
        },
      },
    },
    harnesses: {
      "claude-code": { state: "enabled" },
      codex: { state: "enabled" },
    },
    conflicts: [
      {
        code: "MCP_DEFINITION_CONFLICT",
        severity: "warning",
        message:
          "Server 'postgres-analytics' uses different arguments in Claude Code and Codex.",
        harnessId: "codex",
        path: "/Users/demo/.codex/config.toml",
        field: "transport.args",
      },
    ],
  },
];
