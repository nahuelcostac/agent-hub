import { apiRoutes } from "@agent-hub/contracts";
import type { Hono } from "hono";
import type { ServerServices } from "../services.js";

export function mountPlanRoutes(app: Hono, { plans }: ServerServices): void {
  app.get(apiRoutes.getPlan.path, async (c) =>
    c.json(await plans.toDto(plans.get(c.req.param("id")))),
  );
  app.post(apiRoutes.applyPlan.path, async (c) =>
    c.json(await plans.apply(c.req.param("id"))),
  );
}
