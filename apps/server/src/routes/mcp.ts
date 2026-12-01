import { apiRoutes } from "@agent-hub/contracts";
import type { Hono } from "hono";
import { readJsonBody } from "../errors.js";
import type { ServerServices } from "../services.js";

export function mountMcpRoutes(
  app: Hono,
  { catalog, mcp, plans }: ServerServices,
): void {
  app.get(apiRoutes.listMcpServers.path, async (c) =>
    c.json(await catalog.mcp()),
  );
  app.post(apiRoutes.planMcpUpsert.path, async (c) => {
    const body = await readJsonBody(c, apiRoutes.planMcpUpsert.request);
    return c.json(await plans.toDto(await mcp.planUpsert(body)));
  });
  app.post(apiRoutes.planMcpToggle.path, async (c) => {
    const body = await readJsonBody(c, apiRoutes.planMcpToggle.request);
    return c.json(await plans.toDto(await mcp.planToggle(body)));
  });
  app.post(apiRoutes.planMcpRemove.path, async (c) => {
    const body = await readJsonBody(c, apiRoutes.planMcpRemove.request);
    return c.json(await plans.toDto(await mcp.planRemove(body)));
  });
  app.post(apiRoutes.planMcpImport.path, async (c) => {
    const body = await readJsonBody(c, apiRoutes.planMcpImport.request);
    return c.json(await plans.toDto(await mcp.planImport(body)));
  });
}
