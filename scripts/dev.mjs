#!/usr/bin/env node
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { lstat, mkdir, readdir, realpath, rm } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const DEFAULT_SERVER_PORT = 4519;
const DEFAULT_WEB_PORT = 5173;
const MAX_PORT = 65535;
const SERVER_STARTUP_TIMEOUT_MS = 15_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;

const HELP = `Usage: pnpm dev [--reset] [--home <dir>] [--port <n>] [--web-port <n>]

  --reset         Recreate the sandbox HOME from the populatedHome fixture.
  --home <dir>    Sandbox HOME inside the repository .sandbox/ directory.
  --port <n>      Starting API server port (default ${DEFAULT_SERVER_PORT}).
  --web-port <n>  Starting Vite dev server port (default ${DEFAULT_WEB_PORT}).
  --help          Show this help.`;

function isEqualOrInside(parent, candidate) {
  const rel = relative(parent, candidate);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
  );
}

function parsePort(raw, name) {
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 0 || port > MAX_PORT) {
    throw new Error(`${name} must be an integer from 0 to ${MAX_PORT}.`);
  }
  return port;
}

function parseDevArgs(argv) {
  const normalized = argv[0] === "--" ? argv.slice(1) : argv;
  const { values } = parseArgs({
    args: normalized,
    options: {
      reset: { type: "boolean", default: false },
      home: { type: "string" },
      port: { type: "string", default: String(DEFAULT_SERVER_PORT) },
      "web-port": { type: "string", default: String(DEFAULT_WEB_PORT) },
      help: { type: "boolean", default: false },
    },
  });
  return {
    reset: values.reset,
    home: values.home,
    serverPort: parsePort(values.port, "--port"),
    webPort: parsePort(values["web-port"], "--web-port"),
    help: values.help,
  };
}

async function runBuild(repoRoot) {
  const tscBin = join(repoRoot, "node_modules/typescript/bin/tsc");
  const child = spawn(process.execPath, [tscBin, "-b"], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  const [code, signal] = await once(child, "exit");
  if (code !== 0) {
    throw new Error(
      `TypeScript build failed (${signal ? `signal ${signal}` : `exit code ${code}`}).`,
    );
  }
}

async function assertRealDirectory(dirPath, label) {
  try {
    const info = await lstat(dirPath);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error(
        `Refusing to run dev mode: ${label} (${dirPath}) must be a real directory, not a symlink or file.`,
      );
    }
  } catch (error) {
    if (error && error.code === "ENOENT") return;
    throw error;
  }
}

async function resolveSafeSandbox(repoRoot, hostHome, requestedHome, reset) {
  const sandboxRoot = join(repoRoot, ".sandbox");
  await assertRealDirectory(sandboxRoot, ".sandbox");

  const targetDir = requestedHome
    ? resolve(repoRoot, requestedHome)
    : sandboxRoot;
  if (!isEqualOrInside(sandboxRoot, targetDir)) {
    throw new Error(
      `Refusing to run dev mode: resolved HOME "${targetDir}" must be inside "${sandboxRoot}".`,
    );
  }

  await assertRealDirectory(targetDir, "sandbox HOME");

  if (reset) {
    await rm(targetDir, { recursive: true, force: true });
  }
  await mkdir(targetDir, { recursive: true });

  const resolvedSandboxRoot = await realpath(sandboxRoot);
  const resolvedSandbox = await realpath(targetDir);
  const resolvedHostHome = await realpath(hostHome).catch(() => hostHome);

  if (
    !isEqualOrInside(repoRoot, resolvedSandboxRoot) ||
    resolvedSandboxRoot === repoRoot ||
    !isEqualOrInside(resolvedSandboxRoot, resolvedSandbox) ||
    resolvedSandbox === resolvedHostHome ||
    isEqualOrInside(resolvedSandbox, resolvedHostHome)
  ) {
    throw new Error(
      `Refusing to run dev mode: sandbox HOME "${resolvedSandbox}" is not safely isolated inside "${sandboxRoot}".`,
    );
  }

  return resolvedSandbox;
}

async function startApiServer({
  repoRoot,
  sandboxDir,
  sandboxEnv,
  serverPort,
  token,
}) {
  const serverCli = join(repoRoot, "apps/server/dist/cli.js");
  const child = spawn(
    process.execPath,
    [
      serverCli,
      "--home",
      sandboxDir,
      "--port",
      String(serverPort),
      "--no-open",
      "--token-stdin",
    ],
    {
      cwd: repoRoot,
      env: { ...sandboxEnv.env },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );

  child.stdin.end(`${token}\n`);

  const serverUrl = await new Promise((resolveUrl, rejectUrl) => {
    let settled = false;
    const rl = createInterface({ input: child.stdout });
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      rl.close();
      void terminateChild(child);
      rejectUrl(
        new Error(
          `API server did not become ready within ${SERVER_STARTUP_TIMEOUT_MS}ms.`,
        ),
      );
    }, SERVER_STARTUP_TIMEOUT_MS);

    const fail = (message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.close();
      rejectUrl(new Error(message));
    };

    child.once("error", (error) => {
      fail(`Failed to start API server: ${error.message}`);
    });
    child.once("exit", (code, signal) => {
      fail(
        `API server exited before becoming ready (${signal ? `signal ${signal}` : `code ${code}`}).`,
      );
    });

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!settled && /^http:\/\/127\.0\.0\.1:\d+$/.test(trimmed)) {
        settled = true;
        clearTimeout(timer);
        resolveUrl(trimmed);
        return;
      }
      if (trimmed.length > 0) {
        console.log(`[server] ${trimmed}`);
      }
    });
  });

  return { child, url: serverUrl };
}

