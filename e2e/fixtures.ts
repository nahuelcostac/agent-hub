import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test as base, expect } from "@playwright/test";

const execFileAsync = promisify(execFile);
const sandboxCli = fileURLToPath(
  new URL("../packages/testkit/dist/cli.js", import.meta.url),
);
const serverCli = fileURLToPath(
  new URL("../apps/server/dist/cli.js", import.meta.url),
);

function isolatedEnv(home: string) {
  return {
    HOME: home,
    TMPDIR: home,
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_CONFIG_HOME: join(home, ".config"),
    PATH: "/usr/bin:/bin",
  };
}

export const skillName = "e2e-skill";
export const skillMarkdown = `---
name: ${skillName}
description: A skill for the Agent Hub browser tests.
---

# Browser test skill
`;
export const skillReference = "Check the resulting files.\n";

export const test = base.extend<{ home: string; skillRepo: string }>({
  launchOptions: async ({ launchOptions }, use) => {
    const home = await mkdtemp(join(tmpdir(), "agent-hub-chromium-"));
    try {
      await use({ ...launchOptions, env: isolatedEnv(home) });
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },

  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires destructuring the fixture dependencies.
  home: async ({}, use) => {
    const home = await realpath(
      await mkdtemp(join(tmpdir(), "agent-hub-e2e-")),
    );
    try {
      await execFileAsync(
        process.execPath,
        [sandboxCli, home, "populatedHome"],
        {
          cwd: home,
          env: isolatedEnv(home),
          timeout: 10_000,
        },
      );
      await use(home);
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },

  skillRepo: async ({ home }, use) => {
    const repo = join(home, "source-repo");
    const skill = join(repo, "skills", skillName);
    await mkdir(join(skill, "references"), { recursive: true });
    await writeFile(join(skill, "SKILL.md"), skillMarkdown);
    await writeFile(join(skill, "references", "checks.md"), skillReference);

    const git = (...args: string[]) =>
      execFileAsync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
        cwd: repo,
        env: {
          ...isolatedEnv(home),
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_ALLOW_PROTOCOL: "file",
        },
        timeout: 5_000,
      });
    await git("init", "--template=");
    await git("add", "skills");
    await git(
      "-c",
      "user.name=Agent Hub E2E",
      "-c",
      "user.email=e2e@example.test",
      "commit",
      "-m",
      "Seed the test skill",
    );
    await use(repo);
  },

  baseURL: async ({ home }, use) => {
    const child = spawn(
      process.execPath,
      [serverCli, "--home", home, "--port", "0", "--no-open"],
      { cwd: home, env: isolatedEnv(home), stdio: ["ignore", "pipe", "pipe"] },
    );
    const closed = new Promise<void>((resolve) => child.once("close", resolve));
    const lines = createInterface({ input: child.stdout });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });

    const ready = new Promise<string>((resolve, reject) => {
      child.once("error", reject);
      lines.on("line", (line) => {
        if (/^http:\/\/127\.0\.0\.1:[1-9]\d*$/.test(line)) resolve(line);
      });
      child.once("close", (code, signal) =>
        reject(
          new Error(
            `Agent Hub exited before startup (${code ?? signal}). ${stderr.trim()}`,
          ),
        ),
      );
    });

    const timeout = new AbortController();
    try {
      const url = await Promise.race([
        ready,
        delay(10_000, undefined, { signal: timeout.signal }).then(() => {
          throw new Error(
            `Agent Hub did not print its loopback URL. ${stderr.trim()}`,
          );
        }),
      ]);
      timeout.abort();
      await use(url);
    } finally {
      timeout.abort();
      lines.close();
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        child.kill("SIGTERM");
        const forceKill = setTimeout(() => child.kill("SIGKILL"), 2_000);
        try {
          await closed;
        } finally {
          clearTimeout(forceKill);
        }
      } else {
        await closed;
      }
    }
  },

  context: async ({ context, baseURL }, use) => {
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === baseURL
        ? route.continue()
        : route.abort(),
    );
    await use(context);
  },
});

export { expect };
