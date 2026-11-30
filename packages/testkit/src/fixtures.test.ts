import { lstat, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { parse as parseToml } from "smol-toml";
import { describe, expect, test } from "vitest";
import { fixtures } from "./fixtures.js";
import { createSandbox } from "./sandbox.js";
import type { FixtureName } from "./types.js";

function parseSimpleFrontmatter(markdown: string): Record<string, string> {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match?.[1]) {
    throw new Error("Missing YAML frontmatter delimiter");
  }
  const fields: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.+)$/);
    if (kv?.[1] && kv[2]) {
      fields[kv[1]] = kv[2].trim();
    }
  }
  return fields;
}

function assertInside(root: string, target: string): void {
  const rel = relative(root, target);
  expect(rel).not.toBe("");
  expect(rel).not.toBe("..");
  expect(rel.startsWith(`..${sep}`)).toBe(false);
  expect(isAbsolute(rel)).toBe(false);
}

const allFixtureNames = Object.keys(fixtures) as FixtureName[];

describe("fixtures", () => {
  test("exposes all five normative fixtures", () => {
    expect(allFixtureNames).toEqual([
      "emptyHome",
      "claudeOnly",
      "codexOnly",
      "populatedHome",
      "withComments",
    ]);
  });

  for (const name of allFixtureNames) {
    test(`validates fixture "${name}": JSON/TOML parsing, symlinks, SKILL.md frontmatter, stable tree, cleanup`, async () => {
      const fixture = fixtures[name];
      expect(fixture.name).toBe(name);

      const sandboxA = await createSandbox(fixture);
      const sandboxB = await createSandbox(fixture);

      try {
        const treeA = await sandboxA.tree();
        const treeB = await sandboxB.tree();
        expect(treeA).toEqual(treeB);

        // Tree output must never leak the randomized temporary home path.
        for (const entry of treeA) {
          expect(entry).not.toContain(sandboxA.home);
        }

        for (const [rel, entry] of Object.entries(fixture.files)) {
          const absPath = join(sandboxA.home, rel);

          if (typeof entry !== "string") {
            const linkStat = await lstat(absPath);
            expect(linkStat.isSymbolicLink()).toBe(true);
            const resolved = await realpath(absPath);
            assertInside(sandboxA.home, resolved);
            await expect(stat(resolved)).resolves.toBeDefined();
            continue;
          }

          const content = await sandboxA.read(rel);
          expect(content).toBe(entry);

          if (rel.endsWith(".json")) {
            expect(() => JSON.parse(content)).not.toThrow();
          }

          if (rel.endsWith(".toml")) {
            expect(() => parseToml(content)).not.toThrow();
          }

          if (rel.endsWith("/SKILL.md") || rel === "SKILL.md") {
            const fm = parseSimpleFrontmatter(content);
            expect(fm.name).toBeTruthy();
            expect(fm.description).toBeTruthy();
          }
        }
      } finally {
        await sandboxA.cleanup();
        await sandboxB.cleanup();
      }

      await expect(stat(sandboxA.home)).rejects.toThrow();
      await expect(stat(sandboxB.home)).rejects.toThrow();
    });
  }

  test("populatedHome matches realistic Claude Code and Codex shapes", async () => {
    const sandbox = await createSandbox(fixtures.populatedHome);
    try {
      const tree = await sandbox.tree();
      expect(tree).toContain(".claude/settings.json");
      expect(tree).toContain(".claude.json");
      expect(tree).toContain(".claude/skills/commit-helper/SKILL.md");
      expect(tree).toContain(
        ".claude/skills/code-review -> .agents/skills/code-review",
      );
      expect(tree).toContain(".codex/config.toml");
      expect(tree).toContain(".agents/skills/code-review/SKILL.md");
      expect(tree).toContain(".agents/skills/test-writer/SKILL.md");
      expect(tree).toContain(".codex/skills/.system/skill-creator/SKILL.md");
      expect(tree).toContain(".agents/.skill-lock.json");
      expect(tree).toContain(".codex/auth.json");
      expect(tree).toContain(".claude/.credentials.json");

      // Claude settings.json
      const settings = JSON.parse(await sandbox.read(".claude/settings.json"));
      expect(settings.model).toBeTypeOf("string");
      expect(settings.permissions).toBeTypeOf("object");
      expect(settings.skillOverrides).toBeTypeOf("object");

      // Large ~/.claude.json
      const claudeJsonRaw = await sandbox.read(".claude.json");
      expect(claudeJsonRaw.length).toBeGreaterThan(3500);
      expect(claudeJsonRaw.split("\n").length).toBeGreaterThan(100);
      const claudeJson = JSON.parse(claudeJsonRaw);
      expect(claudeJson.numStartups).toBeTypeOf("number");
      expect(claudeJson.tipsHistory).toBeTypeOf("object");
      expect(claudeJson.cachedStatsigGates).toBeTypeOf("object");

      const projectKeys = Object.keys(claudeJson.projects);
      expect(projectKeys.length).toBeGreaterThanOrEqual(3);
      for (const projectPath of projectKeys) {
        expect(projectPath.startsWith("/")).toBe(true);
      }

      expect(claudeJson.mcpServers.postgres).toMatchObject({
        type: "stdio",
        command: "npx",
      });
      expect(claudeJson.mcpServers.postgres.env.PGPASSWORD).toContain("FAKE");
      expect(claudeJson.mcpServers.context7).toMatchObject({
        type: "http",
        headers: {
          Authorization: `Bearer \${CONTEXT7_API_KEY}`,
        },
      });

      // Codex config.toml
      const codexTomlRaw = await sandbox.read(".codex/config.toml");
      expect(codexTomlRaw).toContain("# ");
      const codexConfig = parseToml(codexTomlRaw) as Record<string, unknown>;
      expect(codexConfig.model).toBeTypeOf("string");

      const codexProjects = codexConfig.projects as Record<string, unknown>;
      expect(Object.keys(codexProjects).some((key) => key.includes(" "))).toBe(
        true,
      );

      const codexPlugins = codexConfig.plugins as Record<string, unknown>;
      expect(Object.keys(codexPlugins).some((key) => key.includes("@"))).toBe(
        true,
      );

      const codexMcps = codexConfig.mcp_servers as Record<
        string,
        Record<string, unknown>
      >;
      expect(codexMcps.postgres?.command).toBe("npx");
      expect(
        (codexMcps.postgres?.env as Record<string, string>)?.PGPASSWORD,
      ).toContain("FAKE");
      expect(codexMcps.context7?.url).toBeTypeOf("string");

      // .agents/.skill-lock.json v3
      const lock = JSON.parse(await sandbox.read(".agents/.skill-lock.json"));
      expect(lock.version).toBe(3);
      for (const skillName of ["code-review", "test-writer"]) {
        expect(lock.skills[skillName]).toMatchObject({
          source: expect.any(String),
          sourceType: "github",
          sourceUrl: expect.stringMatching(/^https:\/\//),
          skillPath: expect.stringMatching(/SKILL\.md$/),
          skillFolderHash: expect.any(String),
          installedAt: expect.any(String),
          updatedAt: expect.any(String),
        });
      }

      // Decoy neverTouch files contain obviously fake secrets
      const codexAuth = await sandbox.read(".codex/auth.json");
      expect(codexAuth).toContain("sk-test-FAKE");
      const claudeCreds = await sandbox.read(".claude/.credentials.json");
      expect(claudeCreds).toContain("FAKE");
    } finally {
      await sandbox.cleanup();
    }
  });

  test("withComments contains TOML comments, inline comments, and commented-out tables", async () => {
    const sandbox = await createSandbox(fixtures.withComments);
    try {
      const tomlRaw = await sandbox.read(".codex/config.toml");
      expect(tomlRaw).toContain("# pinned for reproducible runs");
      expect(tomlRaw).toContain("# [mcp_servers.legacy]");

      const parsed = parseToml(tomlRaw) as Record<string, unknown>;
      const mcpServers = parsed.mcp_servers as Record<
        string,
        Record<string, unknown>
      >;
      expect(mcpServers.alpha?.command).toBe("node");
      expect(mcpServers.beta?.enabled).toBe(false);
      expect(mcpServers.legacy).toBeUndefined();
    } finally {
      await sandbox.cleanup();
    }
  });
});
