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

// Apply and plan storage.

export {
  type ApplyEngine,
  createApplyEngine,
  createPlanStore,
  type PlanStore,
} from "./apply/index.js";
