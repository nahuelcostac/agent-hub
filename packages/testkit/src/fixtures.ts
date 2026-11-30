import type { FixtureName, SandboxFixture } from "./types.js";

const COMMIT_HELPER_SKILL_MD = `---
name: commit-helper
description: Draft clear conventional commit messages from staged git changes.
argument-hint: "[scope]"
allowed-tools:
  - Bash(git diff:*)
  - Bash(git status)
---

# Commit Helper

Review the staged diff and propose a concise conventional commit subject and body.

## Steps

1. Inspect staged files and group related changes.
2. Choose an appropriate type (\`feat\`, \`fix\`, \`refactor\`, \`test\`, \`docs\`, \`chore\`).
3. Keep the subject line under 72 characters in imperative mood.
`;

const COMMIT_HELPER_REF_MD = `# Conventional Commit Types

- \`feat\`: user-facing capability
- \`fix\`: bug fix
- \`test\`: test-only changes
- \`chore\`: tooling or maintenance
`;

const CODE_REVIEW_SKILL_MD = `---
name: code-review
description: Perform structured code reviews focusing on correctness, edge cases, and maintainability.
metadata:
  category: quality
  author: example-org
---

# Code Review

Analyze changed files systematically before commenting.

## Checklist

- Verify boundary conditions and error handling.
- Flag unintended format or contract changes.
- Confirm tests cover modified behavior without touching real user state.
`;

const TEST_WRITER_SKILL_MD = `---
name: test-writer
description: Generate deterministic Vitest unit and integration tests using isolated fixtures.
metadata:
  category: testing
  author: example-org
---

# Test Writer

Create fast, repeatable tests that isolate filesystem and environment access.

## Guidelines

- Always run against temporary directories or in-memory filesystems.
- Assert observable behavior rather than private implementation details.
`;

const SYSTEM_SKILL_CREATOR_MD = `---
name: skill-creator
description: System helper for scaffolding and validating SKILL.md directories.
---

# Skill Creator (System)

Provides baseline templates and frontmatter validation rules bundled with Codex.
`;

const CLAUDE_SETTINGS_JSON = `${JSON.stringify(
  {
    $schema: "https://json.schemastore.org/claude-code-settings.json",
    model: "claude-sonnet-4-5",
    alwaysThinkingEnabled: true,
    includeCoAuthoredBy: false,
    permissions: {
      allow: ["Bash(git status)", "Bash(pnpm test:*)", "Read(**/*.ts)"],
      deny: ["Read(.env)", "Read(**/*.pem)"],
      defaultMode: "default",
    },
    skillOverrides: {
      "commit-helper": "on",
    },
    env: {
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    statusLine: {
      type: "command",
      command: "echo demo-workspace",
    },
    customExperimentalFlag: true,
  },
  null,
  2,
)}\n`;

