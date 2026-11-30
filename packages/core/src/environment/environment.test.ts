import { basename, dirname, join } from "node:path";
import { expect, test } from "vitest";
import { createEnvironment } from "./environment.js";

test("uses the injected environment and normalizes configured paths", () => {
  const env = createEnvironment({
    env: { HOME: "/virtual/home/../home", AGENT_HUB_HOME: "/virtual/store" },
  });
  expect(env.homeDir).toBe("/virtual/home");
  expect(env.agentHubHome).toBe("/virtual/store");
  expect(env.sandbox).toBe(false);
});

test("leaves directory overrides absent by default in a sandbox", () => {
  const env = createEnvironment({
    home: "/virtual/sandbox",
    env: { HOME: "/virtual/home" },
  });

  expect(env.env).toEqual({ HOME: "/virtual/sandbox" });
  expect(env.agentHubHome).toBe("/virtual/sandbox/.agent-hub");
});

test("drops inherited directory overrides outside the sandbox", () => {
  const env = createEnvironment({
    home: "/virtual/sandbox",
    env: {
      CLAUDE_CONFIG_DIR: "/virtual/sandbox-sibling/claude",
      CODEX_HOME: "../codex",
      AGENT_HUB_HOME: "/virtual/home/.agent-hub",
    },
  });

  expect(env.env).toEqual({ HOME: "/virtual/sandbox" });
  expect(env.agentHubHome).toBe("/virtual/sandbox/.agent-hub");
});

test("selects sandbox HOME and supports injected binaries", async () => {
  const which = async () => "/virtual/bin/codex";
  const exec = async () => ({
    code: 0,
    stdout: "codex-cli 0.166.0",
    stderr: "",
  });
  const env = createEnvironment({
    home: "/virtual/sandbox",
    env: {
      HOME: "/virtual/home",
      CODEX_HOME: "/virtual/sandbox/codex-demo",
      CLAUDE_CONFIG_DIR: "claude-demo",
      AGENT_HUB_HOME: "state/../agent-hub-demo",
    },
    which,
    exec,
  });

  expect(env).toMatchObject({
    homeDir: "/virtual/sandbox",
    agentHubHome: "/virtual/sandbox/agent-hub-demo",
    sandbox: true,
    env: {
      HOME: "/virtual/sandbox",
      AGENT_HUB_HOME: "/virtual/sandbox/agent-hub-demo",
      CLAUDE_CONFIG_DIR: "/virtual/sandbox/claude-demo",
      CODEX_HOME: "/virtual/sandbox/codex-demo",
    },
  });
  expect(await env.which("codex")).toBe("/virtual/bin/codex");
  expect(await env.exec("codex", ["--version"])).toEqual(await exec());
});

test("finds executables and invokes commands with literal arguments and a timeout", async () => {
  const bin = basename(process.execPath);
  const env = createEnvironment({
    home: "/virtual/sandbox",
    env: { PATH: dirname(process.execPath) },
  });
  expect(await env.which(bin)).toBe(process.execPath);
  expect(
    await env.which(join(dirname(process.execPath), "agent-hub-missing")),
  ).toBeNull();
  expect(await env.exec(bin, ["-p", "process.argv[1]", "a; echo b"])).toEqual({
    code: 0,
    stdout: "a; echo b\n",
    stderr: "",
  });
  expect(
    await env.exec(bin, [
      "-e",
      "process.stderr.write('failed'); process.exit(3)",
    ]),
  ).toEqual({
    code: 3,
    stdout: "",
    stderr: "failed",
  });
  expect(
    await env.exec(bin, ["-e", "setInterval(() => {}, 1000)"], {
      timeoutMs: 50,
    }),
  ).toMatchObject({
    code: 124,
  });
});
