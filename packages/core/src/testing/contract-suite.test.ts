import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  checkSkillInstall,
  runAdapterContractSuite,
} from "./contract-suite.js";
import { createFakeHarnessAdapter } from "./fake-harness.js";
import type { SandboxFixture } from "./sandbox.js";

const emptyHome: SandboxFixture = { name: "fake-empty", files: {} };
const populatedHome: SandboxFixture = {
  name: "fake-populated",
  files: {
    ".fake/skills/fixture-skill": { symlink: "skills-source/fixture-skill" },
    "skills-source/fixture-skill/SKILL.md": "---\nname: fixture-skill\n---\n",
    ".fake/settings.json": '{\n  "unrelated": true\n}\n',
    ".fake/mcp.json": JSON.stringify({
      untouched: "keep",
      servers: {
        fixture: {
          transport: { type: "stdio", command: "fixture", args: [], env: {} },
          enabled: true,
          extra: "keep",
        },
      },
    }),
    ".fake/protected.txt": "protected fixture",
  },
};

runAdapterContractSuite(createFakeHarnessAdapter, { emptyHome, populatedHome });

test.each(["outside.txt", ".fake/protected.txt"])(
  "the contract check rejects a plan that writes %s",
  async (path) => {
    const makeInvalidAdapter = () => {
      const adapter = createFakeHarnessAdapter();
      const install = adapter.skills.planInstall;
      adapter.skills.planInstall = async (ctx, skill) => {
        ctx.fs.writeText(
          join(ctx.env.homeDir, path),
          "unexpected overlay change",
        );
        return install(ctx, skill);
      };
      return adapter;
    };

    await expect(
      checkSkillInstall(makeInvalidAdapter, populatedHome),
    ).rejects.toMatchObject({
      code: "PATH_FORBIDDEN",
    });
  },
);

test("the contract check detects direct disk mutations inside a writable root", async () => {
  const makeInvalidAdapter = () => {
    const adapter = createFakeHarnessAdapter();
    const install = adapter.skills.planInstall;
    adapter.skills.planInstall = async (ctx, skill) => {
      await writeFile(join(ctx.paths.configRoot, "settings.json"), "{}");
      return install(ctx, skill);
    };
    return adapter;
  };

  await expect(
    checkSkillInstall(makeInvalidAdapter, populatedHome),
  ).rejects.toThrow("Adapter changed the sandbox on disk");
});
