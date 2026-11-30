import { describe, expect, it } from "vitest";
import { type ApiRouteName, apiRoutes } from "../api/routes.js";
import {
  applyResultFixture,
  backupDetailFixture,
  backupsFixture,
  changePlanFixture,
  fixtures,
  harnessesFixture,
  healthFixture,
  inspectSkillSourceFixture,
  mcpServersFixture,
  skillDetailFixture,
  skillDetailsFixture,
  skillsFixture,
  skillUpdatesFixture,
} from "./index.js";

describe("API response fixtures", () => {
  it("provides a valid fixture for every route response schema in apiRoutes", () => {
    const fixtureByRoute: Record<ApiRouteName, unknown> = {
      getHealth: healthFixture,
      listHarnesses: harnessesFixture,
      refreshHarnesses: harnessesFixture,
      listSkills: skillsFixture,
      getSkill: skillDetailFixture,
      inspectSkillSource: inspectSkillSourceFixture,
      planSkillInstall: changePlanFixture,
      planSkillToggle: changePlanFixture,
      planSkillAssign: changePlanFixture,
      planSkillUninstall: changePlanFixture,
      listSkillUpdates: skillUpdatesFixture,
      planSkillUpdate: changePlanFixture,
      listMcpServers: mcpServersFixture,
      planMcpUpsert: changePlanFixture,
      planMcpToggle: changePlanFixture,
      planMcpRemove: changePlanFixture,
      planMcpImport: changePlanFixture,
      getPlan: changePlanFixture,
      applyPlan: applyResultFixture,
      listBackups: backupsFixture,
      getBackup: backupDetailFixture,
      planBackupRestore: changePlanFixture,
    };

    for (const [routeName, route] of Object.entries(apiRoutes) as Array<
      [ApiRouteName, (typeof apiRoutes)[ApiRouteName]]
    >) {
      const result = route.response.safeParse(fixtureByRoute[routeName]);
      expect(
        result.success,
        `Fixture for route "${routeName}" failed validation: ${result.success ? "" : result.error.message}`,
      ).toBe(true);
    }

    for (const [name, detail] of Object.entries(skillDetailsFixture)) {
      const result = apiRoutes.getSkill.response.safeParse(detail);
      expect(
        result.success,
        `Skill detail fixture "${name}" failed validation`,
      ).toBe(true);
    }
  });

  it("includes both Claude Code and Codex harnesses", () => {
    expect(harnessesFixture).toHaveLength(2);
    expect(harnessesFixture.map((h) => h.id)).toEqual(["claude-code", "codex"]);
  });

  it("covers varied skill catalog states, source kinds, readOnly, conflict, and updateAvailable", () => {
    expect(skillsFixture).toHaveLength(8);
    expect(skillsFixture.some((s) => s.managed)).toBe(true);
    expect(skillsFixture.some((s) => !s.managed)).toBe(true);

    const states = new Set(
      skillsFixture.flatMap((s) =>
        Object.values(s.harnesses).map((entry) => entry.state),
      ),
    );
    expect(states).toEqual(new Set(["enabled", "disabled", "absent"]));

    const sourceKinds = new Set(skillsFixture.map((s) => s.source.kind));
    expect(sourceKinds).toEqual(
      new Set(["local", "github", "skills-cli", "unknown"]),
    );

    expect(
      skillsFixture.some((s) =>
        Object.values(s.harnesses).some((entry) => entry.readOnly === true),
      ),
    ).toBe(true);
    expect(skillsFixture.some((s) => s.conflicts.length > 0)).toBe(true);
    expect(skillsFixture.some((s) => s.updateAvailable === true)).toBe(true);
  });

  it("covers stdio/http MCP servers, redacted literal secret, fromEnv, unmanaged, and conflict", () => {
    expect(mcpServersFixture).toHaveLength(4);
    expect(
      mcpServersFixture.some((m) => m.server.transport.type === "stdio"),
    ).toBe(true);
    expect(
      mcpServersFixture.some((m) => m.server.transport.type === "http"),
    ).toBe(true);
    expect(mcpServersFixture.some((m) => !m.managed)).toBe(true);
    expect(mcpServersFixture.some((m) => m.conflicts.length > 0)).toBe(true);

    const allSecretValues = mcpServersFixture.flatMap((m) =>
      m.server.transport.type === "stdio"
        ? Object.values(m.server.transport.env)
        : Object.values(m.server.transport.headers),
    );
    expect(allSecretValues).toContain("••••7f3a");
    expect(
      allSecretValues.some(
        (value) => typeof value === "object" && "fromEnv" in value,
      ),
    ).toBe(true);
  });

  it("provides a ChangePlan with 2-3 FileChanges including unified diffs and 2 backups", () => {
    expect(changePlanFixture.changes.length).toBeGreaterThanOrEqual(2);
    expect(changePlanFixture.changes.length).toBeLessThanOrEqual(3);
    expect(
      changePlanFixture.changes.some(
        (change) =>
          typeof change.diff === "string" &&
          change.diff.includes("--- ") &&
          change.diff.includes("+++ ") &&
          change.diff.includes("@@ "),
      ),
    ).toBe(true);

    expect(backupsFixture).toHaveLength(2);
    expect(new Set(backupsFixture.map((b) => b.id)).size).toBe(2);
  });

  it("contains no real secret patterns anywhere in fixtures", () => {
    const serialized = JSON.stringify(fixtures);
    const forbiddenSecretPatterns = [
      /\bsk-[A-Za-z0-9]{16,}\b/,
      /\bghp_[A-Za-z0-9]{20,}\b/,
      /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
      /\bglpat-[A-Za-z0-9_-]{20,}\b/,
      /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
      /\bAKIA[0-9A-Z]{16}\b/,
    ];

    for (const pattern of forbiddenSecretPatterns) {
      expect(serialized).not.toMatch(pattern);
    }
  });
});
