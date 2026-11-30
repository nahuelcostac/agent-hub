import type { BackupSummary } from "../model/backup.js";

export const backupsFixture: BackupSummary[] = [
  {
    id: "2026-11-30T16-20-00Z_ab12",
    createdAt: "2026-11-30T16:20:00Z",
    reason: "Enable 'github' MCP server in Codex",
    planId: "plan_20261130_001",
    files: [
      {
        path: "/Users/demo/.codex/config.toml",
        existed: true,
        kind: "file",
      },
      {
        path: "/Users/demo/.claude/skills/commit-helper",
        existed: false,
        kind: "symlink",
      },
      {
        path: "/Users/demo/.agent-hub/registry.json",
        existed: true,
        kind: "file",
      },
    ],
  },
  {
    id: "2026-11-29T09-45-12Z_cd34",
    createdAt: "2026-11-29T09:45:12Z",
    reason: "manual",
    files: [
      {
        path: "/Users/demo/.claude/settings.json",
        existed: true,
        kind: "file",
      },
      {
        path: "/Users/demo/.claude.json",
        existed: true,
        kind: "file",
      },
      {
        path: "/Users/demo/.agents/skills/api-docs",
        existed: true,
        kind: "dir",
      },
    ],
  },
];

export const backupDetailFixture: BackupSummary = backupsFixture[0];
