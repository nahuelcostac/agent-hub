import type { Diagnostic } from "@agent-hub/contracts";
import type { HarnessAdapter } from "@agent-hub/core";
import { codexMcp } from "./mcp.js";
import { resolvePaths } from "./paths.js";

const id = "codex";
const displayName = "Codex";
const docsUrl = "https://developers.openai.com/codex";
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

export function createCodexAdapter(): HarnessAdapter {
  return {
    id,
    displayName,
    docsUrl,
    verifiedAgainst: "codex-cli 0.166.0",
    capabilities,
    resolvePaths,
    async detect(env) {
      const { configRoot, files } = resolvePaths(env);
      const binaryPath = await env.which(id);
      let version: string | undefined;
      if (binaryPath) {
        const { code, stdout } = await env.exec(binaryPath, ["--version"]);
        if (code === 0)
          version = /^codex(?:-cli)?\s+(\S+)/.exec(stdout.trim())?.[1];
      }
      return {
        id,
        displayName,
        docsUrl,
        capabilities,
        configRoot,
        files,
        installed: binaryPath !== null,
        ...(binaryPath && { binaryPath }),
        ...(version && { version }),
        diagnostics: [],
      };
    },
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
