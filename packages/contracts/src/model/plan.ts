import { z } from "zod";
import {
  diagnosticSchema,
  harnessIdSchema,
  isoDateTimeSchema,
} from "./common.js";

export const FILE_CHANGE_KINDS = [
  "create",
  "modify",
  "delete",
  "symlink",
  "unlink",
  "mkdir",
  "copy-dir",
  "remove-dir",
] as const;

export const fileChangeKindSchema = z.enum(FILE_CHANGE_KINDS);

export type FileChangeKind = z.infer<typeof fileChangeKindSchema>;

export const fileChangeSchema = z.object({
  path: z.string().min(1),
  kind: fileChangeKindSchema,
  beforeHash: z.string().nullable(),
  before: z.string().nullable().optional(),
  after: z.string().nullable().optional(),
  linkTarget: z.string().min(1).optional(),
  sourceDir: z.string().min(1).optional(),
  harnessId: harnessIdSchema.optional(),
  diff: z.string().optional(),
});

export type FileChange = z.infer<typeof fileChangeSchema>;

export const plannedOperationSchema = z.object({
  kind: z.string().min(1),
  summary: z.string().min(1),
  harnessId: harnessIdSchema.optional(),
  subject: z.string().optional(),
});

export type PlannedOperation = z.infer<typeof plannedOperationSchema>;

export const changePlanSchema = z.object({
  id: z.string().min(1),
  createdAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema,
  operations: z.array(plannedOperationSchema),
  changes: z.array(fileChangeSchema),
  diagnostics: z.array(diagnosticSchema),
  blocking: z.boolean(),
});

export type ChangePlan = z.infer<typeof changePlanSchema>;

export const applyResultSchema = z.object({
  planId: z.string().min(1),
  backupId: z.string().min(1),
  appliedAt: isoDateTimeSchema,
  changed: z.array(z.string().min(1)),
});

export type ApplyResult = z.infer<typeof applyResultSchema>;
