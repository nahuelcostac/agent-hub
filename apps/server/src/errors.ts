import { AgentHubError, type ErrorCode } from "@agent-hub/contracts";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

const ERROR_STATUS = {
  VALIDATION: 400,
  UNAUTHORIZED: 401,
  PATH_FORBIDDEN: 403,
  NOT_FOUND: 404,
  HARNESS_NOT_INSTALLED: 404,
  CONFLICT: 409,
  PLAN_STALE: 409,
  PLAN_EXPIRED: 410,
  SOURCE_FETCH_FAILED: 502,
  INTERNAL: 500,
} satisfies Record<ErrorCode, ContentfulStatusCode>;

export function handleError(error: unknown, c: Context): Response {
  const publicError =
    error instanceof AgentHubError
      ? error
      : new AgentHubError("INTERNAL", "An internal error occurred.");
  return c.json(publicError.toApiError(), ERROR_STATUS[publicError.code]);
}

export async function readJsonBody<T>(
  c: Context,
  schema: {
    safeParseAsync(
      input: unknown,
    ): Promise<{ success: true; data: T } | { success: false }>;
  },
): Promise<T> {
  let body: unknown;
  try {
    body = await c.req.json<unknown>();
  } catch {
    throw new AgentHubError("VALIDATION", "Request body must be valid JSON.");
  }

  const result = await schema.safeParseAsync(body);
  if (!result.success) {
    throw new AgentHubError(
      "VALIDATION",
      "Request body does not match the expected schema.",
    );
  }
  return result.data;
}
