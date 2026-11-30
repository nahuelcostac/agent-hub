import { describe, expect, it } from "vitest";
import { createPlanStore } from "./index.js";

const emptyPlan = { operations: [], changes: [], diagnostics: [] };

describe("PlanStore", () => {
  it("uses an opaque ID and expires pending plans after ten minutes", () => {
    let now = Date.parse("2026-11-30T00:00:00Z");
    const store = createPlanStore({ now: () => now });
    const plan = store.create(emptyPlan);
    expect(store.create(emptyPlan).id).not.toBe(plan.id);
    expect(plan).toMatchObject({
      createdAt: "2026-11-30T00:00:00.000Z",
      expiresAt: "2026-11-30T00:10:00.000Z",
      blocking: false,
    });
    expect(() => store.get("unknown")).toThrow(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
    now += 599_999;
    expect(store.get(plan.id)).toEqual(plan);
    now++;
    expect(() => store.get(plan.id)).toThrow(
      expect.objectContaining({ code: "PLAN_EXPIRED" }),
    );
    expect(() => store.markApplied(plan.id)).toThrow(
      expect.objectContaining({ code: "PLAN_EXPIRED" }),
    );
  });

  it("blocks error diagnostics and keeps approved plans independent of caller edits", () => {
    const store = createPlanStore({ ttlMs: 1_000 });
    const plan = store.create({
      ...emptyPlan,
      diagnostics: [
        { code: "CONFLICT", severity: "warning", message: "Warning" },
      ],
    });
    expect(plan.blocking).toBe(false);
    plan.diagnostics[0].severity = "error";
    expect(store.get(plan.id).diagnostics[0].severity).toBe("warning");
    expect(store.create(plan).blocking).toBe(true);
  });

  it("reports an applied plan as a conflict even after its TTL", () => {
    let now = Date.now();
    const store = createPlanStore({ ttlMs: 5, now: () => now });
    const plan = store.create(emptyPlan);
    store.markApplied(plan.id);
    now += 10;
    expect(() => store.get(plan.id)).toThrow(
      expect.objectContaining({ code: "CONFLICT" }),
    );
    expect(() => store.markApplied(plan.id)).toThrow(
      expect.objectContaining({ code: "CONFLICT" }),
    );
  });
});
