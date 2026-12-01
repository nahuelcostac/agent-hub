import { join } from "node:path";
import { createSandbox } from "@agent-hub/testkit";
import { afterEach, describe, expect, it } from "vitest";
import { discoverSkills } from "./discover.js";

const manifest = (name: string) =>
  `---\nname: ${name}\ndescription: A test skill.\n---\n`;

const cleanups: (() => Promise<void>)[] = [];

async function source(files: Record<string, string | { symlink: string }>) {
  const box = await createSandbox({ name: "source-discovery", files });
  cleanups.push(box.cleanup);
  return join(box.home, "repo");
}

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe("discoverSkills", () => {
  it("finds each standard layout and returns stable paths and skill-relative files", async () => {
    const root = await source({
      "repo/skills/z/notes.txt": "notes",
      "repo/skills/z/SKILL.md": manifest("z"),
      "repo/skills/z/examples/a.txt": "example",
      "repo/skills/.curated/groups/languages/b/SKILL.md": manifest("b"),
      "repo/skills/.experimental/c/SKILL.md": manifest("c"),
      "repo/skills/.system/d/SKILL.md": manifest("d"),
      "repo/.claude/skills/e/SKILL.md": manifest("e"),
      "repo/.agents/skills/f/SKILL.md": manifest("f"),
      "repo/misc/g/SKILL.md": manifest("g"),
    });
    const skills = await discoverSkills(root);

    expect(skills.map((skill) => skill.relPath)).toEqual([
      ".agents/skills/f",
      ".claude/skills/e",
      "skills/.curated/groups/languages/b",
      "skills/.experimental/c",
      "skills/.system/d",
      "skills/z",
    ]);
    expect(skills.at(-1)).toMatchObject({
      name: "z",
      manifest: { name: "z", description: "A test skill." },
      files: ["SKILL.md", "examples/a.txt", "notes.txt"],
      diagnostics: [],
    });
    expect(await discoverSkills(root)).toEqual(skills);
  });

  it("uses the root skill and shadows nested skills", async () => {
    const root = await source({
      "repo/SKILL.md": manifest("repo"),
      "repo/skills/nested/SKILL.md": manifest("nested"),
    });
    expect(await discoverSkills(root)).toMatchObject([
      { name: "repo", relPath: "", diagnostics: [] },
    ]);
  });

  it("shadows descendants only within the skill subtree and respects the container depth limit", async () => {
    const root = await source({
      "repo/skills/group/SKILL.md": manifest("group"),
      "repo/skills/group/nested/SKILL.md": manifest("nested"),
      "repo/skills/other/deep/peer/SKILL.md": manifest("peer"),
      "repo/skills/other/deep/group/too-deep/SKILL.md": manifest("too-deep"),
    });
    expect((await discoverSkills(root)).map((skill) => skill.relPath)).toEqual([
      "skills/group",
      "skills/other/deep/peer",
    ]);
  });

  it("falls back to depth five and skips generated and Git directories", async () => {
    const root = await source({
      "repo/a/b/c/d/found/SKILL.md": manifest("found"),
      "repo/a/b/c/d/e/too-deep/SKILL.md": manifest("too-deep"),
      "repo/a/node_modules/package/SKILL.md": manifest("package"),
      "repo/.git/git-skill/SKILL.md": manifest("git-skill"),
      "repo/dist/generated/SKILL.md": manifest("generated"),
    });
    expect((await discoverSkills(root)).map((skill) => skill.relPath)).toEqual([
      "a/b/c/d/found",
    ]);
  });

  it("caps the sorted file preview at 200 files", async () => {
    const names = Array.from(
      { length: 205 },
      (_, i) => `file-${String(i).padStart(3, "0")}`,
    );
    const root = await source({
      ...Object.fromEntries(
        [...names].reverse().map((name) => [`repo/${name}`, "fixture"]),
      ),
      "repo/SKILL.md": manifest("repo"),
    });
    const [skill] = await discoverSkills(root);
    expect(skill?.files).toEqual(["SKILL.md", ...names.slice(0, 199)]);
  });

  it("reports invalid manifests, unsafe or reserved directory names, and name mismatches", async () => {
    const root = await source({
      "repo/skills/Invalid/SKILL.md": manifest("another-name"),
      "repo/skills/broken/SKILL.md": "# No frontmatter",
      "repo/skills/synced/SKILL.md": manifest("another-name"),
    });
    const skills = await discoverSkills(root);
    expect(skills[0]?.diagnostics).toMatchObject([
      { code: "SKILL_NAME_INVALID", severity: "error" },
      { code: "SKILL_DIR_NAME_MISMATCH", severity: "warning" },
    ]);
    expect(skills[1]?.manifest).toBeUndefined();
    expect(skills[1]?.diagnostics).toMatchObject([
      { code: "SKILL_NO_FRONTMATTER", severity: "error" },
    ]);
    expect(skills[2]?.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "SKILL_NAME_INVALID",
        severity: "error",
      }),
    );
  });

  it("ignores escaping files and directories, including harness container ancestors", async () => {
    const root = await source({
      "repo/skills/safe/SKILL.md": manifest("safe"),
      "repo/skills/safe/escaped.txt": { symlink: "outside/payload.txt" },
      "repo/skills/escaped": { symlink: "outside/skills/escaped" },
      "repo/.claude": { symlink: "outside" },
      "outside/skills/escaped/SKILL.md": manifest("escaped"),
      "outside/payload.txt": "outside",
    });
    const skills = await discoverSkills(root);
    expect(skills).toMatchObject([{ name: "safe", files: ["SKILL.md"] }]);
    expect(skills[0]?.diagnostics).toEqual(
      expect.arrayContaining(
        [".claude", "skills/escaped", "skills/safe/escaped.txt"].map((path) =>
          expect.objectContaining({ code: "SOURCE_SYMLINK_ESCAPE", path }),
        ),
      ),
    );
  });

  it("reports an escaping manifest when there is no skill to carry the diagnostic", async () => {
    const root = await source({
      "repo/SKILL.md": { symlink: "outside/SKILL.md" },
      "outside/SKILL.md": manifest("outside"),
    });
    await expect(discoverSkills(root)).rejects.toMatchObject({
      code: "SOURCE_FETCH_FAILED",
      diagnostics: [{ code: "SOURCE_SYMLINK_ESCAPE", path: "SKILL.md" }],
    });
  });
});
