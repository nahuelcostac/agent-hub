import { z } from "zod";
import { isoDateTimeSchema } from "./common.js";

export const BACKUP_FILE_KINDS = ["file", "symlink", "dir"] as const;

export const backupFileEntrySchema = z.object({
  path: z.string().min(1),
  existed: z.boolean(),
  kind: z.enum(BACKUP_FILE_KINDS),
});

export const backupSummarySchema = z.object({
  id: z.string().min(1),
  createdAt: isoDateTimeSchema,
  reason: z.string(),
  planId: z.string().min(1).optional(),
  files: z.array(backupFileEntrySchema),
});

export type BackupSummary = z.infer<typeof backupSummarySchema>;
