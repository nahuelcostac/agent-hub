import { createHash, timingSafeEqual } from "node:crypto";
import { AgentHubError, API_TOKEN_HEADER } from "@agent-hub/contracts";
import type { MiddlewareHandler } from "hono";
import { handleError } from "./errors.js";

export const LOOPBACK = "127.0.0.1";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function localhostOnly(port: number): MiddlewareHandler {
  const hosts = new Set([`${LOOPBACK}:${port}`, `localhost:${port}`]);
  const origins = new Set([...hosts].map((host) => `http://${host}`));

  return async (c, next) => {
    const host = c.req.header("Host");
    if (host === undefined || !hosts.has(host)) {
      throw new AgentHubError("PATH_FORBIDDEN", "Host is not allowed.");
    }

    const origin = c.req.header("Origin");
    if (
      !SAFE_METHODS.has(c.req.method) &&
      origin !== undefined &&
      !origins.has(origin)
    ) {
      throw new AgentHubError("PATH_FORBIDDEN", "Origin is not allowed.");
    }

    try {
      await next();
    } catch (error) {
      // Hono's error handler only receives Error instances.
      return handleError(error, c);
    }
  };
}

function tokenDigest(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}

export function requireToken(token: string): MiddlewareHandler {
  const expected = tokenDigest(token);

  return async (c, next) => {
    const provided = c.req.header(API_TOKEN_HEADER);
    if (
      provided === undefined ||
      !timingSafeEqual(expected, tokenDigest(provided))
    ) {
      throw new AgentHubError(
        "UNAUTHORIZED",
        "A valid Agent Hub token is required.",
      );
    }
    await next();
  };
}
