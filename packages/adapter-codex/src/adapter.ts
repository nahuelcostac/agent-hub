import { stat } from "node:fs/promises";
import type { Diagnostic } from "@agent-hub/contracts";
import type { Environment, HarnessAdapter } from "@agent-hub/core";
import { codexMcp } from "./mcp.js";
import { resolvePaths } from "./paths.js";

const id = "codex";
const displayName = "Codex";
const docsUrl = "https://developers.openai.com/codex";
const versionTimeoutMs = 3_000;
const capabilities: HarnessAdapter["capabilities"] = {
  skills: { install: false, toggle: false },
  mcp: { transports: ["stdio", "http"], disableInPlace: true },
};

// TODO(#16): Implement Codex skill listing and plans.
async function skillsNotImplemented(): Promise<Diagnostic[]> {
  return [
    {
      code: "NOT_IMPLEMENTED",
      severity: "warning",
      harnessId: id,
      message: "Codex skill management is not available yet.",
    },
  ];
}

async function detect(env: Environment) {
  const { configRoot, files, skillsDir } = resolvePaths(env);
  const diagnostics: Diagnostic[] = [
    {
      code: "SHARED_SKILLS_DIRECTORY",
      severity: "warning",
      harnessId: id,
      path: skillsDir,
      message: "~/.agents/skills is shared with other agents that use it.",
    },
  ];
  const binaryPath = await env.which(id);
  let version: string | undefined;
  if (binaryPath !== null) {
    let timedOut = false;
    try {
      const { code, stdout } = await env.exec(binaryPath, ["--version"], {
        timeoutMs: versionTimeoutMs,
      });
      if (code === 0)
        version = /^codex(?:-cli)?\s+(\S+)/.exec(stdout.trim())?.[1];
      timedOut = code === 124;
    } catch {
      // The executable may have become unavailable after the PATH lookup.
    }
    if (!version) {
      diagnostics.push({
        code: "HARNESS_VERSION_UNAVAILABLE",
        severity: "warning",
        harnessId: id,
        path: binaryPath,
        message: timedOut
          ? "Codex did not report its version within 3 seconds."
          : "Could not read the Codex version.",
      });
    }
  }

  let configExists = false;
  let configWarning: string | undefined;
  try {
    configExists = (await stat(configRoot)).isDirectory();
    if (!configExists)
      configWarning = "The Codex configuration path is not a directory.";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      configWarning = "Could not access the Codex configuration directory.";
  }
  if (configWarning) {
    diagnostics.push({
      code: "HARNESS_CONFIG_UNAVAILABLE",
      severity: "warning",
      harnessId: id,
      path: configRoot,
      message: configWarning,
    });
  }
  if (configExists && binaryPath === null) {
    diagnostics.push({
      code: "HARNESS_BINARY_NOT_FOUND",
      severity: "warning",
      harnessId: id,
      message: "Codex configuration exists, but codex is missing from PATH.",
    });
  }

  return {
    id,
    displayName,
    docsUrl,
    capabilities,
    configRoot,
    files,
    installed: binaryPath !== null || configExists,
    ...(binaryPath && { binaryPath }),
    ...(version && { version }),
    diagnostics,
  };
}

export function createCodexAdapter(): HarnessAdapter {
  return {
    id,
    displayName,
    docsUrl,
    verifiedAgainst: "codex-cli 0.166.0",
    capabilities,
    resolvePaths,
    detect,
    skills: {
      async list() {
        return [];
      },
      planInstall: skillsNotImplemented,
      planUninstall: skillsNotImplemented,
      planSetEnabled: skillsNotImplemented,
    },
    mcp: codexMcp,
  };
}
