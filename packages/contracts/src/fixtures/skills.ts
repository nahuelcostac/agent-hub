import type {
  InspectSkillSourceResponse,
  SkillDetailResponse,
  SkillUpdatesResponse,
} from "../api/routes.js";
import type { CatalogSkill } from "../model/skill.js";

export const skillsFixture: CatalogSkill[] = [
  {
    name: "commit-helper",
    description:
      "Draft clear conventional commit messages from staged git changes.",
    managed: true,
    source: {
      kind: "github",
      repo: "example-org/agent-skills",
      ref: "main",
      subpath: "skills/commit-helper",
      commit: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
      treeSha: "9f8e7d6c5b4a32109f8e7d6c5b4a32109f8e7d6c",
      url: "https://github.com/example-org/agent-skills/tree/main/skills/commit-helper",
    },
    harnesses: {
      "claude-code": {
        state: "enabled",
        dir: "/Users/demo/.claude/skills/commit-helper",
      },
      codex: {
        state: "enabled",
        dir: "/Users/demo/.agents/skills/commit-helper",
      },
    },
    updateAvailable: true,
    conflicts: [],
  },
  {
    name: "code-review",
    description:
      "Perform structured code reviews focusing on correctness, edge cases, and maintainability.",
    managed: true,
    source: {
      kind: "github",
      repo: "example-org/agent-skills",
      ref: "v1.4.0",
      subpath: "skills/code-review",
      commit: "0123456789abcdef0123456789abcdef01234567",
      url: "https://github.com/example-org/agent-skills/tree/v1.4.0/skills/code-review",
    },
    harnesses: {
      "claude-code": {
        state: "enabled",
        dir: "/Users/demo/.claude/skills/code-review",
      },
      codex: {
        state: "disabled",
        dir: "/Users/demo/.agents/skills/code-review",
      },
    },
    updateAvailable: false,
    conflicts: [],
  },
  {
    name: "test-writer",
    description:
      "Generate deterministic Vitest unit and integration tests using isolated fixtures.",
    managed: true,
    source: {
      kind: "local",
      path: "/Users/demo/workspace/local-skills/test-writer",
      mode: "link",
    },
    harnesses: {
      "claude-code": {
        state: "enabled",
        dir: "/Users/demo/.claude/skills/test-writer",
      },
      codex: {
        state: "absent",
      },
    },
    conflicts: [],
  },
  {
    name: "api-docs",
    description:
      "Generate OpenAPI and Markdown reference documentation from TypeScript contracts.",
    managed: true,
    source: {
      kind: "local",
      path: "/Users/demo/workspace/local-skills/api-docs",
      mode: "copy",
    },
    harnesses: {
      "claude-code": {
        state: "disabled",
        dir: "/Users/demo/.claude/skills/api-docs",
      },
      codex: {
        state: "enabled",
        dir: "/Users/demo/.agents/skills/api-docs",
      },
    },
    conflicts: [],
  },
  {
    name: "refactor-guard",
    description:
      "Guide safe incremental refactors with behavior-preserving checkpoints.",
    managed: true,
    source: {
      kind: "skills-cli",
      lockEntry: {
        package: "example-org/refactor-guard",
        version: "2.1.0",
        installedBy: "skills-cli",
      },
    },
    harnesses: {
      "claude-code": {
        state: "enabled",
        dir: "/Users/demo/.claude/skills/refactor-guard",
      },
      codex: {
        state: "enabled",
        dir: "/Users/demo/.agents/skills/refactor-guard",
      },
    },
    updateAvailable: false,
    conflicts: [],
  },
  {
    name: "pdf-tools",
    description:
      "Extract tables, forms, and structured text from PDF documents.",
    managed: false,
    source: {
      kind: "unknown",
    },
    harnesses: {
      "claude-code": {
        state: "enabled",
        dir: "/Users/demo/.claude/skills/pdf-tools",
      },
      codex: {
        state: "enabled",
        dir: "/Users/demo/.agents/skills/pdf-tools",
      },
    },
    conflicts: [
      {
        code: "SKILL_CONTENT_CONFLICT",
        severity: "warning",
        message:
          "Skill 'pdf-tools' has different contents in Claude Code and Codex.",
        harnessId: "codex",
        path: "/Users/demo/.agents/skills/pdf-tools/SKILL.md",
      },
    ],
  },
  {
    name: "skill-creator",
    description:
      "System helper for scaffolding and validating SKILL.md directories.",
    managed: false,
    source: {
      kind: "unknown",
    },
    harnesses: {
      "claude-code": {
        state: "absent",
      },
      codex: {
        state: "enabled",
        dir: "/Users/demo/.codex/skills/.system/skill-creator",
        readOnly: true,
      },
    },
    conflicts: [],
  },
  {
    name: "release-notes",
    description:
      "Compile user-facing release notes grouped by feature, fix, and breaking change.",
    managed: false,
    source: {
      kind: "skills-cli",
      lockEntry: {
        package: "example-org/release-notes",
        version: "0.9.3",
        integrity: "sha256-00000000000000000000000000000000",
      },
    },
    harnesses: {
      "claude-code": {
        state: "enabled",
        dir: "/Users/demo/.claude/skills/release-notes",
      },
      codex: {
        state: "absent",
      },
    },
    conflicts: [],
  },
];

