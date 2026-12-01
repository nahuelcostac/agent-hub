import { apiRoutes } from "@agent-hub/contracts";
import type { Context, Hono } from "hono";
import type { ServerServices } from "../services.js";

export function mountHarnessRoutes(
  app: Hono,
  { catalog }: ServerServices,
): void {
  const detect = async (c: Context) => c.json(await catalog.harnesses());
  app.get(apiRoutes.listHarnesses.path, detect);
  app.post(apiRoutes.refreshHarnesses.path, detect);
}
