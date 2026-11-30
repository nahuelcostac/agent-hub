import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type CatalogSkill,
  catalogSkillSchema,
  type DiscoveredSkill,
  discoveredSkillSchema,
  HARNESS_SKILL_STATES,
  type HarnessSkillState,
  harnessSkillStateSchema,
  type ManagedSkill,
  managedSkillSchema,
  SKILL_NAME_RE,
  type SkillManifest,
  type SkillPresence,
  type SkillSource,
  skillManifestSchema,
  skillNameSchema,
  skillPresenceSchema,
  skillSourceSchema,
} from "./skill.js";

const validManifest: SkillManifest = {
  name: "pdf-reader",
  description: "Read and summarize PDF documents",
  frontmatter: { name: "pdf-reader", description: "Read PDFs", custom: true },
};

const validGithubSource: SkillSource = {
  kind: "github",
  repo: "owner/repo",
  ref: "main",
  subpath: "skills/pdf-reader",
  commit: "0123456789abcdef",
  treeSha: "fedcba9876543210",
  url: "https://github.com/owner/repo",
};

describe("SKILL_NAME_RE & skillNameSchema", () => {
  it.each([
    "a",
    "0",
    "pdf",
    "my-skill",
    "my_skill.v2",
    "a1.b2_c3-d4",
    `a${"b".repeat(63)}`,
  ])("accepts valid skill name: %s", (name) => {
    expect(SKILL_NAME_RE.test(name)).toBe(true);
    expect(skillNameSchema.safeParse(name).success).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["uppercase", "MySkill"],
    ["leading dot", ".hidden"],
    ["parent traversal", ".."],
    ["leading hyphen", "-skill"],
    ["leading underscore", "_skill"],
    ["slash", "org/skill"],
    ["space", "my skill"],
    ["too long (65 chars)", `a${"b".repeat(64)}`],
  ])("rejects invalid skill name (%s)", (_label, name) => {
    expect(SKILL_NAME_RE.test(name)).toBe(false);
    expect(skillNameSchema.safeParse(name).success).toBe(false);
  });
});

describe("skillManifestSchema", () => {
  it.each([
    ["full manifest", validManifest],
    [
      "empty description and empty frontmatter",
      { name: "minimal", description: "", frontmatter: {} },
    ],
  ])("accepts valid SkillManifest (%s)", (_label, input) => {
    const result = skillManifestSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<SkillManifest>();
    }
  });

  it.each([
    ["empty name", { name: "", description: "desc", frontmatter: {} }],
    ["missing description", { name: "pdf", frontmatter: {} }],
    [
      "non-object frontmatter",
      { name: "pdf", description: "desc", frontmatter: [] },
    ],
  ])("rejects invalid SkillManifest (%s)", (_label, input) => {
    expect(skillManifestSchema.safeParse(input).success).toBe(false);
  });
});

describe("skillSourceSchema", () => {
  it.each([
    [
      "local link",
      { kind: "local", path: "/home/user/skills/pdf", mode: "link" },
    ],
    [
      "local copy",
      { kind: "local", path: "/home/user/skills/pdf", mode: "copy" },
    ],
    ["github full", validGithubSource],
    [
      "github minimal",
      {
        kind: "github",
        repo: "owner/repo",
        url: "https://github.com/owner/repo",
      },
    ],
    [
      "skills-cli",
      { kind: "skills-cli", lockEntry: { source: "vercel-labs/skills" } },
    ],
    ["unknown", { kind: "unknown" }],
  ])("accepts valid SkillSource (%s)", (_label, input) => {
    const result = skillSourceSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<SkillSource>();
    }
  });

  it.each([
    ["unsupported kind", { kind: "gitlab", url: "https://gitlab.com/a/b" }],
    ["local invalid mode", { kind: "local", path: "/tmp/a", mode: "move" }],
    ["local empty path", { kind: "local", path: "", mode: "link" }],
    [
      "github invalid url",
      { kind: "github", repo: "owner/repo", url: "not-a-url" },
    ],
    ["github missing repo", { kind: "github", url: "https://github.com/a/b" }],
    ["skills-cli missing lockEntry", { kind: "skills-cli" }],
  ])("rejects invalid SkillSource (%s)", (_label, input) => {
    expect(skillSourceSchema.safeParse(input).success).toBe(false);
  });
});