const COMMIT_HELPER_SKILL_MD = `---
name: commit-helper
description: Draft clear conventional commit messages from staged git changes.
argument-hint: "[scope]"
allowed-tools:
  - Bash(git diff:*)
  - Bash(git status)
---

# Commit Helper

Review the staged diff and propose a concise conventional commit subject and body.

## Steps

1. Inspect staged files and group related changes.
2. Choose an appropriate type (\`feat\`, \`fix\`, \`refactor\`, \`test\`, \`docs\`, \`chore\`).
3. Keep the subject line under 72 characters in imperative mood.
`;

export const skillDetailFixture: SkillDetailResponse = {
  ...skillsFixture[0],
  files: ["SKILL.md", "references/conventional-types.md"],
  skillMd: COMMIT_HELPER_SKILL_MD,
};

export const skillDetailsFixture: Record<string, SkillDetailResponse> =
  Object.fromEntries(
    skillsFixture.map((skill) => [
      skill.name,
      skill.name === skillDetailFixture.name
        ? skillDetailFixture
        : {
            ...skill,
            files: ["SKILL.md"],
            skillMd: `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n# ${skill.name}\n\n${skill.description}\n`,
          },
    ]),
  );

export const inspectSkillSourceFixture: InspectSkillSourceResponse = {
  sourceId: "src_20261130_github_01",
  resolved: {
    kind: "github",
    repo: "example-org/agent-skills",
    ref: "main",
    commit: "fedcba9876543210fedcba9876543210fedcba98",
    treeSha: "11223344556677889900aabbccddeeff00112233",
    url: "https://github.com/example-org/agent-skills",
  },
  skills: [
    {
      name: "sql-optimizer",
      relPath: "skills/sql-optimizer",
      manifest: {
        name: "sql-optimizer",
        description:
          "Analyze query execution plans and suggest safe indexing improvements.",
        frontmatter: {
          name: "sql-optimizer",
          description:
            "Analyze query execution plans and suggest safe indexing improvements.",
          metadata: {
            category: "database",
          },
        },
      },
      files: ["SKILL.md", "references/explain-checklist.md"],
      diagnostics: [],
    },
    {
      name: "legacy-helper",
      relPath: "skills/legacy-helper",
      manifest: {
        name: "legacy-helper",
        description: "Assist with migrating legacy scripts to ESM.",
        frontmatter: {
          name: "legacy-helper",
          description: "Assist with migrating legacy scripts to ESM.",
        },
      },
      files: ["SKILL.md"],
      diagnostics: [
        {
          code: "SKILL_MD_LONG",
          severity: "warning",
          message:
            "SKILL.md exceeds the recommended 500 lines and may be truncated by some harnesses.",
          path: "skills/legacy-helper/SKILL.md",
        },
      ],
    },
  ],
};

export const skillUpdatesFixture: SkillUpdatesResponse = [
  {
    name: "commit-helper",
    current: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
    latest: "fedcba9876543210fedcba9876543210fedcba98",
    updateAvailable: true,
    diagnostics: [],
  },
  {
    name: "code-review",
    current: "0123456789abcdef0123456789abcdef01234567",
    latest: "0123456789abcdef0123456789abcdef01234567",
    updateAvailable: false,
    diagnostics: [],
  },
];
