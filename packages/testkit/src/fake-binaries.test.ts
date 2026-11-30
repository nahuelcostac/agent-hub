import { describe, expect, test } from "vitest";
import { fakeBinaries } from "./fake-binaries.js";

describe("fakeBinaries", () => {
  test("simulates claude and codex --version outputs and which paths", async () => {
    const bins = fakeBinaries({
      claude: { version: "2.1.332 (Claude Code)" },
      codex: { version: "codex-cli 0.166.0", path: "/opt/homebrew/bin/codex" },
    });

    expect(await bins.which("claude")).toBe("/usr/local/bin/claude");
    expect(await bins.which("codex")).toBe("/opt/homebrew/bin/codex");
    expect(await bins.which("unknown-tool")).toBeNull();

    expect(await bins.exec("claude", ["--version"])).toEqual({
      code: 0,
      stdout: "2.1.332 (Claude Code)\n",
      stderr: "",
    });

    expect(await bins.exec("codex", ["--version"])).toEqual({
      code: 0,
      stdout: "codex-cli 0.166.0\n",
      stderr: "",
    });

    expect(await bins.exec("codex", ["-V"])).toEqual({
      code: 0,
      stdout: "codex-cli 0.166.0\n",
      stderr: "",
    });
  });

  test("returns exit code 127 for missing binaries and 1 for unsupported args", async () => {
    const bins = fakeBinaries({
      claude: { version: "2.1.332 (Claude Code)" },
    });

    const missing = await bins.exec("codex", ["--version"]);
    expect(missing.code).toBe(127);
    expect(missing.stdout).toBe("");
    expect(missing.stderr).toContain("command not found");

    const unsupported = await bins.exec("claude", ["mcp", "list"]);
    expect(unsupported.code).toBe(1);
    expect(unsupported.stdout).toBe("");
    expect(unsupported.stderr).toContain("unsupported fake arguments");
  });

  test("ignores Object.prototype property names", async () => {
    const bins = fakeBinaries({});

    expect(await bins.which("toString")).toBeNull();
    expect(await bins.which("constructor")).toBeNull();
    expect((await bins.exec("toString", ["--version"])).code).toBe(127);
  });
});
