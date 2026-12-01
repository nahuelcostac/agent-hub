import { createClaudeCodeAdapter } from "@agent-hub/adapter-claude-code";
import { createCodexAdapter } from "@agent-hub/adapter-codex";
import type { HarnessAdapter } from "@agent-hub/core";

export const adapters: readonly HarnessAdapter[] = [
  createClaudeCodeAdapter(),
  createCodexAdapter(),
];
