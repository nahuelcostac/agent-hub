import { z } from "zod";

export const KNOWN_HARNESS_IDS = ["claude-code", "codex"] as const;

export const harnessIdSchema = z.union([
  z.enum(KNOWN_HARNESS_IDS),
  z.string().min(1) as z.ZodType<string & Record<never, never>>,
]);

export type HarnessId = z.infer<typeof harnessIdSchema>;

export const isoDateTimeSchema = z.iso.datetime({ offset: true });

export const SEVERITIES = ["info", "warning", "error"] as const;

export const severitySchema = z.enum(SEVERITIES);

export type Severity = z.infer<typeof severitySchema>;

export const diagnosticSchema = z.object({
  code: z.string().min(1),
  severity: severitySchema,
  message: z.string(),
  harnessId: harnessIdSchema.optional(),
  path: z.string().optional(),
  field: z.string().optional(),
});

export type Diagnostic = z.infer<typeof diagnosticSchema>;

export const ERROR_CODES = [
  "NOT_FOUND",
  "VALIDATION",
  "CONFLICT",
  "PLAN_STALE",
  "PLAN_EXPIRED",
  "PATH_FORBIDDEN",
  "HARNESS_NOT_INSTALLED",
  "SOURCE_FETCH_FAILED",
  "UNAUTHORIZED",
  "INTERNAL",
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);

export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const apiErrorSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    details: z.unknown().optional(),
    diagnostics: z.array(diagnosticSchema).optional(),
  }),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
