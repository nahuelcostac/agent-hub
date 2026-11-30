import { join, resolve } from "node:path";
import type { Environment, HarnessPaths } from "@agent-hub/core";

export function resolvePaths(env: Environment): HarnessPaths {
  const defaultConfigRoot = join(env.homeDir, ".claude");
  const rawConfigDir = env.env.CLAUDE_CONFIG_DIR?.trim();
  const configRoot = rawConfigDir
    ? resolve(env.homeDir, rawConfigDir)
    : defaultConfigRoot;

  // Claude Code relocates .claude.json into $CLAUDE_CONFIG_DIR/.claude.json whenever
  // CLAUDE_CONFIG_DIR is set, ignoring ~/.claude.json (verified against 2.1.332 in #18).
  // In sandbox mode, createEnvironment() populates CLAUDE_CONFIG_DIR=<home>/.claude by
  // default when unset, whereas standard sandbox fixtures place .claude.json at HOME.
  const isRelocated =
    Boolean(rawConfigDir) && (!env.sandbox || configRoot !== defaultConfigRoot);

  const skillsDir = join(configRoot, "skills");
  const settingsFile = join(configRoot, "settings.json");
  const mcpFile = isRelocated
    ? join(configRoot, ".claude.json")
    : join(env.homeDir, ".claude.json");

  return {
    configRoot,
    skillsDir,
    extraSkillDirs: [],
    files: {
      settings: settingsFile,
      mcp: mcpFile,
    },
    writableRoots: isRelocated ? [configRoot] : [configRoot, mcpFile],
    neverTouch: [
      join(configRoot, ".credentials.json"),
      join(configRoot, "projects"),
      join(configRoot, "sessions"),
      join(configRoot, "history.jsonl"),
      join(configRoot, "file-history"),
      join(configRoot, "cache"),
      join(configRoot, "plugins"),
      join(skillsDir, "synced"),
    ],
  };
}
