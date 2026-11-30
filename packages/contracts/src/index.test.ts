import { describe, expect, it } from "vitest";
import * as contracts from "./index.js";

describe("@agent-hub/contracts entry point", () => {
  it("exports all domain schemas, name regexes, and AgentHubError", () => {
    const expectedExports = [
      "AgentHubError",
      "KNOWN_HARNESS_IDS",
      "SEVERITIES",
      "ERROR_CODES",
      "SKILL_NAME_RE",
      "MCP_NAME_RE",
      "FILE_CHANGE_KINDS",
      "BACKUP_FILE_KINDS",
      "harnessIdSchema",
      "severitySchema",
      "diagnosticSchema",
      "errorCodeSchema",
      "apiErrorSchema",
      "harnessCapabilitiesSchema",
      "harnessInfoSchema",
      "skillNameSchema",
      "skillManifestSchema",
      "skillSourceSchema",
      "managedSkillSchema",
      "harnessSkillStateSchema",
      "skillPresenceSchema",
      "catalogSkillSchema",
      "discoveredSkillSchema",
      "mcpNameSchema",
      "secretValueSchema",
      "mcpTransportSchema",
      "mcpServerSchema",
      "managedMcpServerSchema",
      "mcpPresenceSchema",
      "catalogMcpServerSchema",
      "fileChangeKindSchema",
      "fileChangeSchema",
      "plannedOperationSchema",
      "changePlanSchema",
      "applyResultSchema",
      "backupSummarySchema",
    ] as const;

    for (const key of expectedExports) {
      expect(contracts).toHaveProperty(key);
    }
  });
});