function startViteServer({ repoRoot, sandboxEnv, serverUrl, token, webPort }) {
  const webDir = join(repoRoot, "apps/web");
  const viteBin = join(webDir, "node_modules/vite/bin/vite.js");
  return spawn(
    process.execPath,
    [viteBin, "--host", "127.0.0.1", "--port", String(webPort)],
    {
      cwd: webDir,
      env: {
        ...sandboxEnv.env,
        AGENT_HUB_API_URL: serverUrl,
        AGENT_HUB_DEV_TOKEN: token,
        AGENT_HUB_WEB_PORT: String(webPort),
      },
      stdio: "inherit",
    },
  );
}

async function terminateChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = once(child, "exit").catch(() => undefined);
  child.kill("SIGTERM");
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise((resolveTimeout) =>
      setTimeout(() => resolveTimeout(true), SHUTDOWN_TIMEOUT_MS),
    ),
  ]);
  if (timedOut && child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await exited;
  }
}

async function main() {
  const options = parseDevArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }

  const repoRoot = await realpath(
    fileURLToPath(new URL("..", import.meta.url)),
  );
  await runBuild(repoRoot);

  const [{ createEnvironment }, { fixtures, populateSandbox }] =
    await Promise.all([
      import("../packages/core/dist/index.js"),
      import("../packages/testkit/dist/index.js"),
    ]);

  const hostEnv = createEnvironment();
  const sandboxDir = await resolveSafeSandbox(
    repoRoot,
    hostEnv.homeDir,
    options.home,
    options.reset,
  );
  const sandboxEnv = createEnvironment({ home: sandboxDir });
  const resolvedEnvHome = await realpath(sandboxEnv.homeDir);

  if (!sandboxEnv.sandbox || resolvedEnvHome !== sandboxDir) {
    throw new Error(
      `Refusing to run dev mode: Environment resolved HOME "${resolvedEnvHome}" instead of "${sandboxDir}".`,
    );
  }

  const existingEntries = await readdir(sandboxDir);
  if (existingEntries.length === 0) {
    await populateSandbox(sandboxDir, fixtures.populatedHome);
    console.log(
      `[dev] Initialized sandbox HOME from populatedHome fixture: ${sandboxDir}`,
    );
  } else {
    console.log(
      `[dev] Reusing existing sandbox HOME: ${sandboxDir} (pass --reset to recreate)`,
    );
  }

  const token = randomBytes(32).toString("hex");
  const { child: serverChild, url: serverUrl } = await startApiServer({
    repoRoot,
    sandboxDir,
    sandboxEnv,
    serverPort: options.serverPort,
    token,
  });
  console.log(`[dev] API server listening on ${serverUrl}`);

  const viteChild = startViteServer({
    repoRoot,
    sandboxEnv,
    serverUrl,
    token,
    webPort: options.webPort,
  });

  let shutdownPromise;
  const shutdown = (exitCode) => {
    if (!shutdownPromise) {
      shutdownPromise = Promise.all([
        terminateChild(viteChild),
        terminateChild(serverChild),
      ]).then(() => {
        process.exitCode = exitCode;
      });
    }
    return shutdownPromise;
  };

  process.once("SIGINT", () => {
    void shutdown(0);
  });
  process.once("SIGTERM", () => {
    void shutdown(0);
  });

  const watchChild = (name, child) =>
    new Promise((resolveExit) => {
      child.once("error", (error) => {
        resolveExit({ name, code: 1, signal: null, error });
      });
      child.once("exit", (code, signal) => {
        resolveExit({ name, code, signal, error: null });
      });
    });

  const firstExit = await Promise.race([
    watchChild("API server", serverChild),
    watchChild("Vite dev server", viteChild),
  ]);

  if (shutdownPromise) {
    await shutdownPromise;
  } else {
    const detail = firstExit.error
      ? firstExit.error.message
      : firstExit.signal
        ? `signal ${firstExit.signal}`
        : `code ${firstExit.code}`;
    console.error(
      `[dev] ${firstExit.name} exited unexpectedly (${detail}). Stopping remaining process...`,
    );
    await shutdown(firstExit.code || 1);
  }
}

main().catch((error) => {
  console.error(
    `[dev] ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