function buildLargeClaudeStateJson(): string {
  const tipsHistory: Record<string, number> = {
    "new-user-warmup": 12,
    "plan-mode-for-complex-tasks": 18,
    "terminal-setup": 4,
    "memory-command": 9,
    "theme-command": 2,
    "status-line": 6,
    "prompt-queue": 15,
    "enter-to-steer-in-relatime": 11,
    "todo-list": 19,
    "install-github-app": 3,
    "drag-and-drop-images": 7,
    "double-esc-code-restore": 14,
    "continue-conversation": 22,
    "shift-tab-mode-toggle": 16,
    "custom-slash-commands": 8,
    "mcp-server-inspect": 5,
  };

  const cachedStatsigGates: Record<string, boolean> = {
    tengu_disable_bypass_permissions_mode: false,
    tengu_enable_versioned_plugins: true,
    tengu_tool_pear: true,
    tengu_thinkback: false,
    tengu_sumi: true,
    tengu_c4w_usage_limit_notifications_enabled: true,
    tengu_streaming_tool_execution2: true,
    tengu_compact_streaming_retry: true,
    tengu_mcp_elicitation: false,
    tengu_skill_overrides_v2: true,
    tengu_bash_sandbox_macos: true,
    tengu_prompt_cache_extended_ttl: true,
    tengu_subagent_isolation: true,
    tengu_fast_statusline: true,
    tengu_auto_memory_sync: false,
    tengu_structured_diff_preview: true,
  };

  const cachedDynamicConfigs: Record<string, unknown> = {
    "tengu-top-of-feed-tip": {
      tip: "Use /compact to reclaim context in long sessions",
      color: "dim",
    },
    tengu_1p_event_batch_config: {
      scheduledDelayMillis: 5000,
      maxExportBatchSize: 200,
      maxQueueSize: 8192,
    },
    tengu_mcp_defaults: {
      defaultTimeoutMs: 30000,
      maxReconnectAttempts: 3,
    },
  };

  const projects: Record<string, unknown> = {
    "/Users/demo/workspace/agent-hub": {
      allowedTools: ["Bash(pnpm check)", "Bash(git diff:*)"],
      mcpContextUris: [],
      mcpServers: {
        "local-sqlite": {
          type: "stdio",
          command: "npx",
          args: ["-y", "@example/mcp-sqlite", "./dev.db"],
          env: {
            SQLITE_READONLY: "1",
          },
        },
      },
      enabledMcpjsonServers: ["local-sqlite"],
      disabledMcpjsonServers: [],
      hasTrustDialogAccepted: true,
      projectOnboardingSeenCount: 4,
      hasClaudeMdExternalIncludesApproved: false,
      hasClaudeMdExternalIncludesWarningShown: false,
      lastCost: 0.4215,
      lastAPIDuration: 14820,
      lastDuration: 62400,
      lastLinesAdded: 184,
      lastLinesRemoved: 27,
      lastSessionId: "fake-session-00000000-0000-4000-8000-000000000001",
    },
    "/Users/demo/workspace/my project with spaces": {
      allowedTools: ["Read(**/*.md)", "Bash(npm test)"],
      mcpContextUris: [],
      mcpServers: {},
      enabledMcpjsonServers: [],
      disabledMcpjsonServers: ["legacy-search"],
      hasTrustDialogAccepted: true,
      projectOnboardingSeenCount: 2,
      lastCost: 0.118,
      lastAPIDuration: 5210,
      lastDuration: 19300,
      lastLinesAdded: 42,
      lastLinesRemoved: 9,
      lastSessionId: "fake-session-00000000-0000-4000-8000-000000000002",
    },
    "/Users/demo/workspace/web-app": {
      allowedTools: ["Bash(pnpm lint)", "Bash(pnpm test)"],
      mcpContextUris: ["file:///Users/demo/workspace/web-app/docs/api.md"],
      mcpServers: {},
      enabledMcpjsonServers: [],
      disabledMcpjsonServers: [],
      hasTrustDialogAccepted: true,
      projectOnboardingSeenCount: 7,
      lastCost: 0.892,
      lastAPIDuration: 29450,
      lastDuration: 112000,
      lastLinesAdded: 310,
      lastLinesRemoved: 95,
      lastSessionId: "fake-session-00000000-0000-4000-8000-000000000003",
    },
    "/Users/demo/workspace/docs-site": {
      allowedTools: [],
      mcpContextUris: [],
      mcpServers: {},
      enabledMcpjsonServers: [],
      disabledMcpjsonServers: [],
      hasTrustDialogAccepted: false,
      projectOnboardingSeenCount: 1,
      lastCost: 0.031,
      lastAPIDuration: 1940,
      lastDuration: 8400,
      lastLinesAdded: 18,
      lastLinesRemoved: 4,
      lastSessionId: "fake-session-00000000-0000-4000-8000-000000000004",
    },
  };

  const state = {
    numStartups: 147,
    installMethod: "native",
    autoUpdates: true,
    firstStartTime: "2026-06-15T09:12:34.000Z",
    userID: "fakeuserid000000000000000000000000000000000000000000000000000001",
    hasCompletedOnboarding: true,
    lastOnboardingVersion: "2.1.332",
    lastReleaseNotesSeen: "2.1.332",
    shiftEnterKeyBindingInstalled: true,
    theme: "dark",
    preferredNotifChannel: "terminal_bell",
    verbose: false,
    subscriptionNoticeCount: 0,
    hasAvailableSubscription: true,
    changelogLastFetched: 1796050000000,
    oauthAccount: {
      accountUuid: "00000000-0000-4000-8000-0000000000aa",
      emailAddress: "demo-user@example.test",
      organizationUuid: "00000000-0000-4000-8000-0000000000bb",
      organizationRole: "member",
      workspaceRole: null,
      organizationName: "Example Demo Org",
    },
    tipsHistory,
    cachedStatsigGates,
    cachedDynamicConfigs,
    skillUsage: {
      "commit-helper": {
        usageCount: 14,
        lastUsedAt: 1796045000000,
      },
      "code-review": {
        usageCount: 9,
        lastUsedAt: 1796048000000,
      },
    },
    s1mAccessCache: {
      "00000000-0000-4000-8000-0000000000bb": {
        hasAccess: true,
        hasAccessNotAsDefault: false,
        timestamp: 1796049000000,
      },
    },
    mcpServers: {
      postgres: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-postgres"],
        env: {
          PGHOST: "127.0.0.1",
          PGDATABASE: "demo_local",
          PGPASSWORD: "sk-test-FAKE0000000000000001",
        },
      },
      context7: {
        type: "http",
        url: "https://mcp.example.test/context7",
        headers: {
          Authorization: `Bearer \${CONTEXT7_API_KEY}`,
          "X-Workspace": "agent-hub-demo",
        },
        timeout: 30000,
      },
    },
    projects,
    unknownPreservedState: {
      nestedCounter: 42,
      tags: ["alpha", "beta"],
    },
  };

  return `${JSON.stringify(state, null, 2)}\n`;
}

