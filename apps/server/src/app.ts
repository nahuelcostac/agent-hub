import { AgentHubError, API_BASE_PATH } from "@agent-hub/contracts";
import type { Environment } from "@agent-hub/core";
import { Hono } from "hono";
import { handleError } from "./errors.js";
import { mountRoutes } from "./routes/index.js";
import { localhostOnly, requireToken } from "./security.js";
import { createWebHandler } from "./static.js";

export interface ServerServices {
  environment: Environment;
}

export interface AppOptions {
  services?: ServerServices;
  token: string;
  port: number;
  webRoot?: string;
}

export function createApp({
  services,
  token,
  port,
  webRoot,
}: AppOptions): Hono {
  const app = new Hono();
  const serveWeb = createWebHandler(token, webRoot);
  app.onError(handleError);
  app.use("*", localhostOnly(port));
  app.use(`${API_BASE_PATH}/*`, requireToken(token));
  mountRoutes(app, services);
  app.notFound((c) => {
    const path = c.req.path;
    if (path === API_BASE_PATH || path.startsWith(`${API_BASE_PATH}/`)) {
      return handleError(
        new AgentHubError("NOT_FOUND", "API route not found."),
        c,
      );
    }
    if (c.req.method === "GET" || c.req.method === "HEAD") {
      return serveWeb(c);
    }
    return c.text("Not found.", 404);
  });
  return app;
}
