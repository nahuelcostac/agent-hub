import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { AgentHubError } from "../errors.js";
import { fixtures } from "../fixtures/index.js";
import type { ApiError } from "../model/common.js";
import {
  type ApiClient,
  createApiClient,
  type FetchLike,
  type FetchResponseLike,
  interpolateRoutePath,
} from "./client.js";
import { API_TOKEN_HEADER, type ApiRouteName, apiRoutes } from "./routes.js";

function jsonResponse(
  body: unknown,
  init: { status?: number; statusText?: string } = {},
): FetchResponseLike {
  const status = init.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: init.statusText ?? (status === 200 ? "OK" : "Error"),
    text: async () => JSON.stringify(body),
  };
}

function textResponse(
  text: string,
  init: { status?: number; statusText?: string } = {},
): FetchResponseLike {
  const status = init.status ?? 200;
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: init.statusText ?? (status === 200 ? "OK" : "Error"),
    text: async () => text,
  };
}

describe("createApiClient", () => {
  it("exposes exactly one method per route in apiRoutes", () => {
    expectTypeOf<keyof ApiClient>().toEqualTypeOf<ApiRouteName>();

    const client = createApiClient({
      baseUrl: "http://127.0.0.1:4310",
      token: "test-token",
      fetch: vi.fn<FetchLike>(),
    });

    expect(Object.keys(client).sort()).toEqual(Object.keys(apiRoutes).sort());
  });

  it("sends X-Agent-Hub-Token header and normalizes trailing slashes on baseUrl", async () => {
    const mockFetch = vi.fn<FetchLike>(async () =>
      jsonResponse(fixtures.health),
    );
    const client = createApiClient({
      baseUrl: "http://127.0.0.1:4310///",
      token: "local-session-token",
      fetch: mockFetch,
    });

    const result = await client.getHealth();

    expect(result).toEqual(fixtures.health);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:4310/api/health");
    expect(init?.method).toBe("GET");
    expect(init?.headers).toEqual({
      Accept: "application/json",
      [API_TOKEN_HEADER]: "local-session-token",
    });
    expect(init?.body).toBeUndefined();
  });

  it("supports empty baseUrl for same-origin browser requests and forwards AbortSignal", async () => {
    const mockFetch = vi.fn<FetchLike>(async () =>
      jsonResponse(fixtures.harnesses),
    );
    const client = createApiClient({
      baseUrl: "",
      token: "same-origin-token",
      fetch: mockFetch,
    });
    const controller = new AbortController();

    const result = await client.listHarnesses({ signal: controller.signal });

    expect(result).toEqual(fixtures.harnesses);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("/api/harnesses");
    expect(init?.signal).toBe(controller.signal);
  });

  it("interpolates and URL-encodes path parameters", async () => {
    const mockFetch = vi.fn<FetchLike>(async () =>
      jsonResponse(fixtures.skillDetail),
    );
    const client = createApiClient({
      baseUrl: "http://127.0.0.1:4310",
      token: "tok",
      fetch: mockFetch,
    });

    await client.getSkill("org/weird name");

    expect(mockFetch.mock.calls[0][0]).toBe(
      "http://127.0.0.1:4310/api/skills/org%2Fweird%20name",
    );
  });

  it("throws VALIDATION AgentHubError when a required path parameter is empty", async () => {
    const mockFetch = vi.fn<FetchLike>();
    const client = createApiClient({
      baseUrl: "http://127.0.0.1:4310",
      token: "tok",
      fetch: mockFetch,
    });

    await expect(client.getPlan("")).rejects.toMatchObject({
      name: "AgentHubError",
      code: "VALIDATION",
    });
    expect(mockFetch).not.toHaveBeenCalled();
    expect(() => interpolateRoutePath("/api/plans/:id", {})).toThrowError(
      AgentHubError,
    );
  });

  it("invokes every route method with expected HTTP method, path, JSON body, and parsed response", async () => {
    const baseUrl = "http://127.0.0.1:4310";
    const token = "secret-session-token";
    const cases: Array<{
      name: ApiRouteName;
      invoke: (client: ApiClient) => Promise<unknown>;
      expectedMethod: "GET" | "POST";
      expectedPath: string;
      expectedBody?: unknown;
      responseBody: unknown;
    }> = [
      {
        name: "getHealth",
        invoke: (c) => c.getHealth(),
        expectedMethod: "GET",
        expectedPath: "/api/health",
        responseBody: fixtures.health,
      },
      {
        name: "listHarnesses",
        invoke: (c) => c.listHarnesses(),
        expectedMethod: "GET",
        expectedPath: "/api/harnesses",
        responseBody: fixtures.harnesses,
      },
      {
        name: "refreshHarnesses",
        invoke: (c) => c.refreshHarnesses(),
        expectedMethod: "POST",
        expectedPath: "/api/harnesses/refresh",
        responseBody: fixtures.harnesses,
      },
      {
        name: "listSkills",
        invoke: (c) => c.listSkills(),
        expectedMethod: "GET",
        expectedPath: "/api/skills",
        responseBody: fixtures.skills,
      },
      {
        name: "getSkill",
        invoke: (c) => c.getSkill("commit-helper"),
        expectedMethod: "GET",
        expectedPath: "/api/skills/commit-helper",
        responseBody: fixtures.skillDetail,
      },
      {
        name: "inspectSkillSource",
        invoke: (c) =>
          c.inspectSkillSource({
            source: { kind: "github", input: "example-org/agent-skills" },
          }),
        expectedMethod: "POST",
        expectedPath: "/api/skills/sources/inspect",
        expectedBody: {
          source: { kind: "github", input: "example-org/agent-skills" },
        },
        responseBody: fixtures.inspectSkillSource,
      },
      {
        name: "planSkillInstall",
        invoke: (c) =>
          c.planSkillInstall({
            sourceId: "src_20261130_github_01",
            skills: ["sql-optimizer"],
            harnesses: ["claude-code", "codex"],
            mode: "copy",
          }),
        expectedMethod: "POST",
        expectedPath: "/api/skills/plan/install",
        expectedBody: {
          sourceId: "src_20261130_github_01",
          skills: ["sql-optimizer"],
          harnesses: ["claude-code", "codex"],
          mode: "copy",
        },
        responseBody: fixtures.changePlan,
      },
      {
        name: "planSkillToggle",
        invoke: (c) =>
          c.planSkillToggle({
            name: "commit-helper",
            harnessId: "codex",
            enabled: false,
          }),
        expectedMethod: "POST",
        expectedPath: "/api/skills/plan/toggle",
        expectedBody: {
          name: "commit-helper",
          harnessId: "codex",
          enabled: false,
        },
        responseBody: fixtures.changePlan,
      },
      {
        name: "planSkillAssign",
        invoke: (c) =>
          c.planSkillAssign({
            name: "test-writer",
            harnessId: "codex",
            installed: true,
          }),
        expectedMethod: "POST",
        expectedPath: "/api/skills/plan/assign",
        expectedBody: {
          name: "test-writer",
          harnessId: "codex",
          installed: true,
        },
        responseBody: fixtures.changePlan,
      },
      {
        name: "planSkillUninstall",
        invoke: (c) => c.planSkillUninstall({ name: "api-docs" }),
        expectedMethod: "POST",
        expectedPath: "/api/skills/plan/uninstall",
        expectedBody: { name: "api-docs" },
        responseBody: fixtures.changePlan,
      },
      {
        name: "listSkillUpdates",
        invoke: (c) => c.listSkillUpdates(),
        expectedMethod: "GET",
        expectedPath: "/api/skills/updates",
        responseBody: fixtures.skillUpdates,
      },
      {
        name: "planSkillUpdate",
        invoke: (c) => c.planSkillUpdate({ names: ["commit-helper"] }),
        expectedMethod: "POST",
        expectedPath: "/api/skills/plan/update",
        expectedBody: { names: ["commit-helper"] },
        responseBody: fixtures.changePlan,
      },
      {
        name: "listMcpServers",
        invoke: (c) => c.listMcpServers(),
        expectedMethod: "GET",
        expectedPath: "/api/mcp",
        responseBody: fixtures.mcpServers,
      },
      {
        name: "planMcpUpsert",
        invoke: (c) =>
          c.planMcpUpsert({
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
              codex: { enabled: true },
            },
          }),
        expectedMethod: "POST",
        expectedPath: "/api/mcp/plan/upsert",
        expectedBody: {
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
            codex: { enabled: true },
          },
        },
        responseBody: fixtures.changePlan,
      },
      {
        name: "planMcpToggle",
        invoke: (c) =>
          c.planMcpToggle({
            name: "github",
            harnessId: "codex",
            enabled: true,
          }),
        expectedMethod: "POST",
        expectedPath: "/api/mcp/plan/toggle",
        expectedBody: { name: "github", harnessId: "codex", enabled: true },
        responseBody: fixtures.changePlan,
      },
      {
        name: "planMcpRemove",
        invoke: (c) =>
          c.planMcpRemove({ name: "linear", harnesses: ["claude-code"] }),
        expectedMethod: "POST",
        expectedPath: "/api/mcp/plan/remove",
        expectedBody: { name: "linear", harnesses: ["claude-code"] },
        responseBody: fixtures.changePlan,
      },
      {
        name: "planMcpImport",
        invoke: (c) => c.planMcpImport({ names: ["postgres-analytics"] }),
        expectedMethod: "POST",
        expectedPath: "/api/mcp/plan/import",
        expectedBody: { names: ["postgres-analytics"] },
        responseBody: fixtures.changePlan,
      },
      {
        name: "getPlan",
        invoke: (c) => c.getPlan("plan_20261130_001"),
        expectedMethod: "GET",
        expectedPath: "/api/plans/plan_20261130_001",
        responseBody: fixtures.changePlan,
      },
      {
        name: "applyPlan",
        invoke: (c) => c.applyPlan("plan_20261130_001"),
        expectedMethod: "POST",
        expectedPath: "/api/plans/plan_20261130_001/apply",
        responseBody: fixtures.applyResult,
      },
      {
        name: "listBackups",
        invoke: (c) => c.listBackups(),
        expectedMethod: "GET",
        expectedPath: "/api/backups",
        responseBody: fixtures.backups,
      },
      {
        name: "getBackup",
        invoke: (c) => c.getBackup("2026-11-30T16-20-00Z_ab12"),
        expectedMethod: "GET",
        expectedPath: "/api/backups/2026-11-30T16-20-00Z_ab12",
        responseBody: fixtures.backupDetail,
      },
      {
        name: "planBackupRestore",
        invoke: (c) => c.planBackupRestore("2026-11-30T16-20-00Z_ab12"),
        expectedMethod: "POST",
        expectedPath: "/api/backups/2026-11-30T16-20-00Z_ab12/plan-restore",
        responseBody: fixtures.changePlan,
      },
    ];

    expect(cases.map((c) => c.name).sort()).toEqual(
      Object.keys(apiRoutes).sort(),
    );

    for (const testCase of cases) {
      const mockFetch = vi.fn<FetchLike>(async () =>
        jsonResponse(testCase.responseBody),
      );
      const client = createApiClient({ baseUrl, token, fetch: mockFetch });

      const result = await testCase.invoke(client);

      expect(result).toEqual(testCase.responseBody);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [url, init] = mockFetch.mock.calls[0];
      expect(url).toBe(`${baseUrl}${testCase.expectedPath}`);
      expect(init?.method).toBe(testCase.expectedMethod);
      const headers = init?.headers as Record<string, string>;
      expect(headers[API_TOKEN_HEADER]).toBe(token);
      if (testCase.expectedBody !== undefined) {
        expect(headers["Content-Type"]).toBe("application/json");
        expect(init?.body).toBe(JSON.stringify(testCase.expectedBody));
      } else {
        expect(headers["Content-Type"]).toBeUndefined();
        expect(init?.body).toBeUndefined();
      }
    }
  });

  describe("error mapping", () => {
    it("maps ApiError response to AgentHubError preserving code, message, diagnostics, details, and HTTP status", async () => {
      const apiError: ApiError = {
        error: {
          code: "PLAN_STALE",
          message: "Target file changed on disk since planning",
          details: { path: "/Users/demo/.codex/config.toml" },
          diagnostics: [
            {
              code: "HASH_MISMATCH",
              severity: "error",
              message: "Checksum mismatch for config.toml",
              harnessId: "codex",
              path: "/Users/demo/.codex/config.toml",
            },
          ],
        },
      };
      const client = createApiClient({
        baseUrl: "http://127.0.0.1:4310",
        token: "tok",
        fetch: vi.fn<FetchLike>(async () =>
          jsonResponse(apiError, { status: 409, statusText: "Conflict" }),
        ),
      });

      let caught: unknown;
      try {
        await client.applyPlan("plan_20261130_001");
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(AgentHubError);
      const error = caught as AgentHubError;
      expect(error.code).toBe("PLAN_STALE");
      expect(error.message).toBe("Target file changed on disk since planning");
      expect(error.details).toEqual({
        path: "/Users/demo/.codex/config.toml",
        status: 409,
      });
      expect(error.diagnostics).toEqual(apiError.error.diagnostics);
    });

    it("preserves HTTP status in details when ApiError omits details or has non-object details", async () => {
      const withoutDetails: ApiError = {
        error: {
          code: "NOT_FOUND",
          message: "Backup not found",
        },
      };
      const clientA = createApiClient({
        baseUrl: "http://127.0.0.1:4310",
        token: "tok",
        fetch: vi.fn<FetchLike>(async () =>
          jsonResponse(withoutDetails, { status: 404 }),
        ),
      });

      await expect(clientA.getBackup("missing")).rejects.toMatchObject({
        code: "NOT_FOUND",
        message: "Backup not found",
        details: { status: 404 },
      });

      const arrayDetails: ApiError = {
        error: {
          code: "VALIDATION",
          message: "Invalid fields",
          details: ["name", "harnessId"],
        },
      };
      const clientB = createApiClient({
        baseUrl: "http://127.0.0.1:4310",
        token: "tok",
        fetch: vi.fn<FetchLike>(async () =>
          jsonResponse(arrayDetails, { status: 400 }),
        ),
      });

      await expect(
        clientB.planSkillUninstall({ name: "x" }),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        details: { status: 400, data: ["name", "harnessId"] },
      });
    });

    it("maps non-ApiError HTTP error responses to AgentHubError with status fallback code", async () => {
      const client = createApiClient({
        baseUrl: "http://127.0.0.1:4310",
        token: "bad-token",
        fetch: vi.fn<FetchLike>(async () =>
          textResponse("Unauthorized", {
            status: 401,
            statusText: "Unauthorized",
          }),
        ),
      });

      await expect(client.getHealth()).rejects.toMatchObject({
        name: "AgentHubError",
        code: "UNAUTHORIZED",
        message: "HTTP 401 Unauthorized",
        details: { status: 401, body: "Unauthorized" },
      });
    });

    it("throws AgentHubError when a 2xx response fails zod schema validation", async () => {
      const client = createApiClient({
        baseUrl: "http://127.0.0.1:4310",
        token: "tok",
        fetch: vi.fn<FetchLike>(async () =>
          jsonResponse({ ok: false, version: 123 }),
        ),
      });

      let caught: unknown;
      try {
        await client.getHealth();
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(AgentHubError);
      const error = caught as AgentHubError;
      expect(error.code).toBe("INTERNAL");
      expect(error.message).toContain("Invalid response payload");
      expect(error.details).toMatchObject({
        status: 200,
        route: "getHealth",
      });
      expect(
        Array.isArray((error.details as { issues?: unknown[] }).issues),
      ).toBe(true);
    });

    it("throws AgentHubError when a 2xx response contains invalid or empty JSON", async () => {
      const invalidJsonClient = createApiClient({
        baseUrl: "http://127.0.0.1:4310",
        token: "tok",
        fetch: vi.fn<FetchLike>(async () => textResponse("not-json")),
      });

      await expect(invalidJsonClient.getHealth()).rejects.toMatchObject({
        name: "AgentHubError",
        code: "INTERNAL",
        details: { status: 200, route: "getHealth", body: "not-json" },
      });

      const emptyBodyClient = createApiClient({
        baseUrl: "http://127.0.0.1:4310",
        token: "tok",
        fetch: vi.fn<FetchLike>(async () => textResponse("")),
      });

      await expect(emptyBodyClient.getHealth()).rejects.toMatchObject({
        name: "AgentHubError",
        code: "INTERNAL",
        details: { status: 200, route: "getHealth" },
      });
    });

    it("wraps network fetch rejections in AgentHubError with cause", async () => {
      const networkError = new TypeError("fetch failed");
      const client = createApiClient({
        baseUrl: "http://127.0.0.1:4310",
        token: "tok",
        fetch: vi.fn<FetchLike>(async () => {
          throw networkError;
        }),
      });

      let caught: unknown;
      try {
        await client.getHealth();
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(AgentHubError);
      const error = caught as AgentHubError;
      expect(error.code).toBe("INTERNAL");
      expect(error.message).toBe("fetch failed");
      expect(error.cause).toBe(networkError);
    });
  });
});
