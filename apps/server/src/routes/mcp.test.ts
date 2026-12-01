import {
  API_TOKEN_HEADER,
  apiErrorSchema,
  apiRoutes,
  type ChangePlan,
} from "@agent-hub/contracts";
import { createEnvironment } from "@agent-hub/core";
import {
  createSandbox,
  fixtures,
  type SandboxFixture,
} from "@agent-hub/testkit";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { createServerServices } from "../services.js";

const port = 4519;
const token = "test-token";
const host = `127.0.0.1:${port}`;
const headers = { Host: host, [API_TOKEN_HEADER]: token };
const jsonHeaders = { ...headers, "Content-Type": "application/json" };

const POPULATED_HOME_SECRETS = [
  "sk-test-FAKE0000000000000001",
  "sk-test-FAKE0000000000000002",
  "fake-oauth-access-FAKE0000000000000000",
  "fake-oauth-refresh-FAKE0000000000000000",
  "sk-test-FAKE0000000000000000",
  "fake-jwt-header.fake-jwt-payload.FAKE0000000000000000",
  "fake-refresh-FAKE0000000000000000",
] as const;

async function setup(
  onTestFinished: (cleanup: () => Promise<void>) => void,
  fixture: SandboxFixture = fixtures.populatedHome,
) {
  const sandbox = await createSandbox(fixture);
  onTestFinished(sandbox.cleanup);
  const environment = createEnvironment({
    home: sandbox.home,
    env: sandbox.envVars,
  });
  const services = createServerServices(environment);
  const app = createApp({ token, port, services });

  async function get(
    path: string,
    requestHeaders: Record<string, string> = headers,
  ): Promise<Response> {
    return await app.request(path, { method: "GET", headers: requestHeaders });
  }

  async function post(
    path: string,
    body?: unknown,
    requestHeaders: Record<string, string> = jsonHeaders,
  ): Promise<Response> {
    return await app.request(path, {
      method: "POST",
      headers: requestHeaders,
      ...(body !== undefined
        ? { body: typeof body === "string" ? body : JSON.stringify(body) }
        : {}),
    });
  }

  async function applyPlan(planId: string) {
    const response = await post(
      apiRoutes.applyPlan.path.replace(":id", planId),
      undefined,
      headers,
    );
    expect(response.status).toBe(200);
    return apiRoutes.applyPlan.response.parse(await response.json());
  }

  return { sandbox, environment, services, app, get, post, applyPlan };
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const { error } = apiErrorSchema.parse(await response.json());
  expect(error.code).toBe(code);
  return error;
}

async function readTextWithoutSecrets(
  response: Response,
  secrets: readonly string[],
): Promise<string> {
  const body = await response.text();
  for (const secret of secrets) {
    expect(body).not.toContain(secret);
  }
  return body;
}

