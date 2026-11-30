import { join, resolve } from "node:path";
import type { Environment, HarnessPaths } from "@agent-hub/core";

export function resolvePaths(env: Environment): HarnessPaths {
  const configRoot = resolve(env.env.CODEX_HOME || join(env.homeDir, ".codex"));
  const config = join(configRoot, "config.toml");
  const skillsDir = join(env.homeDir, ".agents", "skills");
  const legacySkillsDir = join(configRoot, "skills");
  const sqliteFiles = ["state_5.sqlite", "logs_1.sqlite"].flatMap((file) => [
    file,
    `${file}-wal`,
    `${file}-shm`,
  ]);
  return {
    configRoot,
    skillsDir,
    extraSkillDirs: [{ dir: legacySkillsDir, readOnly: true }],
    files: { config },
    // PathGuard uses literal paths. This allowlist also excludes all other
    // SQLite and memory files, including future names.
    writableRoots: [config, skillsDir],
    neverTouch: [
      ...[
        "auth.json",
        "history.jsonl",
        "log",
        "sessions",
        "rules",
        "memories",
        ...sqliteFiles,
      ].map((file) => join(configRoot, file)),
      legacySkillsDir,
    ],
  };
}
