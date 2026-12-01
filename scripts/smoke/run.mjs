import { once } from "node:events";
import { mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir, userInfo } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  createCli,
  requireCheck,
  SmokeFailure,
  verifyClaudeMcp,
  verifyClaudeSkill,
  verifyCodexMcp,
  verifyCodexSkill,
} from "./harnesses.mjs";

const skillName = "agent-hub-smoke-skill";
const envName = "AGENT_HUB_SMOKE_ENV";
const envValue = "agent-hub-smoke-value";
const configFiles = [".claude.json", ".codex/config.toml"];
let failures = 0;
let passed = 0;
let skipped = 0;

function isWithin(parent, path) {
  const suffix = relative(parent, path);
  return (
    suffix !== ".." && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
  );
}

async function mtimes(home) {
  return Promise.all(
    configFiles.map(async (file) => {
      try {
        return (
          await stat(join(home, file), { bigint: true })
        ).mtimeNs.toString();
      } catch (error) {
        if (error.code === "ENOENT") return "missing";
        throw new SmokeFailure(`Could not stat ~/${file} (${error.code})`);
      }
    }),
  );
}

async function check(label, run) {
  try {
    await run();
    console.log(`PASS ${label}`);
    passed++;
  } catch (error) {
    console.error(
      `FAIL ${label} | ${error instanceof SmokeFailure ? error.message : "Unexpected error"}`,
    );
    failures++;
  }
}