const CLAUDE_JSON = buildLargeClaudeStateJson();

const CLAUDE_CREDENTIALS_DECOY_JSON = `${JSON.stringify(
  {
    claudeAiOauth: {
      accessToken: "fake-oauth-access-FAKE0000000000000000",
      refreshToken: "fake-oauth-refresh-FAKE0000000000000000",
      expiresAt: 1893456000000,
      scopes: ["user:inference", "user:profile"],
    },
  },
  null,
  2,
)}\n`;

const CODEX_CONFIG_TOML = `# Codex user configuration (sandbox fixture)
model = "gpt-5.4"
model_reasoning_effort = "high"
approval_policy = "on-request"
sandbox_mode = "workspace-write"
personality = "pragmatic"

# Trusted workspace roots
[projects."/Users/demo/workspace/my project with spaces"]
trust_level = "trusted"

[projects."/Users/demo/workspace/agent-hub"]
trust_level = "trusted"

# Installed plugins
[plugins."example-plugin@official-marketplace"]
enabled = true

# MCP servers
[mcp_servers.postgres]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-postgres"]
cwd = "/Users/demo/workspace/agent-hub"
enabled = true
startup_timeout_sec = 15

[mcp_servers.postgres.env]
PGHOST = "127.0.0.1"
PGDATABASE = "demo_local"
PGPASSWORD = "sk-test-FAKE0000000000000002"

[mcp_servers.context7]
url = "https://mcp.example.test/context7"
bearer_token_env_var = "CONTEXT7_API_KEY"
enabled = true
tool_timeout_sec = 45

[mcp_servers.context7.http_headers]
X-Workspace = "agent-hub-demo"
`;

const CODEX_AUTH_DECOY_JSON = `${JSON.stringify(
  {
    OPENAI_API_KEY: "sk-test-FAKE0000000000000000",
    tokens: {
      access_token: "fake-jwt-header.fake-jwt-payload.FAKE0000000000000000",
      refresh_token: "fake-refresh-FAKE0000000000000000",
      account_id: "acct-fake-00000000",
    },
    last_refresh: "2026-11-30T10:00:00.000Z",
  },
  null,
  2,
)}\n`;

const SKILL_LOCK_V3_JSON = `${JSON.stringify(
  {
    version: 3,
    skills: {
      "code-review": {
        source: "example-org/agent-skills",
        sourceType: "github",
        sourceUrl: "https://github.com/example-org/agent-skills.git",
        skillPath: "skills/code-review/SKILL.md",
        skillFolderHash: "fakehash00000000000000000000000000000001",
        installedAt: "2026-10-01T10:00:00.000Z",
        updatedAt: "2026-11-15T12:30:00.000Z",
      },
      "test-writer": {
        source: "example-org/agent-skills",
        sourceType: "github",
        sourceUrl: "https://github.com/example-org/agent-skills.git",
        skillPath: "skills/test-writer/SKILL.md",
        skillFolderHash: "fakehash00000000000000000000000000000002",
        installedAt: "2026-10-05T14:20:00.000Z",
        updatedAt: "2026-11-20T09:15:00.000Z",
      },
    },
  },
  null,
  2,
)}\n`;

