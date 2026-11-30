import type { ApplyResult, ChangePlan } from "../model/plan.js";

const CODEX_CONFIG_BEFORE = `[mcp_servers.github]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-github"]
enabled = false

[mcp_servers.github.env]
GITHUB_PERSONAL_ACCESS_TOKEN = "••••7f3a"
`;

const CODEX_CONFIG_AFTER = `[mcp_servers.github]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-github"]
enabled = true

[mcp_servers.github.env]
GITHUB_PERSONAL_ACCESS_TOKEN = "••••7f3a"
`;

const CODEX_CONFIG_DIFF = `--- a/Users/demo/.codex/config.toml
+++ b/Users/demo/.codex/config.toml
@@ -1,7 +1,7 @@
 [mcp_servers.github]
 command = "npx"
 args = ["-y", "@modelcontextprotocol/server-github"]
-enabled = false
+enabled = true
 
 [mcp_servers.github.env]
 GITHUB_PERSONAL_ACCESS_TOKEN = "••••7f3a"
`;

const REGISTRY_DIFF = `--- a/Users/demo/.agent-hub/registry.json
+++ b/Users/demo/.agent-hub/registry.json
@@ -18,7 +18,7 @@
         "claude-code": { "enabled": true },
-        "codex": { "enabled": false }
+        "codex": { "enabled": true }
       }
     }
   }
`;

export const changePlanFixture: ChangePlan = {
  id: "plan_20261130_001",
  createdAt: "2026-11-30T16:15:00Z",
  expiresAt: "2026-11-30T16:25:00Z",
  operations: [
    {
      kind: "mcp.toggle",
      summary: "Enable 'github' MCP server in Codex",
      harnessId: "codex",
      subject: "github",
    },
    {
      kind: "skill.assign",
      summary: "Link 'commit-helper' skill in Claude Code",
      harnessId: "claude-code",
      subject: "commit-helper",
    },
  ],
  changes: [
    {
      path: "/Users/demo/.codex/config.toml",
      kind: "modify",
      beforeHash:
        "3b7c8e9f0123456789abcdef0123456789abcdef0123456789abcdef01234567",
      before: CODEX_CONFIG_BEFORE,
      after: CODEX_CONFIG_AFTER,
      harnessId: "codex",
      diff: CODEX_CONFIG_DIFF,
    },
    {
      path: "/Users/demo/.claude/skills/commit-helper",
      kind: "symlink",
      beforeHash: null,
      linkTarget: "/Users/demo/.agent-hub/skills/commit-helper",
      harnessId: "claude-code",
    },
    {
      path: "/Users/demo/.agent-hub/registry.json",
      kind: "modify",
      beforeHash:
        "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b",
      diff: REGISTRY_DIFF,
    },
  ],
  diagnostics: [
    {
      code: "CODEX_RESTART_REQUIRED",
      severity: "info",
      message:
        "Restart Codex or reload configuration for MCP changes to take effect.",
      harnessId: "codex",
    },
  ],
  blocking: false,
};

export const applyResultFixture: ApplyResult = {
  planId: "plan_20261130_001",
  backupId: "2026-11-30T16-20-00Z_ab12",
  appliedAt: "2026-11-30T16:20:00Z",
  changed: [
    "/Users/demo/.codex/config.toml",
    "/Users/demo/.claude/skills/commit-helper",
    "/Users/demo/.agent-hub/registry.json",
  ],
};