describe("MCP routes", () => {
  it("lists MCP servers from populatedHome with redacted secrets and valid schema", async ({
    onTestFinished,
  }) => {
    const { get } = await setup(onTestFinished);

    const response = await get(apiRoutes.listMcpServers.path);
    expect(response.status).toBe(200);
    const raw = await readTextWithoutSecrets(response, POPULATED_HOME_SECRETS);
    const servers = apiRoutes.listMcpServers.response.parse(JSON.parse(raw));

    expect(servers.map((server) => server.name)).toEqual([
      "context7",
      "postgres",
    ]);

    const context7 = servers.find((entry) => entry.name === "context7");
    expect(context7).toMatchObject({
      name: "context7",
      managed: false,
      harnesses: {
        "claude-code": { state: "enabled" },
        codex: { state: "enabled" },
      },
      conflicts: [],
      server: {
        name: "context7",
        transport: {
          type: "http",
          url: "https://mcp.example.test/context7",
          bearerTokenEnvVar: "CONTEXT7_API_KEY",
          headers: { "X-Workspace": "agent-hub-demo" },
        },
      },
    });

    const postgres = servers.find((entry) => entry.name === "postgres");
    expect(postgres).toMatchObject({
      name: "postgres",
      managed: false,
      harnesses: {
        "claude-code": { state: "enabled" },
        codex: { state: "enabled" },
      },
      server: {
        name: "postgres",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-postgres"],
          env: {
            PGHOST: "127.0.0.1",
            PGDATABASE: "demo_local",
            PGPASSWORD: "••••0001",
          },
        },
      },
    });
    expect(postgres?.conflicts.length).toBeGreaterThan(0);
  });

  it("upserts stdio and http servers to both harnesses, applies plans, and lists them redacted", async ({
    onTestFinished,
  }) => {
    const { sandbox, get, post, applyPlan } = await setup(onTestFinished);
    const stdioSecret = "plain non-pattern token phrase";
    const httpSecret = "sk-test-FAKE9999999999999999";
    const allSecrets = [...POPULATED_HOME_SECRETS, stdioSecret, httpSecret];

    const claudeBefore = await sandbox.read(".claude.json");
    const codexBefore = await sandbox.read(".codex/config.toml");

    const stdioPlanResponse = await post(apiRoutes.planMcpUpsert.path, {
      server: {
        name: "local-tools",
        description: "Local stdio helper",
        transport: {
          type: "stdio",
          command: "node",
          args: ["./server.mjs"],
          env: {
            API_TOKEN: stdioSecret,
            NODE_ENV: { fromEnv: "NODE_ENV" },
            LOG_LEVEL: "info",
          },
        },
      },
      targets: {
        "claude-code": { enabled: true },
        codex: { enabled: true },
      },
    });
    expect(stdioPlanResponse.status).toBe(200);
    const stdioPlanBody = await readTextWithoutSecrets(
      stdioPlanResponse,
      allSecrets,
    );
    const stdioPlan = apiRoutes.planMcpUpsert.response.parse(
      JSON.parse(stdioPlanBody),
    );
    expect(stdioPlan.blocking).toBe(false);

    // Planning must never mutate disk.
    expect(await sandbox.read(".claude.json")).toBe(claudeBefore);
    expect(await sandbox.read(".codex/config.toml")).toBe(codexBefore);
    await expect(
      sandbox.read(".agent-hub/registry.json"),
    ).rejects.toMatchObject({ code: "ENOENT" });

    const registryChange = stdioPlan.changes.find((change) =>
      change.path.endsWith(".agent-hub/registry.json"),
    );
    expect(registryChange).toBeDefined();
    expect(registryChange?.diff).toContain("••••");
    expect(registryChange).not.toHaveProperty("before");
    expect(registryChange).not.toHaveProperty("after");

    const fetchedStdioPlan = await get(
      apiRoutes.getPlan.path.replace(":id", stdioPlan.id),
    );
    expect(fetchedStdioPlan.status).toBe(200);
    expect(
      apiRoutes.getPlan.response.parse(
        JSON.parse(await readTextWithoutSecrets(fetchedStdioPlan, allSecrets)),
      ),
    ).toEqual(stdioPlan);

    await applyPlan(stdioPlan.id);

    const httpPlanResponse = await post(apiRoutes.planMcpUpsert.path, {
      server: {
        name: "remote-docs",
        transport: {
          type: "http",
          url: "https://mcp.example.test/docs",
          headers: {
            "X-Api-Key": httpSecret,
            "X-Client": "agent-hub",
          },
          bearerTokenEnvVar: "DOCS_BEARER_TOKEN",
        },
      },
      targets: {
        "claude-code": { enabled: true },
        codex: { enabled: true },
      },
    });
    expect(httpPlanResponse.status).toBe(200);
    const httpPlan = apiRoutes.planMcpUpsert.response.parse(
      JSON.parse(await readTextWithoutSecrets(httpPlanResponse, allSecrets)),
    );
    expect(httpPlan.blocking).toBe(false);

    await applyPlan(httpPlan.id);

    const listResponse = await get(apiRoutes.listMcpServers.path);
    expect(listResponse.status).toBe(200);
    const listed = apiRoutes.listMcpServers.response.parse(
      JSON.parse(await readTextWithoutSecrets(listResponse, allSecrets)),
    );

    expect(listed.find((entry) => entry.name === "local-tools")).toMatchObject({
      name: "local-tools",
      managed: true,
      harnesses: {
        "claude-code": { state: "enabled" },
        codex: { state: "enabled" },
      },
      server: {
        name: "local-tools",
        description: "Local stdio helper",
        transport: {
          type: "stdio",
          command: "node",
          args: ["./server.mjs"],
          env: {
            API_TOKEN: "••••rase",
            NODE_ENV: { fromEnv: "NODE_ENV" },
            LOG_LEVEL: "info",
          },
        },
      },
    });

    expect(listed.find((entry) => entry.name === "remote-docs")).toMatchObject({
      name: "remote-docs",
      managed: true,
      harnesses: {
        "claude-code": { state: "enabled" },
        codex: { state: "enabled" },
      },
      server: {
        name: "remote-docs",
        transport: {
          type: "http",
          url: "https://mcp.example.test/docs",
          bearerTokenEnvVar: "DOCS_BEARER_TOKEN",
          headers: {
            "X-Api-Key": "••••9999",
            "X-Client": "agent-hub",
          },
        },
      },
    });

    // Real secrets were persisted intact on disk by apply.
    expect(await sandbox.read(".claude.json")).toContain(stdioSecret);
    expect(await sandbox.read(".claude.json")).toContain(httpSecret);
    expect(await sandbox.read(".codex/config.toml")).toContain(stdioSecret);
    expect(await sandbox.read(".codex/config.toml")).toContain(httpSecret);
    expect(await sandbox.read(".agent-hub/registry.json")).toContain(
      stdioSecret,
    );
    expect(await sandbox.read(".agent-hub/registry.json")).toContain(
      httpSecret,
    );
  });

  it("preserves existing secrets when upserting with { keep: true }", async ({
    onTestFinished,
  }) => {
    const { sandbox, get, post, applyPlan } = await setup(onTestFinished);
    const customHeaderSecret = "keep-this-custom-header-secret";
    const allSecrets = [...POPULATED_HOME_SECRETS, customHeaderSecret];

    // 1. Preserve secret from an existing unmanaged server (postgres in populatedHome).
    const keepExistingResponse = await post(apiRoutes.planMcpUpsert.path, {
      server: {
        name: "postgres",
        description: "Managed postgres",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-postgres", "--read-only"],
          env: {
            PGHOST: "127.0.0.1",
            PGDATABASE: "demo_local",
            PGPASSWORD: { keep: true },
          },
        },
      },
      targets: {
        "claude-code": { enabled: true },
        codex: { enabled: true },
      },
    });
    expect(keepExistingResponse.status).toBe(200);
    const keepExistingPlan = apiRoutes.planMcpUpsert.response.parse(
      JSON.parse(
        await readTextWithoutSecrets(keepExistingResponse, allSecrets),
      ),
    );
    expect(keepExistingPlan.blocking).toBe(false);
    await applyPlan(keepExistingPlan.id);

    expect(await sandbox.read(".agent-hub/registry.json")).toContain(
      "sk-test-FAKE0000000000000001",
    );
    expect(await sandbox.read(".claude.json")).toContain(
      "sk-test-FAKE0000000000000001",
    );
    expect(await sandbox.read(".codex/config.toml")).toContain(
      "sk-test-FAKE0000000000000001",
    );

    // 2. Preserve secret on an HTTP managed server across edits.
    const createHttpResponse = await post(apiRoutes.planMcpUpsert.path, {
      server: {
        name: "vault-api",
        transport: {
          type: "http",
          url: "https://mcp.example.test/v1",
          headers: { "X-Api-Key": customHeaderSecret },
        },
      },
      targets: {
        "claude-code": { enabled: true },
        codex: { enabled: true },
      },
    });
    expect(createHttpResponse.status).toBe(200);
    const createHttpPlan = apiRoutes.planMcpUpsert.response.parse(
      JSON.parse(await readTextWithoutSecrets(createHttpResponse, allSecrets)),
    );
    await applyPlan(createHttpPlan.id);

    const updateHttpResponse = await post(apiRoutes.planMcpUpsert.path, {
      server: {
        name: "vault-api",
        transport: {
          type: "http",
          url: "https://mcp.example.test/v2",
          headers: { "X-Api-Key": { keep: true } },
        },
      },
      targets: {
        "claude-code": { enabled: true },
        codex: { enabled: true },
      },
    });
    expect(updateHttpResponse.status).toBe(200);
    const updateHttpPlan = apiRoutes.planMcpUpsert.response.parse(
      JSON.parse(await readTextWithoutSecrets(updateHttpResponse, allSecrets)),
    );
    await applyPlan(updateHttpPlan.id);

    expect(await sandbox.read(".agent-hub/registry.json")).toContain(
      customHeaderSecret,
    );
    expect(await sandbox.read(".claude.json")).toContain(customHeaderSecret);
    expect(await sandbox.read(".codex/config.toml")).toContain(
      customHeaderSecret,
    );

    const listed = apiRoutes.listMcpServers.response.parse(
      JSON.parse(
        await readTextWithoutSecrets(
          await get(apiRoutes.listMcpServers.path),
          allSecrets,
        ),
      ),
    );
    expect(listed.find((entry) => entry.name === "vault-api")).toMatchObject({
      server: {
        transport: {
          type: "http",
          url: "https://mcp.example.test/v2",
          headers: { "X-Api-Key": "••••cret" },
        },
      },
    });

    // 3. Using { keep: true } without an existing value fails validation.
    await expectError(
      await post(apiRoutes.planMcpUpsert.path, {
        server: {
          name: "brand-new",
          transport: {
            type: "stdio",
            command: "node",
            args: [],
            env: { API_KEY: { keep: true } },
          },
        },
        targets: { codex: { enabled: true } },
      }),
      400,
      "VALIDATION",
    );
  });

  it("imports identical servers into registry and reports conflicts for differing ones", async ({
    onTestFinished,
  }) => {
    const { sandbox, get, post, applyPlan } = await setup(onTestFinished);

    // Identical across Claude Code and Codex in populatedHome: context7.
    const identicalResponse = await post(apiRoutes.planMcpImport.path, {
      names: ["context7"],
    });
    expect(identicalResponse.status).toBe(200);
    const identicalPlan = apiRoutes.planMcpImport.response.parse(
      JSON.parse(
        await readTextWithoutSecrets(identicalResponse, POPULATED_HOME_SECRETS),
      ),
    );
    expect(identicalPlan.blocking).toBe(false);
    expect(identicalPlan.changes).toHaveLength(1);
    expect(identicalPlan.changes[0]?.path).toMatch(
      /\.agent-hub\/registry\.json$/,
    );
    expect(identicalPlan.changes[0]).not.toHaveProperty("before");
    expect(identicalPlan.changes[0]).not.toHaveProperty("after");

    await applyPlan(identicalPlan.id);

    const listedAfterImport = apiRoutes.listMcpServers.response.parse(
      JSON.parse(
        await readTextWithoutSecrets(
          await get(apiRoutes.listMcpServers.path),
          POPULATED_HOME_SECRETS,
        ),
      ),
    );
    expect(
      listedAfterImport.find((entry) => entry.name === "context7"),
    ).toMatchObject({
      name: "context7",
      managed: true,
      harnesses: {
        "claude-code": { state: "enabled" },
        codex: { state: "enabled" },
      },
    });

    // Conflicting across Claude Code and Codex in populatedHome: postgres (different PGPASSWORD and cwd).
    const registryBeforeConflict = await sandbox.read(
      ".agent-hub/registry.json",
    );
    const conflictResponse = await post(apiRoutes.planMcpImport.path, {
      names: ["postgres"],
    });
    expect(conflictResponse.status).toBe(200);
    const conflictPlan = apiRoutes.planMcpImport.response.parse(
      JSON.parse(
        await readTextWithoutSecrets(conflictResponse, POPULATED_HOME_SECRETS),
      ),
    );
    expect(conflictPlan.blocking).toBe(true);
    expect(conflictPlan.changes).toEqual([]);
    expect(conflictPlan.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "CONFLICT",
        severity: "error",
      }),
    );
    expect(await sandbox.read(".agent-hub/registry.json")).toBe(
      registryBeforeConflict,
    );
  });

  it("plans and applies toggle and remove operations across harnesses", async ({
    onTestFinished,
  }) => {
    const { get, post, applyPlan } = await setup(onTestFinished);

    // Import context7 so it is managed and can be disabled/re-enabled even in Claude Code.
    const importPlan = apiRoutes.planMcpImport.response.parse(
      await (
        await post(apiRoutes.planMcpImport.path, { names: ["context7"] })
      ).json(),
    );
    await applyPlan(importPlan.id);

    // Disable in both harnesses.
    for (const harnessId of ["codex", "claude-code"] as const) {
      const toggleResponse = await post(apiRoutes.planMcpToggle.path, {
        name: "context7",
        harnessId,
        enabled: false,
      });
      expect(toggleResponse.status).toBe(200);
      const togglePlan = apiRoutes.planMcpToggle.response.parse(
        await toggleResponse.json(),
      );
      expect(togglePlan.blocking).toBe(false);
      await applyPlan(togglePlan.id);
    }

    let servers = apiRoutes.listMcpServers.response.parse(
      await (await get(apiRoutes.listMcpServers.path)).json(),
    );
    expect(servers.find((entry) => entry.name === "context7")).toMatchObject({
      managed: true,
      harnesses: {
        "claude-code": { state: "disabled" },
        codex: { state: "disabled" },
      },
    });

    // Re-enable in Claude Code.
    const reenablePlan = apiRoutes.planMcpToggle.response.parse(
      await (
        await post(apiRoutes.planMcpToggle.path, {
          name: "context7",
          harnessId: "claude-code",
          enabled: true,
        })
      ).json(),
    );
    await applyPlan(reenablePlan.id);

    servers = apiRoutes.listMcpServers.response.parse(
      await (await get(apiRoutes.listMcpServers.path)).json(),
    );
    expect(
      servers.find((entry) => entry.name === "context7")?.harnesses,
    ).toEqual({
      "claude-code": { state: "enabled" },
      codex: { state: "disabled" },
    });

    // Remove from Codex only.
    const removeCodexResponse = await post(apiRoutes.planMcpRemove.path, {
      name: "context7",
      harnesses: ["codex"],
    });
    expect(removeCodexResponse.status).toBe(200);
    const removeCodexPlan = apiRoutes.planMcpRemove.response.parse(
      await removeCodexResponse.json(),
    );
    await applyPlan(removeCodexPlan.id);

    servers = apiRoutes.listMcpServers.response.parse(
      await (await get(apiRoutes.listMcpServers.path)).json(),
    );
    expect(servers.find((entry) => entry.name === "context7")).toMatchObject({
      managed: true,
      harnesses: {
        "claude-code": { state: "enabled" },
        codex: { state: "absent" },
      },
    });

    // Remove from all harnesses and registry.
    const removeAllResponse = await post(apiRoutes.planMcpRemove.path, {
      name: "context7",
    });
    expect(removeAllResponse.status).toBe(200);
    const removeAllPlan = apiRoutes.planMcpRemove.response.parse(
      await removeAllResponse.json(),
    );
    await applyPlan(removeAllPlan.id);

    servers = apiRoutes.listMcpServers.response.parse(
      await (await get(apiRoutes.listMcpServers.path)).json(),
    );
    expect(servers.find((entry) => entry.name === "context7")).toBeUndefined();
  });

  it("never leaks any fixture or newly submitted secret literal across all MCP and plan responses", async ({
    onTestFinished,
  }) => {
    const { get, post } = await setup(onTestFinished);
    const newSecret = "non-pattern-secret-fixture-value";
    const secrets = [...POPULATED_HOME_SECRETS, newSecret];

    async function assertNoLeak(response: Response): Promise<unknown> {
      expect(response.status).toBe(200);
      const text = await readTextWithoutSecrets(response, secrets);
      return JSON.parse(text);
    }

    async function assertPlanAndInspectNoLeak(
      response: Response,
    ): Promise<ChangePlan> {
      const plan = apiRoutes.getPlan.response.parse(
        await assertNoLeak(response),
      );
      const fetched = apiRoutes.getPlan.response.parse(
        await assertNoLeak(
          await get(apiRoutes.getPlan.path.replace(":id", plan.id)),
        ),
      );
      expect(fetched).toEqual(plan);
      return plan;
    }

    // 1. Initial catalog list.
    apiRoutes.listMcpServers.response.parse(
      await assertNoLeak(await get(apiRoutes.listMcpServers.path)),
    );

    // 2. Conflicting import on postgres (touches both fixture PGPASSWORDs).
    await assertPlanAndInspectNoLeak(
      await post(apiRoutes.planMcpImport.path, { names: ["postgres"] }),
    );

    // 3. Toggle postgres on Codex and Claude Code (diffs include postgres config).
    await assertPlanAndInspectNoLeak(
      await post(apiRoutes.planMcpToggle.path, {
        name: "postgres",
        harnessId: "codex",
        enabled: false,
      }),
    );
    await assertPlanAndInspectNoLeak(
      await post(apiRoutes.planMcpToggle.path, {
        name: "postgres",
        harnessId: "claude-code",
        enabled: false,
      }),
    );

    // 4. Upsert postgres with { keep: true } and apply.
    const upsertKeepPlan = await assertPlanAndInspectNoLeak(
      await post(apiRoutes.planMcpUpsert.path, {
        server: {
          name: "postgres",
          transport: {
            type: "stdio",
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-postgres"],
            env: {
              PGHOST: "127.0.0.1",
              PGDATABASE: "demo_local",
              PGPASSWORD: { keep: true },
            },
          },
        },
        targets: {
          "claude-code": { enabled: true },
          codex: { enabled: true },
        },
      }),
    );
    apiRoutes.applyPlan.response.parse(
      await assertNoLeak(
        await post(
          apiRoutes.applyPlan.path.replace(":id", upsertKeepPlan.id),
          undefined,
          headers,
        ),
      ),
    );

    // 5. Upsert a server with a brand-new non-pattern secret and apply.
    const upsertNewPlan = await assertPlanAndInspectNoLeak(
      await post(apiRoutes.planMcpUpsert.path, {
        server: {
          name: "secret-box",
          transport: {
            type: "stdio",
            command: "node",
            args: ["index.js"],
            env: { SERVICE_SECRET: newSecret },
          },
        },
        targets: {
          "claude-code": { enabled: true },
          codex: { enabled: true },
        },
      }),
    );
    apiRoutes.applyPlan.response.parse(
      await assertNoLeak(
        await post(
          apiRoutes.applyPlan.path.replace(":id", upsertNewPlan.id),
          undefined,
          headers,
        ),
      ),
    );

    // 6. Remove both postgres and secret-box (diffs show removed secret lines).
    const removePostgresPlan = await assertPlanAndInspectNoLeak(
      await post(apiRoutes.planMcpRemove.path, { name: "postgres" }),
    );
    apiRoutes.applyPlan.response.parse(
      await assertNoLeak(
        await post(
          apiRoutes.applyPlan.path.replace(":id", removePostgresPlan.id),
          undefined,
          headers,
        ),
      ),
    );

    const removeSecretBoxPlan = await assertPlanAndInspectNoLeak(
      await post(apiRoutes.planMcpRemove.path, { name: "secret-box" }),
    );
    apiRoutes.applyPlan.response.parse(
      await assertNoLeak(
        await post(
          apiRoutes.applyPlan.path.replace(":id", removeSecretBoxPlan.id),
          undefined,
          headers,
        ),
      ),
    );

    // 7. Final catalog list.
    apiRoutes.listMcpServers.response.parse(
      await assertNoLeak(await get(apiRoutes.listMcpServers.path)),
    );
  });

  it("never leaks secrets from withComments fixture across list and plan endpoints", async ({
    onTestFinished,
  }) => {
    const withCommentsSecrets = ["sk-test-FAKE0000000000000003"] as const;
    const { get, post } = await setup(onTestFinished, fixtures.withComments);

    const listResponse = await get(apiRoutes.listMcpServers.path);
    expect(listResponse.status).toBe(200);
    const listed = apiRoutes.listMcpServers.response.parse(
      JSON.parse(
        await readTextWithoutSecrets(listResponse, withCommentsSecrets),
      ),
    );
    expect(listed.find((entry) => entry.name === "alpha")).toMatchObject({
      server: {
        transport: {
          type: "stdio",
          env: { API_TOKEN: "••••0003", LOG_LEVEL: "debug" },
        },
      },
    });
    expect(listed.find((entry) => entry.name === "beta")).toMatchObject({
      harnesses: {
        "claude-code": { state: "enabled" },
        codex: { state: "disabled" },
      },
    });

    const toggleResponse = await post(apiRoutes.planMcpToggle.path, {
      name: "alpha",
      harnessId: "codex",
      enabled: false,
    });
    expect(toggleResponse.status).toBe(200);
    apiRoutes.planMcpToggle.response.parse(
      JSON.parse(
        await readTextWithoutSecrets(toggleResponse, withCommentsSecrets),
      ),
    );
  });

  it("validates request bodies and enforces token, Host, and Origin checks", async ({
    onTestFinished,
  }) => {
    const { get, post } = await setup(onTestFinished);

    // Invalid JSON and invalid payloads return 400 VALIDATION.
    for (const route of [
      apiRoutes.planMcpUpsert,
      apiRoutes.planMcpToggle,
      apiRoutes.planMcpRemove,
      apiRoutes.planMcpImport,
    ]) {
      for (const invalidBody of ["", "{", "{}"]) {
        await expectError(
          await post(route.path, invalidBody),
          400,
          "VALIDATION",
        );
      }
    }

    // Unknown harness returns 404 NOT_FOUND.
    await expectError(
      await post(apiRoutes.planMcpToggle.path, {
        name: "context7",
        harnessId: "unknown-harness",
        enabled: false,
      }),
      404,
      "NOT_FOUND",
    );

    // Security middleware: missing token, foreign Host, foreign Origin.
    const allMcpRoutes = [
      apiRoutes.listMcpServers,
      apiRoutes.planMcpUpsert,
      apiRoutes.planMcpToggle,
      apiRoutes.planMcpRemove,
      apiRoutes.planMcpImport,
    ];

    for (const route of allMcpRoutes) {
      const send = (requestHeaders: Record<string, string>) =>
        route.method === "GET"
          ? get(route.path, requestHeaders)
          : post(route.path, {}, requestHeaders);

      await expectError(await send({ Host: host }), 401, "UNAUTHORIZED");
      await expectError(
        await send({ ...headers, Host: "foreign.example" }),
        403,
        "PATH_FORBIDDEN",
      );
      if (route.method === "POST") {
        await expectError(
          await send({ ...jsonHeaders, Origin: "https://foreign.example" }),
          403,
          "PATH_FORBIDDEN",
        );
      }
    }
  });
});
