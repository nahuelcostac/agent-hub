export {};

import { createRequire } from "node:module";
import { apiRoutes, type HealthResponse } from "@agent-hub/contracts";
import type { Hono } from "hono";
import type { ServerServices } from "../app.js";
import { mountBackupRoutes } from "./backups.js";
import { mountHarnessRoutes } from "./harnesses.js";
import { mountMcpRoutes } from "./mcp.js";
import { mountPlanRoutes } from "./plans.js";
import { mountSkillRoutes } from "./skills.js";

const { version } = createRequire(import.meta.url)("../../package.json") as {
  version: string;
};

export function mountRoutes(app: Hono, _services?: ServerServices): void {
  app.get(apiRoutes.getHealth.path, (c) =>
    c.json({ ok: true, version } satisfies HealthResponse),
  );
  if (_services) {
    mountPlanRoutes(app, _services);
    mountBackupRoutes(app, _services);
    mountHarnessRoutes(app, _services);
    mountSkillRoutes(app, _services);
    mountMcpRoutes(app, _services);
  }
}
