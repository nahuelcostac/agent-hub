import type { HarnessInfo } from "../model/harness.js";

export const harnessesFixture: HarnessInfo[] = [
  {
    id: "claude-code",
    displayName: "Claude Code",
    installed: true,
    version: "2.1.332",
    binaryPath: "/usr/local/bin/claude",
    configRoot: "/Users/demo/.claude",
    files: {
      settings: "/Users/demo/.claude/settings.json",
      mcp: "/Users/demo/.claude.json",
      skillsDir: "/Users/demo/.claude/skills",
    },
    capabilities: {
      skills: {
        install: true,
        toggle: true,
      },
      mcp: {
        transports: ["stdio", "http", "sse"],
        disableInPlace: false,
      },
    },
    docsUrl: "https://code.claude.com/docs/en/skills",
    diagnostics: [],
  },
  {
    id: "codex",
    displayName: "Codex",
    installed: true,
    version: "0.166.0",
    binaryPath: "/usr/local/bin/codex",
    configRoot: "/Users/demo/.codex",
    files: {
      config: "/Users/demo/.codex/config.toml",
      mcp: "/Users/demo/.codex/config.toml",
      skillsDir: "/Users/demo/.agents/skills",
      legacySkillsDir: "/Users/demo/.codex/skills",
    },
    capabilities: {
      skills: {
        install: true,
        toggle: true,
      },
      mcp: {
        transports: ["stdio", "http"],
        disableInPlace: true,
      },
    },
    docsUrl: "https://developers.openai.com/codex/skills",
    diagnostics: [
      {
        code: "LEGACY_SKILLS_DIR_DETECTED",
        severity: "info",
        message:
          "Legacy Codex skills directory detected; skills there are shown read-only.",
        harnessId: "codex",
        path: "/Users/demo/.codex/skills",
      },
    ],
  },
];