describe("managedSkillSchema", () => {
  const validManaged: ManagedSkill = {
    name: "pdf-reader",
    manifest: validManifest,
    source: validGithubSource,
    storePath: "/home/user/.agent-hub/skills/pdf-reader",
    contentHash: "e3b0c44298fc1c149afbf4c8996fb924",
    installedAt: "2026-11-30T16:20:00Z",
    updatedAt: "2026-11-30T17:20:00+01:00",
  };

  it("accepts valid ManagedSkill", () => {
    const result = managedSkillSchema.safeParse(validManaged);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<ManagedSkill>();
    }
  });

  it.each([
    ["invalid skill name", { ...validManaged, name: "Invalid_Name" }],
    ["invalid installedAt", { ...validManaged, installedAt: "yesterday" }],
    ["empty storePath", { ...validManaged, storePath: "" }],
    ["empty contentHash", { ...validManaged, contentHash: "" }],
  ])("rejects invalid ManagedSkill (%s)", (_label, input) => {
    expect(managedSkillSchema.safeParse(input).success).toBe(false);
  });
});

describe("harnessSkillStateSchema", () => {
  it.each(HARNESS_SKILL_STATES)("accepts valid state: %s", (state) => {
    const result = harnessSkillStateSchema.safeParse(state);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<HarnessSkillState>();
    }
  });

  it.each(["active", "off", "", null])("rejects invalid state: %o", (state) => {
    expect(harnessSkillStateSchema.safeParse(state).success).toBe(false);
  });
});

describe("skillPresenceSchema", () => {
  const validPresence: SkillPresence = {
    harnessId: "claude-code",
    name: "pdf-reader",
    dir: "/home/user/.claude/skills/pdf-reader",
    realDir: "/home/user/.agent-hub/skills/pdf-reader",
    isSymlink: true,
    state: "enabled",
    readOnly: false,
    manifest: validManifest,
    diagnostics: [],
  };

  it.each([
    ["enabled with manifest", validPresence],
    [
      "disabled without manifest (unreadable SKILL.md)",
      {
        ...validPresence,
        harnessId: "codex",
        state: "disabled" as const,
        readOnly: true,
        manifest: undefined,
      },
    ],
  ])("accepts valid SkillPresence (%s)", (_label, input) => {
    const result = skillPresenceSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<SkillPresence>();
    }
  });

  it.each([
    ["absent state not allowed", { ...validPresence, state: "absent" }],
    ["empty dir", { ...validPresence, dir: "" }],
    ["non-boolean isSymlink", { ...validPresence, isSymlink: "true" }],
  ])("rejects invalid SkillPresence (%s)", (_label, input) => {
    expect(skillPresenceSchema.safeParse(input).success).toBe(false);
  });
});

describe("catalogSkillSchema", () => {
  const validCatalog: CatalogSkill = {
    name: "pdf-reader",
    description: "Read PDF files",
    managed: true,
    source: validGithubSource,
    harnesses: {
      "claude-code": {
        state: "enabled",
        dir: "/home/user/.claude/skills/pdf-reader",
        readOnly: false,
      },
      codex: { state: "absent" },
    },
    updateAvailable: false,
    conflicts: [],
  };

  it.each([
    ["full catalog skill", validCatalog],
    [
      "unmanaged with empty harnesses map",
      {
        name: "external-skill",
        description: "",
        managed: false,
        source: { kind: "unknown" as const },
        harnesses: {},
        conflicts: [],
      },
    ],
  ])("accepts valid CatalogSkill (%s)", (_label, input) => {
    const result = catalogSkillSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<CatalogSkill>();
    }
  });

  it.each([
    [
      "empty harness key",
      { ...validCatalog, harnesses: { "": { state: "absent" } } },
    ],
    [
      "invalid harness state",
      { ...validCatalog, harnesses: { codex: { state: "on" } } },
    ],
    ["missing conflicts", { ...validCatalog, conflicts: undefined }],
  ])("rejects invalid CatalogSkill (%s)", (_label, input) => {
    expect(catalogSkillSchema.safeParse(input).success).toBe(false);
  });
});

describe("discoveredSkillSchema", () => {
  it.each([
    [
      "valid discovered skill",
      {
        name: "pdf-reader",
        relPath: "skills/pdf-reader",
        manifest: validManifest,
        files: ["SKILL.md", "scripts/extract.py"],
        diagnostics: [],
      },
    ],
    [
      "root skill with diagnostic and missing manifest",
      {
        name: "broken",
        relPath: "",
        files: ["SKILL.md"],
        diagnostics: [
          {
            code: "SKILL_MD_INVALID",
            severity: "error",
            message: "Missing description",
          },
        ],
      },
    ],
  ])("accepts valid DiscoveredSkill (%s)", (_label, input) => {
    const result = discoveredSkillSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<DiscoveredSkill>();
    }
  });

  it.each([
    ["empty name", { name: "", relPath: ".", files: [], diagnostics: [] }],
    ["missing files", { name: "pdf", relPath: ".", diagnostics: [] }],
    [
      "non-string files entry",
      { name: "pdf", relPath: ".", files: [123], diagnostics: [] },
    ],
  ])("rejects invalid DiscoveredSkill (%s)", (_label, input) => {
    expect(discoveredSkillSchema.safeParse(input).success).toBe(false);
  });
});
