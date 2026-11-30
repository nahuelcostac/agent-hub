export {};

import { createRequire } from "node:module";
import { apiRoutes, type HealthResponse } from "@agent-hub/contracts";
import type { Hono } from "hono";
import type { ServerServices } from "../app.js";

const { version } = createRequire(import.meta.url)("../../package.json") as {
  version: string;
};

export function mountRoutes(app: Hono, _services?: ServerServices): void {
  app.get(apiRoutes.getHealth.path, (c) =>
    c.json({ ok: true, version } satisfies HealthResponse),
  );
}
