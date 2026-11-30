import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fixtures } from "./fixtures.js";
import { populateSandbox } from "./sandbox.js";
import type { FixtureName } from "./types.js";

const FIXTURE_NAMES = Object.keys(fixtures) as FixtureName[];
const DEFAULT_DIR = ".sandbox";
const DEFAULT_FIXTURE: FixtureName = "populatedHome";

export interface CliIo {
  stdout(line: string): void;
  stderr(line: string): void;
}

const defaultIo: CliIo = {
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
};

function isFixtureName(value: string): value is FixtureName {
  return Object.hasOwn(fixtures, value);
}

function formatUsage(): string {
  return [
    "Usage: pnpm sandbox:create [dir] [fixture]",
    "",
    `  dir      Target directory for the sandbox HOME (default: ${DEFAULT_DIR})`,
    `  fixture  Fixture name (default: ${DEFAULT_FIXTURE})`,
    `           Available: ${FIXTURE_NAMES.join(", ")}`,
  ].join("\n");
}

export async function runSandboxCli(
  argv: string[],
  io: CliIo = defaultIo,
): Promise<number> {
  if (argv.includes("--help") || argv.includes("-h")) {
    io.stdout(formatUsage());
    return 0;
  }

  const [dirArg = DEFAULT_DIR, fixtureArg = DEFAULT_FIXTURE] = argv;

  if (!isFixtureName(fixtureArg)) {
    io.stderr(
      `Unknown fixture "${fixtureArg}". Available fixtures: ${FIXTURE_NAMES.join(", ")}`,
    );
    return 1;
  }

  const targetDir = resolve(dirArg);
  const fixture = fixtures[fixtureArg];
  const sandbox = await populateSandbox(targetDir, fixture);
  const tree = await sandbox.tree();

  io.stdout(`Created sandbox (${fixture.name}) at: ${sandbox.home}`);
  io.stdout("Environment:");
  for (const [key, value] of Object.entries(sandbox.envVars)) {
    io.stdout(`  ${key}=${value}`);
  }
  io.stdout(`Tree (${tree.length} entries):`);
  for (const entry of tree) {
    io.stdout(`  ${entry}`);
  }

  return 0;
}

function isDirectExecution(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) {
    return false;
  }
  try {
    return (
      realpathSync(resolve(entryArg)) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return resolve(entryArg) === fileURLToPath(import.meta.url);
  }
}

if (isDirectExecution()) {
  const exitCode = await runSandboxCli(process.argv.slice(2));
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}
