import { describe, expect, expectTypeOf, it } from "vitest";
import {
  BACKUP_FILE_KINDS,
  type BackupSummary,
  backupSummarySchema,
} from "./backup.js";

describe("backupSummarySchema", () => {
  const validBackup: BackupSummary = {
    id: "2026-11-30T16-20-00Z_ab12",
    createdAt: "2026-11-30T16:20:00Z",
    reason: "Enable 'pdf' in Codex",
    planId: "plan_01",
    files: [
      {
        path: "/home/user/.codex/config.toml",
        existed: true,
        kind: "file",
      },
      {
        path: "/home/user/.agents/skills/pdf",
        existed: false,
        kind: "symlink",
      },
      {
        path: "/home/user/.agent-hub/skills/pdf",
        existed: false,
        kind: "dir",
      },
    ],
  };

  it.each([
    ["plan-linked backup", validBackup],
    [
      "manual backup without planId",
      {
        id: "2026-11-30T16-25-00Z_cd34",
        createdAt: "2026-11-30T16:25:00Z",
        reason: "manual",
        files: [],
      },
    ],
  ])("accepts valid BackupSummary (%s)", (_label, input) => {
    const result = backupSummarySchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<BackupSummary>();
    }
  });

  it("exposes supported backup file kinds", () => {
    expect(BACKUP_FILE_KINDS).toEqual(["file", "symlink", "dir"]);
  });

  it.each([
    ["empty id", { ...validBackup, id: "" }],
    ["invalid createdAt", { ...validBackup, createdAt: "2026/11/30" }],
    ["empty planId", { ...validBackup, planId: "" }],
    [
      "invalid file kind",
      {
        ...validBackup,
        files: [{ path: "/tmp/a", existed: true, kind: "socket" }],
      },
    ],
    [
      "empty file path",
      {
        ...validBackup,
        files: [{ path: "", existed: true, kind: "file" }],
      },
    ],
  ])("rejects invalid BackupSummary (%s)", (_label, input) => {
    expect(backupSummarySchema.safeParse(input).success).toBe(false);
  });
});
