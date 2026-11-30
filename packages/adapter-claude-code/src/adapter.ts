import { access } from "node:fs/promises";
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
export const CLAUDE_CODE_DOCS_URL = "https://code.claude.com/docs/en/mcp";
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

// TODO(#14): Expand detection diagnostics if needed when implementing full detect().
async function detectClaudeCode(env: Environment): Promise<HarnessInfo> {
  const paths = resolvePaths(env);
  const binaryPath = await env.which("claude");
  let version: string | undefined;

  if (binaryPath !== null) {
    const result = await env.exec("claude", ["--version"], {
      timeoutMs: 3_000,
    });
    if (result.code === 0) {
      const trimmed = result.stdout.trim();
      if (trimmed.length > 0) {
        version = trimmed.split(/\r?\n/, 1)[0]?.trim();
      }
    }
  }

  const configExists =
    (await pathExists(paths.configRoot)) ||
    (paths.files.mcp ? await pathExists(paths.files.mcp) : false);

  return {
    id: CLAUDE_CODE_ID,
    displayName: CLAUDE_CODE_DISPLAY_NAME,
    installed: binaryPath !== null || configExists,
    ...(version !== undefined ? { version } : {}),
    ...(binaryPath !== null ? { binaryPath } : {}),
    configRoot: paths.configRoot,
    files: paths.files,
    capabilities: CLAUDE_CODE_CAPABILITIES,
    docsUrl: CLAUDE_CODE_DOCS_URL,
    diagnostics: [],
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
