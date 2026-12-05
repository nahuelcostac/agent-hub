import { describe, expect, expectTypeOf, it } from "vitest";
import * as contracts from "../index.js";
import type { McpServer } from "../model/mcp.js";
import type { CatalogSkill } from "../model/skill.js";
import {
  API_BASE_PATH,
  API_TOKEN_HEADER,
  apiRoutes,
  healthResponseSchema,
  inspectSkillSourceRequestSchema,
  inspectSkillSourceResponseSchema,
  type McpServerInput,
  mcpServerInputSchema,
  planMcpImportRequestSchema,
  planMcpRemoveRequestSchema,
  planMcpToggleRequestSchema,
  planMcpUpsertRequestSchema,
  planSkillAssignRequestSchema,
  planSkillInstallRequestSchema,
  planSkillToggleRequestSchema,
  planSkillUninstallRequestSchema,
  planSkillUpdateRequestSchema,
  type SkillDetailResponse,
  secretValueInputSchema,
  skillDetailResponseSchema,
  skillUpdatesResponseSchema,
} from "./routes.js";

describe("apiRoutes table (INTERFACES.md §2)", () => {
  it("defines every route from INTERFACES.md §2 under /api", () => {
    const expectedRoutes: Array<{ method: string; path: string }> = [
      { method: "GET", path: "/api/health" },
      { method: "GET", path: "/api/harnesses" },
      { method: "POST", path: "/api/harnesses/refresh" },
      { method: "GET", path: "/api/skills" },
      { method: "GET", path: "/api/skills/:name" },
      { method: "POST", path: "/api/skills/sources/inspect" },
      { method: "POST", path: "/api/skills/plan/install" },
      { method: "POST", path: "/api/skills/plan/toggle" },
      { method: "POST", path: "/api/skills/plan/assign" },
      { method: "POST", path: "/api/skills/plan/uninstall" },
      { method: "GET", path: "/api/skills/updates" },
      { method: "POST", path: "/api/skills/plan/update" },
      { method: "GET", path: "/api/mcp" },
      { method: "POST", path: "/api/mcp/plan/upsert" },
      { method: "POST", path: "/api/mcp/plan/toggle" },
      { method: "POST", path: "/api/mcp/plan/remove" },
      { method: "POST", path: "/api/mcp/plan/import" },
      { method: "GET", path: "/api/plans/:id" },
      { method: "POST", path: "/api/plans/:id/apply" },
      { method: "GET", path: "/api/backups" },
      { method: "GET", path: "/api/backups/:id" },
      { method: "POST", path: "/api/backups/:id/plan-restore" },
    ];

    const actualRoutes = Object.values(apiRoutes).map((route) => ({
      method: route.method,
      path: route.path,
    }));

    expect(actualRoutes).toEqual(expectedRoutes);
    expect(API_BASE_PATH).toBe("/api");
    expect(API_TOKEN_HEADER).toBe("X-Agent-Hub-Token");

    for (const route of Object.values(apiRoutes)) {
      expect(route.path.startsWith(`${API_BASE_PATH}/`)).toBe(true);
      expect(route.response).toBeDefined();
    }
  });

  it("re-exports API routes, client factory, and fixtures from package entry point", () => {
    expect(contracts).toHaveProperty("API_BASE_PATH");
    expect(contracts).toHaveProperty("API_TOKEN_HEADER");
    expect(contracts).toHaveProperty("apiRoutes");
    expect(contracts).toHaveProperty("createApiClient");
    expect(contracts).toHaveProperty("mcpServerInputSchema");
    expect(contracts).toHaveProperty("fixtures");
  });
});

describe("McpServerInput & SecretValueInput schemas", () => {
  it("accepts literal strings, fromEnv references, and { keep: true }", () => {
    expect(secretValueInputSchema.safeParse("value").success).toBe(true);
    expect(
      secretValueInputSchema.safeParse({ fromEnv: "EXAMPLE_TOKEN" }).success,
    ).toBe(true);
    expect(secretValueInputSchema.safeParse({ keep: true }).success).toBe(true);

    expect(secretValueInputSchema.safeParse({ keep: false }).success).toBe(
      false,
    );
    expect(secretValueInputSchema.safeParse({ fromEnv: "" }).success).toBe(
      false,
    );
  });

  it("validates stdio and http McpServerInput with { keep: true } and allows McpServer assignment", () => {
    expectTypeOf<McpServer>().toExtend<McpServerInput>();

    const stdioInput: McpServerInput = {
      name: "github",
      description: "GitHub MCP server",
      transport: {
        type: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-github"],
        env: {
          GITHUB_PERSONAL_ACCESS_TOKEN: { keep: true },
          LOG_LEVEL: "info",
          EXTRA: { fromEnv: "EXTRA_VAR" },
        },
      },
    };
    expect(mcpServerInputSchema.safeParse(stdioInput).success).toBe(true);

    const httpInput: McpServerInput = {
      name: "linear",
      transport: {
        type: "http",
        url: "https://mcp.linear.example.com/mcp",
        headers: {
          Authorization: { keep: true },
          "X-Linear-Api-Key": { fromEnv: "LINEAR_API_KEY" },
          "X-Workspace": "agent-hub",
        },
        bearerTokenEnvVar: "LINEAR_OAUTH_TOKEN",
      },
    };
    expect(mcpServerInputSchema.safeParse(httpInput).success).toBe(true);

    expect(
      mcpServerInputSchema.safeParse({
        ...httpInput,
        transport: {
          ...httpInput.transport,
          headers: { Authorization: { keep: false } },
        },
      }).success,
    ).toBe(false);
  });
});

