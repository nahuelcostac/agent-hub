#!/usr/bin/env node
/**
 * Captures documentation screenshots of Agent Hub against a disposable sandbox
 * populated with @agent-hub/testkit's `populatedHome` fixture.
 *
 * Prerequisites:
 *   pnpm build
 *
 * Usage (once @playwright/test is installed in the workspace):
 *   node docs/images/capture.mjs
 *
 * Usage with a temporary Playwright install outside the repository:
 *   pnpm --dir /tmp/agent-hub-pw add @playwright/test
 *   node docs/images/capture.mjs --playwright-dir /tmp/agent-hub-pw
 */
import { spawn } from "node:child_process";
import { chmod, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const OUTPUT_DIR = resolve(fileURLToPath(new URL(".", import.meta.url)));
const SANDBOX_DIR = "/tmp/agent-hub-demo";
const SERVER_CLI = join(REPO_ROOT, "apps/server/dist/cli.js");
const VIEWPORT = { width: 1280, height: 800 };

const DEMO_SKILL_MD = `---
name: release-notes
description: Draft concise changelog entries and release notes from merged pull requests.
---

# Release Notes

Summarize user-facing changes grouped by features, fixes, and security updates.
`;

function parseCliOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      "playwright-dir": { type: "string" },
    },
  });
  return {
    playwrightDir: values["playwright-dir"],
  };
}

async function loadPlaywright(playwrightDir) {
  try {
    return await import("@playwright/test");
  } catch {
    const searchDir = playwrightDir ?? "/tmp/agent-hub-pw";
    const requireFromDir = createRequire(join(searchDir, "package.json"));
    try {
      return requireFromDir("@playwright/test");
    } catch {
      return requireFromDir("playwright");
    }
  }
}

async function createFakeBinaries(sandboxDir) {
  const binDir = join(sandboxDir, ".demo-bin");
  await mkdir(binDir, { recursive: true });

  const scripts = {
    claude: '#!/bin/sh\necho "2.1.332 (Claude Code)"\n',
    codex: '#!/bin/sh\necho "codex-cli 0.166.0"\n',
  };

  for (const [name, content] of Object.entries(scripts)) {
    const scriptPath = join(binDir, name);
    await writeFile(scriptPath, content, "utf8");
    await chmod(scriptPath, 0o755);
  }
  return binDir;
}

async function createDemoSkillSource(sandboxDir) {
  const sourceDir = join(sandboxDir, "demo-skills");
  const skillDir = join(sourceDir, "release-notes");
  await mkdir(skillDir, { recursive: true });
  await writeFile(join(skillDir, "SKILL.md"), DEMO_SKILL_MD, "utf8");
  return sourceDir;
}

