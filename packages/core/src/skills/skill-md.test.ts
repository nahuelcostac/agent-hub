import { skillManifestSchema } from "@agent-hub/contracts";
import { fixtures } from "@agent-hub/testkit";
import { describe, expect, it } from "vitest";
import {
  parseSkillMd as parseSkillMdFromCore,
  validateSkillDirName as validateSkillDirNameFromCore,
} from "../index.js";
import {
  parseSkillMd,
  SKILL_DIAGNOSTIC_CODES,
  SKILL_MAX_DESCRIPTION_LENGTH,
  SKILL_MAX_LINES,
  validateSkillDirName,
} from "./index.js";

function makeSkillMd(
  frontmatterLines: string[],
  body = "# Skill\n\nInstructions.\n",
  eol = "\n",
): string {
  const fm =
    frontmatterLines.length > 0 ? `${frontmatterLines.join(eol)}${eol}` : "";
  return `---${eol}${fm}---${eol}${body}`;
}

describe("parseSkillMd", () => {
  describe("valid documents", () => {
    it.each([
      [
        "minimal LF document",
        "---\nname: my-skill\ndescription: A concise skill description.\n---\n# My Skill\n",
        {
          name: "my-skill",
          description: "A concise skill description.",
          body: "# My Skill\n",
        },
      ],
      [
        "CRLF line endings",
        "---\r\nname: win-skill\r\ndescription: Uses CRLF endings.\r\n---\r\n# Heading\r\n\r\nLine two.\r\n",
        {
          name: "win-skill",
          description: "Uses CRLF endings.",
          body: "# Heading\n\nLine two.\n",
        },
      ],
      [
        "leading UTF-8 BOM with LF",
        "\uFEFF---\nname: bom-skill\ndescription: Starts with UTF-8 BOM.\n---\nBody text.\n",
        {
          name: "bom-skill",
          description: "Starts with UTF-8 BOM.",
          body: "Body text.\n",
        },
      ],
      [
        "leading UTF-8 BOM with CRLF",
        "\uFEFF---\r\nname: bom-crlf\r\ndescription: BOM and CRLF combined.\r\n---\r\n# Title\r\n",
        {
          name: "bom-crlf",
          description: "BOM and CRLF combined.",
          body: "# Title\n",
        },
      ],
      [
        "no body after closing delimiter at EOF",
        "---\nname: empty-body\ndescription: Valid with empty body.\n---",
        {
          name: "empty-body",
          description: "Valid with empty body.",
          body: "",
        },
      ],
      [
        "single-character name",
        "---\nname: a\ndescription: Single char name.\n---\nBody\n",
        { name: "a", description: "Single char name.", body: "Body\n" },
      ],
      [
        "numeric, dot, underscore, and hyphen name",
        "---\nname: 0a.b_c-d\ndescription: Allowed punctuation.\n---\nBody\n",
        {
          name: "0a.b_c-d",
          description: "Allowed punctuation.",
          body: "Body\n",
        },
      ],
      [
        "maximum 64-character name",
        `---\nname: a${"b".repeat(63)}\ndescription: Max length name.\n---\nBody\n`,
        {
          name: `a${"b".repeat(63)}`,
          description: "Max length name.",
          body: "Body\n",
        },
      ],
      [
        "non-reserved lookalike names (synced-helper)",
        "---\nname: synced-helper\ndescription: Not equal to synced.\n---\nBody\n",
        {
          name: "synced-helper",
          description: "Not equal to synced.",
          body: "Body\n",
        },
      ],
      [
        "non-reserved lookalike names (anthropic-skills-extra)",
        "---\nname: anthropic-skills-extra\ndescription: Not reserved prefix.\n---\nBody\n",
        {
          name: "anthropic-skills-extra",
          description: "Not reserved prefix.",
          body: "Body\n",
        },
      ],
      [
        "body containing horizontal rule '---'",
        "---\nname: hr-skill\ndescription: Body has horizontal rules.\n---\n# Section 1\n\n---\n\n# Section 2\n",
        {
          name: "hr-skill",
          description: "Body has horizontal rules.",
          body: "# Section 1\n\n---\n\n# Section 2\n",
        },
      ],
      [
        "indented '---' inside YAML block scalar description",
        "---\nname: block-desc\ndescription: |\n  First line\n  ---\n  Second line\n---\n# Body\n",
        {
          name: "block-desc",
          description: "First line\n---\nSecond line\n",
          body: "# Body\n",
        },
      ],
      [
        "description at exact 1024-character boundary",
        `---\nname: exact-desc\ndescription: ${"x".repeat(SKILL_MAX_DESCRIPTION_LENGTH)}\n---\nBody\n`,
        {
          name: "exact-desc",
          description: "x".repeat(SKILL_MAX_DESCRIPTION_LENGTH),
          body: "Body\n",
        },
      ],
    ])("parses %s with no diagnostics", (_label, input, expected) => {
      const result = parseSkillMd(input);
      expect(result.diagnostics).toEqual([]);
      expect(result.manifest).toBeDefined();
      expect(result.manifest?.name).toBe(expected.name);
      expect(result.manifest?.description).toBe(expected.description);
      expect(result.body).toBe(expected.body);
      expect(skillManifestSchema.safeParse(result.manifest).success).toBe(true);
    });

    it("preserves full frontmatter including extra keys (allowed-tools, metadata, license)", () => {
      const realistic = `---
name: release-notes
description: Generate concise release notes from merged pull requests.
argument-hint: "[version-tag]"
license: MIT
allowed-tools:
  - Bash(git log:*)
  - Bash(git tag:*)
  - Read(**/*.md)
metadata:
  category: release
  author: agent-hub-team
  tags:
    - changelog
    - git
compatibility:
  claude-code: ">=2.1"
  codex: ">=0.166"
---

# Release Notes

Collect merged commits since the previous tag and group them by conventional commit type.
`;

      const result = parseSkillMd(realistic);

      expect(result.diagnostics).toEqual([]);
      expect(result.manifest).toEqual({
        name: "release-notes",
        description:
          "Generate concise release notes from merged pull requests.",
        frontmatter: {
          name: "release-notes",
          description:
            "Generate concise release notes from merged pull requests.",
          "argument-hint": "[version-tag]",
          license: "MIT",
          "allowed-tools": [
            "Bash(git log:*)",
            "Bash(git tag:*)",
            "Read(**/*.md)",
          ],
          metadata: {
            category: "release",
            author: "agent-hub-team",
            tags: ["changelog", "git"],
          },
          compatibility: {
            "claude-code": ">=2.1",
            codex: ">=0.166",
          },
        },
      });
      expect(result.body).toContain("# Release Notes");
      expect(skillManifestSchema.safeParse(result.manifest).success).toBe(true);
    });

    it("parses all real SKILL.md fixtures from @agent-hub/testkit without errors", () => {
      const skillEntries = [
        [
          "commit-helper",
          fixtures.claudeOnly.files[".claude/skills/commit-helper/SKILL.md"],
        ],
        [
          "code-review",
          fixtures.codexOnly.files[".agents/skills/code-review/SKILL.md"],
        ],
        [
          "test-writer",
          fixtures.codexOnly.files[".agents/skills/test-writer/SKILL.md"],
        ],
        [
          "skill-creator",
          fixtures.codexOnly.files[
            ".codex/skills/.system/skill-creator/SKILL.md"
          ],
        ],
      ] as const;

      for (const [dirName, content] of skillEntries) {
        expect(typeof content).toBe("string");
        const result = parseSkillMd(content as string);
        expect(result.diagnostics).toEqual([]);
        expect(result.manifest).toBeDefined();
        if (!result.manifest) {
          throw new Error(`Expected manifest for fixture ${dirName}`);
        }
        expect(result.manifest.name).toBe(dirName);
        expect(skillManifestSchema.safeParse(result.manifest).success).toBe(
          true,
        );
        expect(validateSkillDirName(dirName, result.manifest)).toBeNull();
      }
    });

    it("accepts a document with exactly 500 lines (LF and CRLF) with no SKILL_TOO_LONG warning", () => {
      const header = ["---", "name: exact-lines", "description: Valid.", "---"];
      const bodyLines = Array.from(
        { length: SKILL_MAX_LINES - header.length },
        (_, index) => `Line ${index + 1}`,
      );

      for (const eol of ["\n", "\r\n"]) {
        const text = `${[...header, ...bodyLines].join(eol)}${eol}`;
        const result = parseSkillMd(text);
        expect(result.diagnostics).toEqual([]);
        expect(result.manifest?.name).toBe("exact-lines");
      }
    });
  });

  describe("SKILL_NO_FRONTMATTER", () => {
    it.each([
      ["empty string", ""],
      ["plain markdown without delimiters", "# Just a heading\n\nSome text.\n"],
      [
        "leading blank line before opening delimiter",
        "\n---\nname: my-skill\ndescription: Desc.\n---\nBody\n",
      ],
      [
        "unclosed frontmatter block",
        "---\nname: my-skill\ndescription: Desc.\n# Missing closing delimiter\n",
      ],
      [
        "delimiter only later in document",
        "# Title\n\n---\nname: my-skill\ndescription: Desc.\n---\n",
      ],
      [
        "four dashes instead of three",
        "----\nname: my-skill\ndescription: Desc.\n----\nBody\n",
      ],
      ["BOM followed by plain markdown", "\uFEFF# Plain markdown\n"],
    ])("emits SKILL_NO_FRONTMATTER for %s", (_label, input) => {
      const result = parseSkillMd(input);
      expect(result.manifest).toBeUndefined();
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          code: SKILL_DIAGNOSTIC_CODES.NO_FRONTMATTER,
          severity: "error",
        }),
      ]);
      expect(result.body.startsWith("\uFEFF")).toBe(false);
    });
  });

  describe("SKILL_YAML_INVALID", () => {
    const sentinel = "SUPER_SECRET_SENTINEL_VALUE_987654";

    it.each([
      [
        "unclosed flow sequence",
        `---\nname: [unclosed\nsecret: ${sentinel}\n---\n# Body\n`,
      ],
      [
        "duplicate key",
        `---\nname: first\nname: ${sentinel}\ndescription: Desc.\n---\n# Body\n`,
      ],
      [
        "tab indentation",
        `---\nname: tab-skill\ndescription: Desc.\nmetadata:\n\tkey: ${sentinel}\n---\n# Body\n`,
      ],
      [
        "YAML sequence instead of mapping",
        `---\n- ${sentinel}\n- second\n---\n# Body\n`,
      ],
      ["scalar string instead of mapping", `---\n"${sentinel}"\n---\n# Body\n`],
      ["scalar number instead of mapping", "---\n42\n---\n# Body\n"],
      ["scalar boolean instead of mapping", "---\ntrue\n---\n# Body\n"],
      ["explicit null instead of mapping", "---\nnull\n---\n# Body\n"],
      [
        "YAML alias bomb",
        `---\na: &a ["${sentinel}", "${sentinel}"]\nb: &b [*a, *a, *a, *a]\nc: &c [*b, *b, *b, *b]\nd: &d [*c, *c, *c, *c]\ne: &e [*d, *d, *d, *d]\nf: [*e, *e, *e, *e]\n---\n# Body\n`,
      ],
    ])(
      "emits SKILL_YAML_INVALID without echoing file content for %s",
      (_label, input) => {
        const result = parseSkillMd(input);
        expect(result.manifest).toBeUndefined();
        expect(result.body).toBe("# Body\n");
        expect(result.diagnostics).toEqual([
          expect.objectContaining({
            code: SKILL_DIAGNOSTIC_CODES.YAML_INVALID,
            severity: "error",
          }),
        ]);
        for (const diagnostic of result.diagnostics) {
          expect(diagnostic.message).not.toContain(sentinel);
          expect(diagnostic.message).not.toContain("[unclosed");
        }
      },
    );
  });

  describe("SKILL_MISSING_FIELD", () => {
    it.each([
      [
        "missing name",
        makeSkillMd(["description: Only description present."]),
        ["name"],
      ],
      [
        "missing description",
        makeSkillMd(["name: only-name"]),
        ["description"],
      ],
      ["empty frontmatter", makeSkillMd([]), ["name", "description"]],
      [
        "comment-only frontmatter",
        makeSkillMd(["# nothing declared yet"]),
        ["name", "description"],
      ],
      [
        "frontmatter with unrelated keys only",
        makeSkillMd(["license: MIT", "model: sonnet"]),
        ["name", "description"],
      ],
      [
        "numeric name",
        makeSkillMd(["name: 123", "description: Valid description."]),
        ["name"],
      ],
      [
        "boolean name",
        makeSkillMd(["name: true", "description: Valid description."]),
        ["name"],
      ],
      [
        "array name",
        makeSkillMd(["name: [a, b]", "description: Valid description."]),
        ["name"],
      ],
      [
        "object name",
        makeSkillMd([
          "name:",
          "  nested: value",
          "description: Valid description.",
        ]),
        ["name"],
      ],
      [
        "null name",
        makeSkillMd(["name:", "description: Valid description."]),
        ["name"],
      ],
      [
        "empty string name",
        makeSkillMd(['name: ""', "description: Valid description."]),
        ["name"],
      ],
      [
        "whitespace-only name",
        makeSkillMd(['name: "   "', "description: Valid description."]),
        ["name"],
      ],
      [
        "numeric description",
        makeSkillMd(["name: valid-name", "description: 42"]),
        ["description"],
      ],
      [
        "boolean description",
        makeSkillMd(["name: valid-name", "description: false"]),
        ["description"],
      ],
      [
        "array description",
        makeSkillMd(["name: valid-name", "description: [one, two]"]),
        ["description"],
      ],
      [
        "object description",
        makeSkillMd(["name: valid-name", "description:", "  short: hi"]),
        ["description"],
      ],
      [
        "null description",
        makeSkillMd(["name: valid-name", "description:"]),
        ["description"],
      ],
      [
        "empty string description",
        makeSkillMd(["name: valid-name", 'description: ""']),
        ["description"],
      ],
      [
        "whitespace-only description",
        makeSkillMd(["name: valid-name", 'description: "   "']),
        ["description"],
      ],
    ])("emits SKILL_MISSING_FIELD for %s", (_label, input, expectedFields) => {
      const result = parseSkillMd(input);
      expect(result.manifest).toBeUndefined();
      expect(result.diagnostics).toHaveLength(expectedFields.length);
      for (const field of expectedFields) {
        expect(result.diagnostics).toContainEqual(
          expect.objectContaining({
            code: SKILL_DIAGNOSTIC_CODES.MISSING_FIELD,
            severity: "error",
            field,
          }),
        );
      }
    });
  });

  describe("SKILL_NAME_INVALID", () => {
    it.each([
      ["uppercase characters", "MySkill"],
      ["leading hyphen", "-leading-hyphen"],
      ["leading underscore", "_leading-underscore"],
      ["leading dot", ".hidden"],
      ["parent traversal", ".."],
      ["internal space", "my skill"],
      ["leading/trailing whitespace", " my-skill "],
      ["slash character", "org/skill"],
      ["angle brackets", "bad<name>"],
      ["65 characters (over 64-char limit)", `a${"b".repeat(64)}`],
      ["reserved name: synced", "synced"],
      ["reserved name: Synced (case-insensitive)", "Synced"],
      ["reserved name: anthropic-skills", "anthropic-skills"],
      ["reserved prefix: anthropic-skills:pdf", "anthropic-skills:pdf"],
      ["reserved prefix: anthropic-skills:", "anthropic-skills:"],
    ])("emits SKILL_NAME_INVALID for %s (%s)", (_label, invalidName) => {
      const input = makeSkillMd([
        `name: ${JSON.stringify(invalidName)}`,
        "description: Valid description.",
      ]);
      const result = parseSkillMd(input);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          code: SKILL_DIAGNOSTIC_CODES.NAME_INVALID,
          severity: "error",
          field: "name",
        }),
      ]);
      // Manifest is still readable for inspection/UI, while diagnostics flag the error.
      expect(result.manifest?.name).toBe(invalidName);
      expect(result.manifest?.description).toBe("Valid description.");
    });
  });

  describe("warnings", () => {
    it("emits SKILL_DESCRIPTION_TOO_LONG warning when description exceeds 1024 characters", () => {
      const longDescription = "d".repeat(SKILL_MAX_DESCRIPTION_LENGTH + 1);
      const input = makeSkillMd([
        "name: verbose-skill",
        `description: ${longDescription}`,
      ]);

      const result = parseSkillMd(input);
      expect(result.manifest?.name).toBe("verbose-skill");
      expect(result.manifest?.description).toBe(longDescription);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          code: SKILL_DIAGNOSTIC_CODES.DESCRIPTION_TOO_LONG,
          severity: "warning",
          field: "description",
        }),
      ]);
    });

    it.each([
      ["LF", "\n"],
      ["CRLF", "\r\n"],
    ])(
      "emits SKILL_TOO_LONG warning when SKILL.md exceeds 500 lines (%s)",
      (_label, eol) => {
        const header = [
          "---",
          "name: long-skill",
          "description: Valid description.",
          "---",
        ];
        const bodyLines = Array.from(
          { length: SKILL_MAX_LINES - header.length + 1 },
          (_, index) => `Body line ${index + 1}`,
        );
        const text = `${[...header, ...bodyLines].join(eol)}${eol}`;

        const result = parseSkillMd(text);
        expect(result.manifest?.name).toBe("long-skill");
        expect(result.diagnostics).toEqual([
          expect.objectContaining({
            code: SKILL_DIAGNOSTIC_CODES.TOO_LONG,
            severity: "warning",
          }),
        ]);
      },
    );

    it("emits both SKILL_DESCRIPTION_TOO_LONG and SKILL_TOO_LONG when both limits are exceeded", () => {
      const longDescription = "x".repeat(SKILL_MAX_DESCRIPTION_LENGTH + 10);
      const header = [
        "---",
        "name: huge-skill",
        `description: ${longDescription}`,
        "---",
      ];
      const bodyLines = Array.from({ length: SKILL_MAX_LINES }, () => "line");
      const text = `${[...header, ...bodyLines].join("\n")}\n`;

      const result = parseSkillMd(text);
      expect(result.manifest?.name).toBe("huge-skill");
      expect(result.diagnostics.map((d) => d.code)).toEqual([
        SKILL_DIAGNOSTIC_CODES.DESCRIPTION_TOO_LONG,
        SKILL_DIAGNOSTIC_CODES.TOO_LONG,
      ]);
      expect(result.diagnostics.every((d) => d.severity === "warning")).toBe(
        true,
      );
    });
  });

  describe("validateSkillDirName", () => {
    it.each([
      ["exact match", "commit-helper", "commit-helper"],
      ["single char match", "a", "a"],
      ["punctuation match", "my_skill.v2", "my_skill.v2"],
    ])("returns null when directory name matches (%s)", (_label, dir, name) => {
      expect(
        validateSkillDirName(dir, {
          name,
          description: "Desc.",
          frontmatter: { name, description: "Desc." },
        }),
      ).toBeNull();
    });

    it.each([
      ["different slug", "dir-name", "manifest-name"],
      ["case mismatch", "Commit-Helper", "commit-helper"],
      ["extra suffix", "commit-helper-v2", "commit-helper"],
    ])(
      "emits SKILL_DIR_NAME_MISMATCH warning explaining Claude Code behavior (%s)",
      (_label, dir, name) => {
        const diagnostic = validateSkillDirName(dir, {
          name,
          description: "Desc.",
          frontmatter: { name, description: "Desc." },
        });

        expect(diagnostic).toEqual(
          expect.objectContaining({
            code: SKILL_DIAGNOSTIC_CODES.DIR_NAME_MISMATCH,
            severity: "warning",
            field: "name",
          }),
        );
        expect(diagnostic?.message).toContain(dir);
        expect(diagnostic?.message).toContain(name);
        expect(diagnostic?.message).toMatch(/Claude Code/i);
        expect(diagnostic?.message).toMatch(/directory name/i);
      },
    );
  });

  it("is re-exported from the @agent-hub/core root barrel", () => {
    expect(parseSkillMdFromCore).toBe(parseSkillMd);
    expect(validateSkillDirNameFromCore).toBe(validateSkillDirName);
  });
});
