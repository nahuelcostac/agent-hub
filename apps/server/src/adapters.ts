export {};

import { createClaudeCodeAdapter } from "@agent-hub/adapter-claude-code";
import { createCodexAdapter } from "@agent-hub/adapter-codex";

export const adapters = [] as const;

export const registeredAdapters = [
  ...adapters,
  createClaudeCodeAdapter(),
  createCodexAdapter(),
] as const;
