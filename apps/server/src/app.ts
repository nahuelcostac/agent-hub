import { AgentHubError, API_BASE_PATH } from "@agent-hub/contracts";
import { Hono } from "hono";
import { handleError } from "./errors.js";
import { mountRoutes } from "./routes/index.js";
import { localhostOnly, requireToken } from "./security.js";
import { createServerServices, type ServerServices } from "./services.js";
import { createWebHandler } from "./static.js";

export type { ServerServices } from "./services.js";

export interface AppOptions {
  services?: ServerServices | Pick<ServerServices, "environment">;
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
  mountRoutes(
    app,
    services &&
      ("plans" in services
        ? services
        : createServerServices(services.environment)),
  );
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