const WITH_COMMENTS_CODEX_TOML = `# ==========================================================
# Codex config fixture for format-preservation golden tests
# ==========================================================

model = "gpt-5.4" # pinned for reproducible runs
model_reasoning_effort = "medium"
# web_search = "live"  # intentionally commented out
approval_policy = "on-request"
sandbox_mode = "workspace-write"

# Project table whose key contains both spaces and dots
[projects."/Users/demo/My Projects/client.v2"]
trust_level = "trusted" # verified locally

# Plugin entry that adapters must never drop
[plugins."lint-helper@community-hub"]
enabled = true # keep enabled

# Primary stdio MCP server with native extras and inline comments
[mcp_servers.alpha]
command = "node" # local launcher
args = ["./scripts/mock-mcp.mjs", "--stdio"]
cwd = "/Users/demo/My Projects/client.v2"
enabled = true
startup_timeout_sec = 20
tool_timeout_sec = 90
enabled_tools = ["search", "fetch"]

[mcp_servers.alpha.env]
API_TOKEN = "sk-test-FAKE0000000000000003" # fake secret for redaction tests
LOG_LEVEL = "debug"

# Disabled HTTP server (tests enabled = false preservation)
[mcp_servers.beta]
url = "https://mcp.example.test/beta"
bearer_token_env_var = "BETA_MCP_TOKEN"
enabled = false # temporarily paused

[mcp_servers.beta.env_http_headers]
X-Tenant-Id = "BETA_TENANT_ID"

# Commented-out legacy table — must remain untouched as a comment:
# [mcp_servers.legacy]
# command = "legacy-mcp"
# enabled = false

# End of config.toml
`;

const WITH_COMMENTS_CLAUDE_SETTINGS_JSON = `{
    "customUnknownFirst": "preserve-key-order",
    "model": "claude-sonnet-4-5",
    "skillOverrides": {
        "code-review": "on"
    },
    "permissions": {
        "allow": [
            "Bash(git status)"
        ],
        "deny": []
    }
}
`;

const WITH_COMMENTS_CLAUDE_JSON = `{
  "numStartups": 12,
  "theme": "dark",
  "mcpServers": {
    "alpha": {
      "type": "stdio",
      "command": "node",
      "args": ["./scripts/mock-mcp.mjs", "--stdio"],
      "env": {
        "API_TOKEN": "sk-test-FAKE0000000000000003",
        "LOG_LEVEL": "debug"
      },
      "alwaysLoad": true
    },
    "beta": {
      "type": "http",
      "url": "https://mcp.example.test/beta",
      "headers": {
        "Authorization": "Bearer \${BETA_MCP_TOKEN}",
        "X-Tenant-Id": "\${BETA_TENANT_ID}"
      },
      "timeout": 45000
    }
  },
  "projects": {
    "/Users/demo/My Projects/client.v2": {
      "allowedTools": [],
      "mcpServers": {},
      "hasTrustDialogAccepted": true
    }
  }
}
`;

export const emptyHome: SandboxFixture = {
  name: "emptyHome",
  files: {},
};

export const claudeOnly: SandboxFixture = {
  name: "claudeOnly",
  files: {
    ".claude/settings.json": CLAUDE_SETTINGS_JSON,
    ".claude.json": CLAUDE_JSON,
    ".claude/skills/commit-helper/SKILL.md": COMMIT_HELPER_SKILL_MD,
    ".claude/skills/commit-helper/references/conventions.md":
      COMMIT_HELPER_REF_MD,
    ".claude/.credentials.json": CLAUDE_CREDENTIALS_DECOY_JSON,
  },
};

export const codexOnly: SandboxFixture = {
  name: "codexOnly",
  files: {
    ".codex/config.toml": CODEX_CONFIG_TOML,
    ".codex/auth.json": CODEX_AUTH_DECOY_JSON,
    ".codex/skills/.system/skill-creator/SKILL.md": SYSTEM_SKILL_CREATOR_MD,
    ".agents/skills/code-review/SKILL.md": CODE_REVIEW_SKILL_MD,
    ".agents/skills/test-writer/SKILL.md": TEST_WRITER_SKILL_MD,
    ".agents/.skill-lock.json": SKILL_LOCK_V3_JSON,
  },
};

export const populatedHome: SandboxFixture = {
  name: "populatedHome",
  files: {
    ...claudeOnly.files,
    ...codexOnly.files,
    ".claude/skills/code-review": {
      symlink: ".agents/skills/code-review",
    },
  },
};

export const withComments: SandboxFixture = {
  name: "withComments",
  files: {
    ".codex/config.toml": WITH_COMMENTS_CODEX_TOML,
    ".claude/settings.json": WITH_COMMENTS_CLAUDE_SETTINGS_JSON,
    ".claude.json": WITH_COMMENTS_CLAUDE_JSON,
    ".agents/skills/code-review/SKILL.md": CODE_REVIEW_SKILL_MD,
  },
};

export const fixtures: Record<FixtureName, SandboxFixture> = {
  emptyHome,
  claudeOnly,
  codexOnly,
  populatedHome,
  withComments,
};
