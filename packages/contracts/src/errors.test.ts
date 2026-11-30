import { describe, expect, it } from "vitest";
import { AgentHubError } from "./errors.js";
import { apiErrorSchema, type Diagnostic } from "./model/common.js";

describe("AgentHubError", () => {
  it("constructs an Error with code and message", () => {
    const err = new AgentHubError("NOT_FOUND", "Plan not found");

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(AgentHubError);
    expect(err.name).toBe("AgentHubError");
    expect(err.code).toBe("NOT_FOUND");
    expect(err.message).toBe("Plan not found");
    expect(err.details).toBeUndefined();
    expect(err.diagnostics).toBeUndefined();
  });

  it("stores optional details, diagnostics, and cause", () => {
    const cause = new Error("root cause");
    const diagnostics: Diagnostic[] = [
      {
        code: "SKILL_NAME_INVALID",
        severity: "error",
        message: "Invalid skill name",
        field: "name",
      },
    ];
    const err = new AgentHubError("VALIDATION", "Invalid request", {
      details: { field: "name" },
      diagnostics,
      cause,
    });

    expect(err.code).toBe("VALIDATION");
    expect(err.details).toEqual({ field: "name" });
    expect(err.diagnostics).toEqual(diagnostics);
    expect(err.cause).toBe(cause);
  });

  it("serializes to a schema-valid ApiError", () => {
    const minimal = new AgentHubError("PLAN_STALE", "File changed on disk");
    expect(apiErrorSchema.parse(minimal.toApiError())).toEqual({
      error: {
        code: "PLAN_STALE",
        message: "File changed on disk",
      },
    });

    const rich = new AgentHubError("CONFLICT", "Duplicate skill", {
      details: { skill: "pdf" },
      diagnostics: [
        {
          code: "CONFLICT",
          severity: "error",
          message: "Existing directory differs",
          harnessId: "codex",
        },
      ],
    });
    expect(apiErrorSchema.parse(rich.toApiError())).toEqual({
      error: {
        code: "CONFLICT",
        message: "Duplicate skill",
        details: { skill: "pdf" },
        diagnostics: [
          {
            code: "CONFLICT",
            severity: "error",
            message: "Existing directory differs",
            harnessId: "codex",
          },
        ],
      },
    });
  });
});
