// biome-ignore lint/complexity/noUselessEmptyExport assist/source/organizeImports: Preserve the existing barrel line.
export {};

import type { Environment, PathGuard } from "./environment/index.js";

export { createEnvironment, createPathGuard } from "./environment/index.js";
export * from "./planning/index.js";
export type { Environment, PathGuard };

// Keep backup exports in a separate group so this barrel stays append-only.

export { type BackupService, createBackupService } from "./backup/index.js";

import {
  type AdapterContext,
  type AdapterRegistry,
  createAdapterContext,
  createAdapterRegistry,
  type HarnessAdapter,
  type HarnessPaths,
} from "./adapters/index.js";

export {
  type AdapterContext,
  type AdapterRegistry,
  createAdapterContext,
  createAdapterRegistry,
  type HarnessAdapter,
  type HarnessPaths,
};

export {
  collectSecrets,
  isSecretKey,
  looksLikeSecret,
  REDACTION_MASK,
  redactMcpServer,
  redactText,
  redactValue,
} from "./secrets/index.js";
