import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { runSandboxCli } from "./cli.js";

function createCaptureIo() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    io: {
      stdout: (line: string) => stdout.push(line),
      stderr: (line: string) => stderr.push(line),
    },
  };
}

describe("sandbox CLI", () => {
  test("prints usage on --help", async () => {
    const capture = createCaptureIo();
    const code = await runSandboxCli(["--help"], capture.io);

    expect(code).toBe(0);
    expect(capture.stderr).toEqual([]);
    const output = capture.stdout.join("\n");
    expect(output).toContain("pnpm sandbox:create");
    expect(output).toContain("populatedHome");
    expect(output).toContain("withComments");
  });

  test("rejects unknown fixture names with exit code 1", async () => {
    const capture = createCaptureIo();
    const code = await runSandboxCli(
      ["/tmp/unused", "doesNotExist"],
      capture.io,
    );

    expect(code).toBe(1);
    expect(capture.stderr.join("\n")).toContain(
      'Unknown fixture "doesNotExist"',
    );
  });

  test("populates a target directory with the requested fixture and prints its tree", async () => {
    const parent = await mkdtemp(join(tmpdir(), "agent-hub-cli-test-"));
    const targetDir = join(parent, "sandbox-home");
    const capture = createCaptureIo();

    try {
      const code = await runSandboxCli(
        [targetDir, "populatedHome"],
        capture.io,
      );

      expect(code).toBe(0);
      expect(capture.stderr).toEqual([]);
      const output = capture.stdout.join("\n");
      expect(output).toContain("Created sandbox (populatedHome)");
      expect(output).toContain(
        ".claude/skills/code-review -> .agents/skills/code-review",
      );
      expect(output).toContain(".codex/config.toml");
      expect((await stat(join(targetDir, ".claude.json"))).isFile()).toBe(true);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
});
