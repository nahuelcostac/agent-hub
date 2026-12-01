import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { createSandbox } from "@agent-hub/testkit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEnvironment } from "../environment/index.js";
import {
  createSkillSourceResolver,
  type SourceInspection,
} from "./resolver.js";

const manifest = "---\nname: repo\ndescription: A test skill.\n---\n";

let box: Awaited<ReturnType<typeof createSandbox>>;
let resolver: ReturnType<typeof createSkillSourceResolver>;
let root: string;

beforeEach(async () => {
  box = await createSandbox({
    name: "local-sources",
    files: {
      "repo/SKILL.md": manifest,
      "repo/resource.txt": "original",
      "repo/alias.txt": { symlink: "repo/resource.txt" },
      "repo/escape.txt": { symlink: "outside.txt" },
      "outside.txt": "outside",
    },
  });
  root = join(box.home, "repo");
  resolver = createSkillSourceResolver({
    env: createEnvironment({ home: box.home, env: box.envVars }),
    tempDir: () => box.home,
  });
});

afterEach(async () => {
  await box.cleanup();
});

describe("createSkillSourceResolver", () => {
  it("uses the original directory in link mode without creating a copy", async () => {
    const result = await resolver.inspect({
      kind: "local",
      path: "~/repo",
      mode: "link",
    });
    expect(result.stagingDir).toBe(root);
    expect(result.resolved).toEqual({
      kind: "local",
      path: root,
      mode: "link",
    });
    expect((await readdir(box.home)).sort()).toEqual(["outside.txt", "repo"]);
    expect(result.skills).toMatchObject([{ name: "repo", relPath: "" }]);
  });

  it.each(["copy", undefined] as const)(
    "stages an independent copy (mode %s)",
    async (mode) => {
      const result = await resolver.inspect({
        kind: "local",
        path: root,
        ...(mode && { mode }),
      });
      expect(result.resolved).toEqual({
        kind: "local",
        path: root,
        mode: "copy",
      });
      expect(result.stagingDir).not.toBe(root);
      expect(result.skills).toMatchObject([
        {
          name: "repo",
          files: ["SKILL.md", "alias.txt", "resource.txt"],
          diagnostics: [{ code: "SOURCE_SYMLINK_ESCAPE", path: "escape.txt" }],
        },
      ]);

      await rm(root, { recursive: true });
      expect(await readFile(join(result.stagingDir, "alias.txt"), "utf8")).toBe(
        "original",
      );
      expect((await readdir(result.stagingDir)).sort()).toEqual([
        "SKILL.md",
        "alias.txt",
        "resource.txt",
      ]);
    },
  );

  it("rejects a missing directory, a regular file, and an unknown source kind", async () => {
    await expect(
      resolver.inspect({ kind: "local", path: join(root, "missing") }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      resolver.inspect({ kind: "local", path: join(root, "SKILL.md") }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    // @ts-expect-error Validate unexpected input from callers without runtime type checking.
    await expect(resolver.inspect({ kind: "unknown" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });

  it("uses the built-in GitHub resolver and accepts an override", async () => {
    const input = { kind: "github", input: "example/skills" } as const;
    const exec = vi.fn(async () => ({ code: 127, stdout: "", stderr: "" }));
    const builtIn = createSkillSourceResolver({
      env: createEnvironment({ home: box.home, env: box.envVars, exec }),
      tempDir: () => box.home,
    });
    await expect(builtIn.inspect(input)).rejects.toMatchObject({
      code: "SOURCE_FETCH_FAILED",
      message: expect.stringContaining("Install Git"),
    });
    expect(exec).toHaveBeenCalledWith(
      "env",
      expect.arrayContaining(["https://github.com/example/skills"]),
      { timeoutMs: 30_000 },
    );
    const result: SourceInspection = {
      resolved: {
        kind: "github",
        repo: "example/skills",
        url: "https://github.com/example/skills",
      },
      stagingDir: root,
      skills: [],
    };
    const github = vi.fn(async () => result);
    const withGithub = createSkillSourceResolver({
      env: createEnvironment({ home: box.home, env: box.envVars }),
      github,
    });
    expect(await withGithub.inspect(input)).toBe(result);
    expect(github).toHaveBeenCalledWith(input);
  });
});
