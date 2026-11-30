import { randomUUID } from "node:crypto";
import { AgentHubError, type ChangePlan } from "@agent-hub/contracts";

type PlanInput = Pick<ChangePlan, "operations" | "changes" | "diagnostics">;

export interface PlanStore {
  create(input: PlanInput): ChangePlan;
  get(id: string): ChangePlan;
  markApplied(id: string): void;
}

export function createPlanStore({
  ttlMs = 10 * 60_000,
  now = Date.now,
}: {
  ttlMs?: number;
  now?: () => number;
} = {}): PlanStore {
  const pending = new Map<string, ChangePlan>();
  const expired = new Set<string>();
  const applied = new Set<string>();

  function getPending(id: string): ChangePlan {
    if (applied.has(id))
      throw new AgentHubError("CONFLICT", "Plan has already been applied.");
    const plan = pending.get(id);
    if (plan && now() < Date.parse(plan.expiresAt)) return plan;
    if (plan) {
      pending.delete(id);
      expired.add(id);
    }
    if (expired.has(id))
      throw new AgentHubError("PLAN_EXPIRED", "Plan has expired.");
    throw new AgentHubError("NOT_FOUND", "Plan not found.");
  }

  return {
    create({ operations, changes, diagnostics }) {
      const timestamp = now();
      const plan: ChangePlan = {
        ...structuredClone({ operations, changes, diagnostics }),
        id: randomUUID(),
        createdAt: new Date(timestamp).toISOString(),
        expiresAt: new Date(timestamp + ttlMs).toISOString(),
        blocking: diagnostics.some(({ severity }) => severity === "error"),
      };
      for (const [id, current] of pending) {
        if (timestamp >= Date.parse(current.expiresAt)) {
          pending.delete(id);
          expired.add(id);
        }
      }
      pending.set(plan.id, plan);
      return structuredClone(plan);
    },
    get(id) {
      return structuredClone(getPending(id));
    },
    markApplied(id) {
      getPending(id);
      pending.delete(id);
      applied.add(id);
    },
  };
}
