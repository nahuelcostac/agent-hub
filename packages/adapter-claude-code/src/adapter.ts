import { access, stat } from "node:fs/promises";
import type {
  Diagnostic,
  HarnessCapabilities,
  HarnessInfo,
} from "@agent-hub/contracts";
import type { Environment, HarnessAdapter } from "@agent-hub/core";
import { claudeCodeMcpAdapter } from "./mcp.js";
import { CLAUDE_CODE_ID } from "./mcp-mapping.js";
import { resolvePaths } from "./paths.js";

export const CLAUDE_CODE_DISPLAY_NAME = "Claude Code";
export const CLAUDE_CODE_DOCS_URL = "https://code.claude.com/docs/en/overview";
export const CLAUDE_CODE_VERIFIED_AGAINST = "Claude Code 2.1.332";

export const CLAUDE_CODE_CAPABILITIES: HarnessCapabilities = {
  // TODO(#14): Enable skills capabilities once skill management is implemented.
  skills: { install: false, toggle: false },
  mcp: { transports: ["stdio", "http"], disableInPlace: false },
};

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function skillNotImplementedDiagnostic(action: string): Diagnostic[] {
  return [
    {
      code: "NOT_IMPLEMENTED",
      severity: "warning",
      message: `Claude Code skill ${action} is not implemented yet.`,
      harnessId: CLAUDE_CODE_ID,
    },
  ];
}

async function getClaudeVersion(
  env: Environment,
  binaryPath: string,
  diagnostics: Diagnostic[],
): Promise<string | undefined> {
  let timedOut = false;
  try {
    const result = await env.exec(binaryPath, ["--version"], {
      timeoutMs: 3_000,
    });
    const version = result.stdout.trim().split(/\r?\n/, 1)[0]?.trim();
    if (result.code === 0 && version) return version;
    timedOut = result.code === 124;
  } catch {
    // The executable may have become unavailable after the PATH lookup.
  }
  diagnostics.push({
    code: "HARNESS_VERSION_UNAVAILABLE",
    severity: "warning",
    message: timedOut
      ? "Claude Code did not report its version within 3 seconds."
      : "Could not read the Claude Code version.",
    harnessId: CLAUDE_CODE_ID,
    path: binaryPath,
  });
}

async function detectClaudeCode(env: Environment): Promise<HarnessInfo> {
  const paths = resolvePaths(env);
  const diagnostics: Diagnostic[] = [];
  const binaryPath = await env.which("claude");
  const version =
    binaryPath === null
      ? undefined
      : await getClaudeVersion(env, binaryPath, diagnostics);

  let configExists = false;
  try {
    configExists = (await stat(paths.configRoot)).isDirectory();
    if (!configExists) {
      diagnostics.push({
        code: "HARNESS_CONFIG_UNAVAILABLE",
        severity: "warning",
        message: "The Claude Code configuration path is not a directory.",
        harnessId: CLAUDE_CODE_ID,
        path: paths.configRoot,
      });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      diagnostics.push({
        code: "HARNESS_CONFIG_UNAVAILABLE",
        severity: "warning",
        message: "Could not access the Claude Code configuration directory.",
        harnessId: CLAUDE_CODE_ID,
        path: paths.configRoot,
      });
    }
  }
  const installed =
    binaryPath !== null ||
    configExists ||
    (paths.files.mcp ? await pathExists(paths.files.mcp) : false);
  if (binaryPath === null && installed) {
    diagnostics.push({
      code: "HARNESS_BINARY_NOT_FOUND",
      severity: "warning",
      message:
        "Claude Code configuration exists, but claude is missing from PATH.",
      harnessId: CLAUDE_CODE_ID,
    });
  }

  return {
    id: CLAUDE_CODE_ID,
    displayName: CLAUDE_CODE_DISPLAY_NAME,
    installed,
    ...(version !== undefined ? { version } : {}),
    ...(binaryPath !== null ? { binaryPath } : {}),
    configRoot: paths.configRoot,
    files: paths.files,
    capabilities: CLAUDE_CODE_CAPABILITIES,
    docsUrl: CLAUDE_CODE_DOCS_URL,
    diagnostics,
  };
}

export function createClaudeCodeAdapter(): HarnessAdapter {
  return {
    id: CLAUDE_CODE_ID,
    displayName: CLAUDE_CODE_DISPLAY_NAME,
    docsUrl: CLAUDE_CODE_DOCS_URL,
    verifiedAgainst: CLAUDE_CODE_VERIFIED_AGAINST,
    capabilities: CLAUDE_CODE_CAPABILITIES,
    resolvePaths,
    detect: detectClaudeCode,
    // TODO(#14): Implement Claude Code skill listing and planning.
    skills: {
      async list() {
        return [];
      },
      async planInstall() {
        return skillNotImplementedDiagnostic("installation");
      },
      async planUninstall() {
        return skillNotImplementedDiagnostic("uninstallation");
      },
      async planSetEnabled() {
        return skillNotImplementedDiagnostic("toggling");
      },
    },
    mcp: claudeCodeMcpAdapter,
  };
}
