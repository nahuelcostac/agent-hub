import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type ApplyResult,
  applyResultSchema,
  type ChangePlan,
  changePlanSchema,
  FILE_CHANGE_KINDS,
  type FileChange,
  type FileChangeKind,
  fileChangeKindSchema,
  fileChangeSchema,
  type PlannedOperation,
  plannedOperationSchema,
} from "./plan.js";

const validChange: FileChange = {
  path: "/home/user/.codex/config.toml",
  kind: "modify",
  beforeHash: "abc123",
  before: "enabled = true\n",
  after: "enabled = false\n",
  harnessId: "codex",
  diff: "--- a/config.toml\n+++ b/config.toml\n",
};

const validOperation: PlannedOperation = {
  kind: "skill.toggle",
  summary: "Enable 'pdf' in Codex",
  harnessId: "codex",
  subject: "pdf",
};

describe("fileChangeKindSchema", () => {
  it.each(FILE_CHANGE_KINDS)("accepts valid FileChangeKind: %s", (kind) => {
    const result = fileChangeKindSchema.safeParse(kind);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<FileChangeKind>();
    }
  });

  it.each(["rename", "chmod", "", null])(
    "rejects invalid FileChangeKind: %o",
    (kind) => {
      expect(fileChangeKindSchema.safeParse(kind).success).toBe(false);
    },
  );
});

describe("fileChangeSchema", () => {
  it.each([
    ["modify text file", validChange],
    [
      "create symlink with null beforeHash",
      {
        path: "/home/user/.claude/skills/pdf",
        kind: "symlink",
        beforeHash: null,
        linkTarget: "/home/user/.agent-hub/skills/pdf",
        harnessId: "claude-code",
      },
    ],
    [
      "copy directory",
      {
        path: "/home/user/.agent-hub/skills/pdf",
        kind: "copy-dir",
        beforeHash: null,
        sourceDir: "/tmp/staging/pdf",
      },
    ],
    [
      "delete file with null after",
      {
        path: "/home/user/.claude/skills/old",
        kind: "delete",
        beforeHash: "deadbeef",
        before: "old content",
        after: null,
      },
    ],
  ])("accepts valid FileChange (%s)", (_label, input) => {
    const result = fileChangeSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<FileChange>();
    }
  });

  it.each([
    ["missing beforeHash", { path: "/tmp/a", kind: "create" }],
    ["empty path", { path: "", kind: "create", beforeHash: null }],
    ["invalid kind", { path: "/tmp/a", kind: "rename", beforeHash: null }],
    [
      "empty linkTarget",
      { path: "/tmp/a", kind: "symlink", beforeHash: null, linkTarget: "" },
    ],
  ])("rejects invalid FileChange (%s)", (_label, input) => {
    expect(fileChangeSchema.safeParse(input).success).toBe(false);
  });
});

describe("plannedOperationSchema", () => {
  it.each([
    ["full operation", validOperation],
    [
      "minimal operation",
      { kind: "backup.restore", summary: "Restore backup" },
    ],
  ])("accepts valid PlannedOperation (%s)", (_label, input) => {
    const result = plannedOperationSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<PlannedOperation>();
    }
  });

  it.each([
    ["empty kind", { kind: "", summary: "Do something" }],
    ["empty summary", { kind: "skill.install", summary: "" }],
  ])("rejects invalid PlannedOperation (%s)", (_label, input) => {
    expect(plannedOperationSchema.safeParse(input).success).toBe(false);
  });
});

describe("changePlanSchema", () => {
  const validPlan: ChangePlan = {
    id: "plan_01",
    createdAt: "2026-11-30T16:20:00Z",
    expiresAt: "2026-11-30T16:30:00Z",
    operations: [validOperation],
    changes: [validChange],
    diagnostics: [],
    blocking: false,
  };

  it.each([
    ["valid non-blocking plan", validPlan],
    [
      "blocking plan with error diagnostic",
      {
        ...validPlan,
        blocking: true,
        diagnostics: [
          {
            code: "CONFLICT",
            severity: "error",
            message: "Skill already exists with different content",
          },
        ],
      },
    ],
  ])("accepts valid ChangePlan (%s)", (_label, input) => {
    const result = changePlanSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<ChangePlan>();
    }
  });

  it.each([
    ["empty id", { ...validPlan, id: "" }],
    ["invalid createdAt", { ...validPlan, createdAt: "bad" }],
    ["invalid expiresAt", { ...validPlan, expiresAt: "bad" }],
    ["non-boolean blocking", { ...validPlan, blocking: "false" }],
  ])("rejects invalid ChangePlan (%s)", (_label, input) => {
    expect(changePlanSchema.safeParse(input).success).toBe(false);
  });
});

describe("applyResultSchema", () => {
  const validResult: ApplyResult = {
    planId: "plan_01",
    backupId: "2026-11-30T16-20-00Z_ab12",
    appliedAt: "2026-11-30T16:21:00Z",
    changed: ["/home/user/.codex/config.toml"],
  };

  it.each([
    ["with changed paths", validResult],
    ["with no changed paths", { ...validResult, changed: [] }],
  ])("accepts valid ApplyResult (%s)", (_label, input) => {
    const result = applyResultSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<ApplyResult>();
    }
  });

  it.each([
    ["empty planId", { ...validResult, planId: "" }],
    ["empty backupId", { ...validResult, backupId: "" }],
    ["invalid appliedAt", { ...validResult, appliedAt: "now" }],
    ["empty changed entry", { ...validResult, changed: [""] }],
  ])("rejects invalid ApplyResult (%s)", (_label, input) => {
    expect(applyResultSchema.safeParse(input).success).toBe(false);
  });
});