async function startStub() {
  let messages = 0;
  const server = createServer((request, response) => {
    if (
      request.method === "POST" &&
      request.url?.split("?")[0] === "/v1/messages"
    ) {
      messages++;
    }
    request.resume();
    response.writeHead(400, { "Content-Type": "application/json" });
    response.end(
      '{"type":"error","error":{"type":"invalid_request_error","message":"offline stub"}}',
    );
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
  } catch (error) {
    throw new SmokeFailure(
      `Could not start the loopback HTTP stub (${error.code})`,
    );
  }
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    get messages() {
      return messages;
    },
    async close() {
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

async function main() {
  let core;
  let createSandbox;
  let createClaudeCodeAdapter;
  let createCodexAdapter;
  try {
    [
      core,
      { createSandbox },
      { createClaudeCodeAdapter },
      { createCodexAdapter },
    ] = await Promise.all([
      import("../../packages/core/dist/index.js"),
      import("../../packages/testkit/dist/index.js"),
      import("../../packages/adapter-claude-code/dist/index.js"),
      import("../../packages/adapter-codex/dist/index.js"),
    ]);
  } catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    throw new SmokeFailure(
      "Build the workspace first with pnpm install and pnpm build",
    );
  }

  const accountHome = await realpath(userInfo().homedir);
  const tmp = await realpath(tmpdir());
  requireCheck(
    !isWithin(accountHome, tmp),
    "The temporary directory is inside the real HOME",
  );
  const before = await mtimes(accountHome);
  const sandbox = await createSandbox({
    env: { CLAUDE_CONFIG_DIR: ".claude", CODEX_HOME: ".codex" },
    files: {},
  });
  const { home, envVars } = sandbox;
  let stub;
  try {
    requireCheck(
      !isWithin(accountHome, home) &&
        home !== tmp &&
        isWithin(tmp, home) &&
        Object.values(envVars).every((path) => isWithin(home, path)),
      "The harness configuration paths are outside the temporary sandbox",
    );
    const host = core.createEnvironment();
    const harnesses = [];
    for (const [command, adapter] of [
      ["claude", createClaudeCodeAdapter()],
      ["codex", createCodexAdapter()],
    ]) {
      const bin = await host.which(command);
      if (bin) harnesses.push({ command, adapter, bin });
      else {
        console.log(
          `SKIP ${adapter.displayName} | ${command} unavailable on PATH`,
        );
        skipped++;
      }
    }
    if (!harnesses.length) return;

    const work = join(home, "work");
    const targetDir = join(home, "fixtures", skillName);
    await mkdir(work);
    // Codex needs its home directory before the first skills/list request.
    await mkdir(envVars.CODEX_HOME);
    await mkdir(targetDir, { recursive: true });
    await writeFile(
      join(targetDir, "SKILL.md"),
      `---\nname: ${skillName}\ndescription: A local fixture for Agent Hub smoke tests.\n---\nPrint a smoke test marker.\n`,
    );
    stub = await startStub();
    const environment = core.createEnvironment({
      home,
      env: {
        ...envVars,
        PATH: host.env.PATH,
        TMPDIR: home,
        XDG_CONFIG_HOME: join(home, ".config"),
        XDG_CACHE_HOME: join(home, ".cache"),
        XDG_DATA_HOME: join(home, ".local", "share"),
        XDG_STATE_HOME: join(home, ".local", "state"),
        [envName]: envValue,
      },
    });
    const servers = [
      {
        name: "agent-hub-smoke-stdio",
        transport: {
          type: "stdio",
          command: "/bin/echo",
          args: ["agent-hub-smoke"],
          env: { [envName]: { fromEnv: envName } },
        },
      },
      {
        name: "agent-hub-smoke-http",
        transport: { type: "http", url: `${stub.url}/mcp`, headers: {} },
      },
    ];
    for (const harness of harnesses) {
      await verifyHarness(
        core,
        environment,
        harness,
        work,
        stub,
        servers,
        targetDir,
      );
    }
  } finally {
    try {
      try {
        await stub?.close();
      } finally {
        await sandbox.cleanup();
      }
    } finally {
      const after = await mtimes(accountHome);
      for (const [index, file] of configFiles.entries()) {
        const label = `real HOME ~/${file} mtime (ns) | before=${before[index]} after=${after[index]}`;
        await check(label, () => {
          requireCheck(
            before[index] === after[index],
            "Real config mtime changed",
          );
        });
      }
    }
  }
}

async function verifyHarness(
  core,
  env,
  { command, adapter, bin },
  work,
  stub,
  servers,
  targetDir,
) {
  const claude = command === "claude";
  const cli = createCli(bin, work, {
    ...env.env,
    ...(claude
      ? {
          ANTHROPIC_API_KEY: "sk-ant-dummy-offline-test",
          ANTHROPIC_BASE_URL: stub.url,
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        }
      : { OPENAI_BASE_URL: stub.url }),
  });
  const label = adapter.displayName;
  await check(`${label} version`, async () => {
    const output = (await cli.run(["--version"])).trim();
    const version = /^[\w ().-]*\b\d+\.\d+\.\d+[\w ().-]*$/.exec(output);
    requireCheck(version, "Unexpected version format");
    console.log(`    ${version[0]}`);
  });

  const { writableRoots, neverTouch } = adapter.resolvePaths(env);
  const guard = core.createPathGuard({
    writableRoots,
    neverTouch,
    sandboxRoot: env.homeDir,
  });
  const engine = core.createApplyEngine({
    env,
    guard,
    backups: core.createBackupService(env),
  });
  const store = core.createPlanStore();
  async function apply(kind, subject, planOperation) {
    const fs = core.createPlanningFs(env, guard);
    const ctx = core.createAdapterContext(env, adapter, fs);
    const diagnostics = await planOperation(ctx);
    const plan = store.create({
      operations: [{ kind, summary: kind, subject, harnessId: adapter.id }],
      changes: await fs.changes(),
      diagnostics,
    });
    requireCheck(!plan.blocking, `${kind} was blocked by the adapter`);
    requireCheck(plan.changes.length > 0, `${kind} produced no changes`);
    try {
      await engine.apply(store.get(plan.id));
      store.markApplied(plan.id);
    } catch (error) {
      throw new SmokeFailure(
        `${kind} could not be applied (${error.code ?? "unknown error"})`,
      );
    }
  }
  for (const phase of ["install", "disable", "re-enable"]) {
    await check(`${label} skill ${phase}`, async () => {
      const enabled = phase !== "disable";
      if (phase === "install") {
        await apply("skill.install", skillName, (ctx) =>
          adapter.skills.planInstall(ctx, { name: skillName, targetDir }),
        );
      } else {
        await apply("skill.toggle", skillName, (ctx) =>
          adapter.skills.planSetEnabled(ctx, skillName, enabled),
        );
      }
      if (claude) {
        await verifyClaudeSkill(cli, stub, skillName, enabled);
      } else {
        await verifyCodexSkill(cli, skillName, enabled);
        if (!enabled) {
          await cli.run([
            "app-server",
            "--strict-config",
            "--print-startup-config",
          ]);
        }
      }
    });
  }
  await check(`${label} MCP list and get (stdio and HTTP)`, async () => {
    for (const server of servers) {
      await apply("mcp.upsert", server.name, (ctx) =>
        adapter.mcp.planUpsert(ctx, server, { enabled: true }),
      );
    }
    if (claude) await verifyClaudeMcp(cli, servers, envName, envValue);
    else await verifyCodexMcp(cli, servers, envName, true);
  });
  if (!claude) {
    await check(`${label} MCP disable (stdio and HTTP)`, async () => {
      for (const { name } of servers) {
        await apply("mcp.toggle", name, (ctx) =>
          adapter.mcp.planSetEnabled(ctx, name, false),
        );
      }
      await verifyCodexMcp(cli, servers, envName, false);
    });
    await check(`${label} accepts --strict-config`, () =>
      cli.run(["app-server", "--strict-config", "--print-startup-config"]),
    );
  }
}

try {
  await main();
} catch (error) {
  await check("smoke setup or cleanup", () => {
    throw error;
  });
}
console.log(
  `Result | ${passed} passed, ${failures} failed, ${skipped} harnesses skipped`,
);
if (failures) process.exitCode = 1;
