import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { parse, resolve } from "node:path";
import {
  AgentHubError,
  type DiscoveredSkill,
  type SkillSource,
} from "@agent-hub/contracts";
import type { SourceInspection } from "../sources/index.js";

export const DEFAULT_SOURCE_STAGING_TTL_MS = 30 * 60_000;

export interface StagedSkillSource {
  readonly sourceId: string;
  readonly resolved: SkillSource;
  readonly stagingDir: string;
  readonly skills: DiscoveredSkill[];
  readonly treeShas?: ReadonlyMap<string, string>;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface SourceStagingOptions {
  ttlMs?: number;
  now?: () => number;
  cleanupDir?: (dir: string) => Promise<void>;
}

export interface SourceStaging {
  put(inspection: SourceInspection): StagedSkillSource;
  get(sourceId: string): StagedSkillSource;
  remove(sourceId: string): Promise<boolean>;
  prune(): Promise<number>;
  dispose(): Promise<void>;
}

interface StoredStagingEntry {
  readonly source: StagedSkillSource;
  readonly expiresAtMs: number;
  readonly removable: boolean;
}

function isRemovableStagingDir(inspection: SourceInspection): boolean {
  const stagingPath = inspection.stagingDir;
  if (!stagingPath || stagingPath.includes("\0")) return false;
  const resolvedStaging = resolve(stagingPath);
  if (resolvedStaging === parse(resolvedStaging).root) return false;

  if (inspection.resolved.kind === "local") {
    if (inspection.resolved.mode === "link") return false;
    return resolvedStaging !== resolve(inspection.resolved.path);
  }

  return inspection.resolved.kind === "github";
}

async function defaultCleanupDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}

export function createSourceStaging({
  ttlMs = DEFAULT_SOURCE_STAGING_TTL_MS,
  now = Date.now,
  cleanupDir = defaultCleanupDir,
}: SourceStagingOptions = {}): SourceStaging {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new AgentHubError(
      "VALIDATION",
      "Source staging TTL must be a positive finite number.",
    );
  }

  const entries = new Map<string, StoredStagingEntry>();
  const expiredIds = new Set<string>();
  const pendingCleanups = new Set<Promise<void>>();

  function scheduleCleanup(dir: string): Promise<void> {
    const task = Promise.resolve()
      .then(() => cleanupDir(dir))
      .catch(() => {
        // Ephemeral staging cleanup is best-effort.
      })
      .finally(() => {
        pendingCleanups.delete(task);
      });
    pendingCleanups.add(task);
    return task;
  }

  async function waitForPendingCleanups(): Promise<void> {
    while (pendingCleanups.size > 0) {
      await Promise.all([...pendingCleanups]);
    }
  }

  function expireEntry(sourceId: string, entry: StoredStagingEntry): void {
    entries.delete(sourceId);
    expiredIds.add(sourceId);
    if (entry.removable) {
      scheduleCleanup(entry.source.stagingDir);
    }
  }

  function pruneExpired(timestamp: number): number {
    let pruned = 0;
    for (const [sourceId, entry] of entries) {
      if (timestamp >= entry.expiresAtMs) {
        expireEntry(sourceId, entry);
        pruned += 1;
      }
    }
    return pruned;
  }

  return {
    put(inspection) {
      const timestamp = now();
      pruneExpired(timestamp);

      const sourceId = randomUUID();
      const expiresAtMs = timestamp + ttlMs;
      const source: StagedSkillSource = {
        sourceId,
        resolved: structuredClone(inspection.resolved),
        stagingDir: resolve(inspection.stagingDir),
        skills: structuredClone(inspection.skills),
        ...(inspection.treeShas && { treeShas: new Map(inspection.treeShas) }),
        createdAt: new Date(timestamp).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
      };

      entries.set(sourceId, {
        source,
        expiresAtMs,
        removable: isRemovableStagingDir(inspection),
      });

      return structuredClone(source);
    },

    get(sourceId) {
      const entry = entries.get(sourceId);
      if (entry) {
        if (now() < entry.expiresAtMs) {
          return structuredClone(entry.source);
        }
        expireEntry(sourceId, entry);
      }

      if (expiredIds.has(sourceId)) {
        throw new AgentHubError(
          "NOT_FOUND",
          "Inspected skill source has expired. Inspect the source again.",
        );
      }

      throw new AgentHubError("NOT_FOUND", "Inspected skill source not found.");
    },

    async remove(sourceId) {
      const entry = entries.get(sourceId);
      if (!entry) return false;
      entries.delete(sourceId);
      if (entry.removable) {
        await scheduleCleanup(entry.source.stagingDir);
      }
      return true;
    },

    async prune() {
      const pruned = pruneExpired(now());
      await waitForPendingCleanups();
      return pruned;
    },

    async dispose() {
      for (const entry of entries.values()) {
        if (entry.removable) {
          scheduleCleanup(entry.source.stagingDir);
        }
      }
      entries.clear();
      await waitForPendingCleanups();
    },
  };
}
