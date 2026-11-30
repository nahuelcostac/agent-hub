import { AgentHubError, type HarnessId } from "@agent-hub/contracts";
import type { HarnessAdapter } from "./types.js";

export interface AdapterRegistry {
  register(adapter: HarnessAdapter): void;
  get(id: HarnessId): HarnessAdapter;
  list(): HarnessAdapter[];
}

export function createAdapterRegistry(): AdapterRegistry {
  const adapters = new Map<HarnessId, HarnessAdapter>();
  return {
    register(adapter) {
      adapters.set(adapter.id, adapter);
    },
    get(id) {
      const adapter = adapters.get(id);
      if (!adapter) {
        throw new AgentHubError("NOT_FOUND", `Unknown harness adapter: ${id}`);
      }
      return adapter;
    },
    list() {
      return [...adapters.values()];
    },
  };
}
