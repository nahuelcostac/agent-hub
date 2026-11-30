import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type ApiError,
  apiErrorSchema,
  type Diagnostic,
  diagnosticSchema,
  ERROR_CODES,
  type ErrorCode,
  errorCodeSchema,
  type HarnessId,
  harnessIdSchema,
  KNOWN_HARNESS_IDS,
  SEVERITIES,
  type Severity,
  severitySchema,
} from "./common.js";

describe("harnessIdSchema", () => {
  it.each(["claude-code", "codex", "opencode", "gemini-cli", "custom_1"])(
    "accepts valid harness id: %s",
    (input) => {
      expect(harnessIdSchema.safeParse(input).success).toBe(true);
    },
  );

  it.each([
    ["empty string", ""],
    ["number", 42],
    ["null", null],
    ["undefined", undefined],
    ["object", { id: "codex" }],
  ])("rejects invalid harness id (%s)", (_label, input) => {
    expect(harnessIdSchema.safeParse(input).success).toBe(false);
  });

  it("exposes known harness ids and open string type", () => {
    expect(KNOWN_HARNESS_IDS).toEqual(["claude-code", "codex"]);
    const known: HarnessId = "claude-code";
    const extension: HarnessId = "opencode";
    expect(known).toBe("claude-code");
    expect(extension).toBe("opencode");
    expectTypeOf<"claude-code">().toExtend<HarnessId>();
    expectTypeOf<"codex">().toExtend<HarnessId>();
    expectTypeOf<string>().toExtend<HarnessId>();
    expectTypeOf<HarnessId>().toExtend<string>();
  });
});

describe("severitySchema", () => {
  it.each(SEVERITIES)("accepts valid severity: %s", (input) => {
    const result = severitySchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<Severity>();
    }
  });

  it.each(["warn", "fatal", "debug", "", 1, null, undefined])(
    "rejects invalid severity: %o",
    (input) => {
      expect(severitySchema.safeParse(input).success).toBe(false);
    },
  );
});

describe("diagnosticSchema", () => {
  it.each([
    [
      "minimal diagnostic",
      {
        code: "SKILL_NAME_INVALID",
        severity: "error",
        message: "Invalid skill directory name",
      },
    ],
    [
      "full diagnostic with optional fields",
      {
        code: "MCP_FIELD_UNSUPPORTED",
        severity: "warning",
        message: "cwd is not supported in Claude Code",
        harnessId: "claude-code",
        path: "/home/user/.claude.json",
        field: "transport.cwd",
      },
    ],
    [
      "diagnostic with extension harnessId",
      {
        code: "INFO_NOTE",
        severity: "info",
        message: "Using shared skills directory",
        harnessId: "opencode",
      },
    ],
  ])("accepts valid diagnostic (%s)", (_label, input) => {
    const result = diagnosticSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<Diagnostic>();
    }
  });

  it.each([
    [
      "empty code",
      { code: "", severity: "error", message: "Something failed" },
    ],
    ["missing message", { code: "ERR", severity: "info" }],
    [
      "invalid severity",
      { code: "ERR", severity: "critical", message: "Bad severity" },
    ],
    [
      "empty harnessId",
      { code: "ERR", severity: "warning", message: "Bad id", harnessId: "" },
    ],
    [
      "non-string path",
      { code: "ERR", severity: "info", message: "Bad path", path: 123 },
    ],
  ])("rejects invalid diagnostic (%s)", (_label, input) => {
    expect(diagnosticSchema.safeParse(input).success).toBe(false);
  });
});

describe("errorCodeSchema", () => {
  it.each(ERROR_CODES)("accepts valid error code: %s", (input) => {
    const result = errorCodeSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<ErrorCode>();
    }
  });

  it.each(["UNKNOWN", "BAD_REQUEST", "not_found", "", null, 404])(
    "rejects invalid error code: %o",
    (input) => {
      expect(errorCodeSchema.safeParse(input).success).toBe(false);
    },
  );
});

describe("apiErrorSchema", () => {
  it.each([
    [
      "minimal ApiError",
      {
        error: {
          code: "NOT_FOUND",
          message: "Plan not found",
        },
      },
    ],
    [
      "ApiError with details and diagnostics",
      {
        error: {
          code: "VALIDATION",
          message: "Validation failed",
          details: { field: "name" },
          diagnostics: [
            {
              code: "SKILL_NAME_INVALID",
              severity: "error",
              message: "Invalid name",
              field: "name",
            },
          ],
        },
      },
    ],
  ])("accepts valid ApiError (%s)", (_label, input) => {
    const result = apiErrorSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<ApiError>();
    }
  });

  it.each([
    ["missing error wrapper", { code: "INTERNAL", message: "boom" }],
    ["invalid code", { error: { code: "NOPE", message: "boom" } }],
    ["missing message", { error: { code: "INTERNAL" } }],
    [
      "invalid diagnostic entry",
      {
        error: {
          code: "VALIDATION",
          message: "fail",
          diagnostics: [{ code: "", severity: "error", message: "bad" }],
        },
      },
    ],
  ])("rejects invalid ApiError (%s)", (_label, input) => {
    expect(apiErrorSchema.safeParse(input).success).toBe(false);
  });
});