describe("API request and response schemas", () => {
  it("validates health response", () => {
    const health = { ok: true, version: "0.1.0" };
    for (const sandbox of [true, false]) {
      expect(healthResponseSchema.parse({ ...health, sandbox })).toEqual({
        ...health,
        sandbox,
      });
    }
    expect(healthResponseSchema.safeParse(health).success).toBe(false);
    expect(
      healthResponseSchema.safeParse({ ...health, sandbox: "false" }).success,
    ).toBe(false);
    expect(
      healthResponseSchema.safeParse({ ...health, ok: false, sandbox: true })
        .success,
    ).toBe(false);
    expect(
      healthResponseSchema.safeParse({ ...health, version: "", sandbox: true })
        .success,
    ).toBe(false);
  });

  it("types SkillDetailResponse as CatalogSkill with files and skillMd", () => {
    expectTypeOf<SkillDetailResponse>().toExtend<
      CatalogSkill & { files: string[]; skillMd: string }
    >();
    expectTypeOf<
      CatalogSkill & { files: string[]; skillMd: string }
    >().toExtend<SkillDetailResponse>();
    expect(
      skillDetailResponseSchema.safeParse({
        name: "commit-helper",
        description: "Draft commit messages",
        managed: true,
        source: { kind: "unknown" },
        harnesses: { codex: { state: "enabled" } },
        conflicts: [],
        files: ["SKILL.md"],
        skillMd: "# Commit Helper",
      }).success,
    ).toBe(true);
  });

  it("validates skill source inspection and skill plan request schemas", () => {
    expect(
      inspectSkillSourceRequestSchema.safeParse({
        source: { kind: "local", path: "/Users/demo/skills" },
      }).success,
    ).toBe(true);
    expect(
      inspectSkillSourceRequestSchema.safeParse({
        source: { kind: "github", input: "example-org/agent-skills" },
      }).success,
    ).toBe(true);
    expect(
      inspectSkillSourceRequestSchema.safeParse({
        source: { kind: "github", input: "" },
      }).success,
    ).toBe(false);

    expect(
      inspectSkillSourceResponseSchema.safeParse({
        sourceId: "src_1",
        resolved: { kind: "local", path: "/Users/demo/skills", mode: "copy" },
        skills: [],
      }).success,
    ).toBe(true);

    expect(
      planSkillInstallRequestSchema.safeParse({
        sourceId: "src_1",
        skills: ["commit-helper"],
        harnesses: ["claude-code", "codex"],
        mode: "link",
      }).success,
    ).toBe(true);
    expect(
      planSkillInstallRequestSchema.safeParse({
        sourceId: "src_1",
        skills: ["commit-helper"],
        harnesses: ["codex"],
      }).success,
    ).toBe(true);
    expect(
      planSkillInstallRequestSchema.safeParse({
        sourceId: "src_1",
        skills: ["commit-helper"],
        harnesses: ["codex"],
        mode: "symlink",
      }).success,
    ).toBe(false);

    expect(
      planSkillToggleRequestSchema.safeParse({
        name: "commit-helper",
        harnessId: "claude-code",
        enabled: false,
      }).success,
    ).toBe(true);
    expect(
      planSkillAssignRequestSchema.safeParse({
        name: "commit-helper",
        harnessId: "codex",
        installed: true,
      }).success,
    ).toBe(true);
    expect(
      planSkillUninstallRequestSchema.safeParse({ name: "commit-helper" })
        .success,
    ).toBe(true);
    expect(
      planSkillUpdateRequestSchema.safeParse({ names: ["commit-helper"] })
        .success,
    ).toBe(true);
    expect(
      skillUpdatesResponseSchema.safeParse([
        {
          name: "commit-helper",
          current: "aaa111",
          latest: "bbb222",
          updateAvailable: true,
          diagnostics: [],
        },
      ]).success,
    ).toBe(true);
  });

  it("validates MCP plan request schemas", () => {
    expect(
      planMcpUpsertRequestSchema.safeParse({
        server: {
          name: "github",
          transport: {
            type: "stdio",
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-github"],
            env: { GITHUB_PERSONAL_ACCESS_TOKEN: { keep: true } },
          },
        },
        targets: {
          "claude-code": { enabled: true },
          codex: { enabled: false },
        },
      }).success,
    ).toBe(true);

    expect(
      planMcpToggleRequestSchema.safeParse({
        name: "github",
        harnessId: "codex",
        enabled: true,
      }).success,
    ).toBe(true);

    expect(
      planMcpRemoveRequestSchema.safeParse({ name: "github" }).success,
    ).toBe(true);
    expect(
      planMcpRemoveRequestSchema.safeParse({
        name: "github",
        harnesses: ["codex"],
      }).success,
    ).toBe(true);

    expect(
      planMcpImportRequestSchema.safeParse({ names: ["postgres-analytics"] })
        .success,
    ).toBe(true);
  });
});