async function startServer(sandboxDir, binDir) {
  const child = spawn(
    process.execPath,
    [SERVER_CLI, "--home", sandboxDir, "--port", "0", "--no-open"],
    {
      cwd: sandboxDir,
      env: {
        HOME: sandboxDir,
        TMPDIR: sandboxDir,
        XDG_CACHE_HOME: join(sandboxDir, ".cache"),
        XDG_CONFIG_HOME: join(sandboxDir, ".config"),
        PATH: `${binDir}:/usr/bin:/bin`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  const lines = createInterface({ input: child.stdout });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });

  const ready = new Promise((resolveUrl, rejectUrl) => {
    child.once("error", rejectUrl);
    lines.on("line", (line) => {
      const trimmed = line.trim();
      if (/^http:\/\/127\.0\.0\.1:[1-9]\d*$/.test(trimmed)) {
        resolveUrl(trimmed);
      }
    });
    child.once("close", (code, signal) => {
      rejectUrl(
        new Error(
          `Agent Hub exited before startup (${code ?? signal}). ${stderr.trim()}`,
        ),
      );
    });
  });

  const timeout = new AbortController();
  try {
    const url = await Promise.race([
      ready,
      delay(15_000, undefined, { signal: timeout.signal }).then(() => {
        throw new Error(`Server startup timed out. ${stderr.trim()}`);
      }),
    ]);
    timeout.abort();
    return {
      url,
      async stop() {
        lines.close();
        if (child.exitCode === null && child.signalCode === null) {
          const closed = new Promise((resolveClose) =>
            child.once("close", resolveClose),
          );
          child.kill("SIGTERM");
          await Promise.race([closed, delay(2_000)]);
          if (child.exitCode === null && child.signalCode === null) {
            child.kill("SIGKILL");
            await closed;
          }
        }
      },
    };
  } catch (error) {
    timeout.abort();
    lines.close();
    child.kill("SIGKILL");
    throw error;
  }
}

async function captureScreen(page, filename, { fullPage = false } = {}) {
  const outputPath = join(OUTPUT_DIR, filename);
  await page.screenshot({ path: outputPath, fullPage });
  const info = await stat(outputPath);
  const sizeKb = Math.round((info.size / 1024) * 10) / 10;
  console.log(`Captured ${filename} (${sizeKb} KB)`);
}

async function main() {
  const { playwrightDir } = parseCliOptions(process.argv.slice(2));
  const { chromium } = await loadPlaywright(playwrightDir);
  const { fixtures, populateSandbox } = await import(
    join(REPO_ROOT, "packages/testkit/dist/index.js")
  );

  await rm(SANDBOX_DIR, { recursive: true, force: true });
  await mkdir(SANDBOX_DIR, { recursive: true });

  let server;
  let browser;
  try {
    await populateSandbox(SANDBOX_DIR, fixtures.populatedHome);
    const binDir = await createFakeBinaries(SANDBOX_DIR);
    const demoSkillSource = await createDemoSkillSource(SANDBOX_DIR);
    server = await startServer(SANDBOX_DIR, binDir);

    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: VIEWPORT,
      colorScheme: "light",
    });
    await context.route("**/*", (route) => {
      const origin = new URL(route.request().url()).origin;
      return origin === server.url ? route.continue() : route.abort();
    });

    const page = await context.newPage();

    // 1. Dashboard
    await page.goto(`${server.url}/`, { waitUntil: "networkidle" });
    await page.getByRole("region", { name: "Claude Code" }).waitFor();
    await captureScreen(page, "dashboard.png");

    // 2. Skills catalog
    await page.goto(`${server.url}/skills`, { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "commit-helper" }).waitFor();
    await captureScreen(page, "skills-catalog.png");

    // 3. Skill detail
    await page.goto(`${server.url}/skills/commit-helper`, {
      waitUntil: "networkidle",
    });
    await page.getByRole("heading", { name: "commit-helper" }).waitFor();
    await captureScreen(page, "skill-detail.png");

    // 4. Skill install wizard (Step 2: Inspect)
    await page.goto(`${server.url}/skills/install`, {
      waitUntil: "networkidle",
    });
    await page.getByRole("tab", { name: "Local folder" }).click();
    await page.getByLabel("Folder path").fill(demoSkillSource);
    await page.getByRole("button", { name: "Inspect source" }).click();
    await page.getByRole("checkbox", { name: "release-notes" }).waitFor();
    await captureScreen(page, "skill-install.png");

    // 5. MCP servers list
    await page.goto(`${server.url}/mcp`, { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Edit postgres" }).waitFor();
    await captureScreen(page, "mcp-servers.png");

    // 6. Add MCP server form (shows recommended env-var secret handling)
    await page.goto(`${server.url}/mcp/new`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Add MCP server" }).waitFor();
    await page.getByLabel("Name", { exact: true }).fill("github");
    await page
      .getByLabel("Description", { exact: true })
      .fill("GitHub repositories, issues, and pull requests");
    await page.getByLabel("Command", { exact: true }).fill("npx");
    await page.getByRole("button", { name: "Add argument" }).click();
    await page.getByLabel("Argument", { exact: true }).fill("-y");
    await page.getByRole("button", { name: "Add variable" }).click();
    await page
      .getByLabel("Variable name", { exact: true })
      .fill("GITHUB_TOKEN");
    await page
      .getByLabel("Source environment variable", { exact: true })
      .fill("GITHUB_TOKEN");
    await page
      .getByRole("checkbox", { name: "Claude Code", exact: true })
      .check();
    await page.getByRole("checkbox", { name: "Codex", exact: true }).check();
    await page.evaluate(() => window.scrollTo(0, 0));
    await captureScreen(page, "mcp-form.png", { fullPage: true });

    // 7. Review changes dialog with unified diff (disable code-review in Codex)
    await page.goto(`${server.url}/skills`, { waitUntil: "networkidle" });
    await page
      .getByRole("switch", { name: "Enable code-review in Codex" })
      .click();
    const review = page.getByRole("dialog", { name: "Review changes" });
    await review.waitFor();
    await review
      .getByRole("button", { name: /Modify file .*config\.toml/ })
      .click();
    await review.getByText("+[[skills.config]]", { exact: true }).waitFor();
    await captureScreen(page, "change-review.png");

    // 8. Apply the change and capture Changes & backups
    await review.getByRole("button", { name: "Apply", exact: true }).click();
    await review.waitFor({ state: "hidden" });
    await page.goto(`${server.url}/changes`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Restore", exact: true }).waitFor();
    await captureScreen(page, "changes-backups.png");
  } finally {
    await browser?.close();
    await server?.stop();
    await rm(SANDBOX_DIR, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
