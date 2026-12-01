// @vitest-environment jsdom

import {
  AgentHubError,
  API_TOKEN_HEADER,
  apiErrorSchema,
  apiRoutes,
  fixtures,
} from "@agent-hub/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import type { PropsWithChildren } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import { createHandlers } from "../../mocks/handlers.js";
import { server } from "../../mocks/server.js";
import { getApiClient } from "../client.js";
import {
  useApplyPlan,
  useBackups,
  useHarnesses,
  useInspectSkillSource,
  useMcpServers,
  usePlan,
  usePlanBackupRestore,
  usePlanMcpImport,
  usePlanMcpRemove,
  usePlanMcpToggle,
  usePlanMcpUpsert,
  usePlanSkillAssign,
  usePlanSkillInstall,
  usePlanSkillToggle,
  usePlanSkillUninstall,
  usePlanSkillUpdate,
  useSkill,
  useSkills,
  useSkillUpdates,
} from "./index.js";

let queryClient: QueryClient;
let tokenMeta: HTMLMetaElement;

function Wrapper({ children }: PropsWithChildren) {
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

beforeAll(() => {
  tokenMeta = document.createElement("meta");
  tokenMeta.name = "agent-hub-token";
  tokenMeta.content = "mock-session";
  document.head.append(tokenMeta);
  server.listen({ onUnhandledRequest: "error" });
});

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  server.resetHandlers(...createHandlers());
});

afterEach(() => {
  cleanup();
  queryClient.clear();
});

afterAll(() => {
  server.close();
  tokenMeta.remove();
});

test("loads fixture data from the same origin and sends the meta token", async () => {
  const request = vi.fn<(request: Request) => void>();
  const onRequest = (event: { request: Request }) => request(event.request);
  server.events.on("request:start", onRequest);
  try {
    const { result } = renderHook(
      () => ({
        harnesses: useHarnesses(),
        skills: useSkills(),
        skill: useSkill(fixtures.skillDetail.name),
        updates: useSkillUpdates(),
        mcp: useMcpServers(),
        backups: useBackups(),
        plan: usePlan(fixtures.changePlan.id),
      }),
      { wrapper: Wrapper },
    );

    await waitFor(() => {
      expect(result.current.harnesses.data).toEqual(fixtures.harnesses);
      expect(result.current.skills.data).toEqual(fixtures.skills);
      expect(result.current.skill.data).toEqual(fixtures.skillDetail);
      expect(result.current.updates.data).toEqual(fixtures.skillUpdates);
      expect(result.current.mcp.data).toEqual(fixtures.mcpServers);
      expect(result.current.backups.data).toEqual(fixtures.backups);
      expect(result.current.plan.data?.changes).toEqual(
        fixtures.changePlan.changes,
      );
    });

    expect(request).toHaveBeenCalledTimes(7);
    for (const [sent] of request.mock.calls) {
      expect(new URL(sent.url).origin).toBe(window.location.origin);
      expect(sent.headers.get(API_TOKEN_HEADER)).toBe("mock-session");
    }
  } finally {
    server.events.removeListener("request:start", onRequest);
  }
});

test("exposes typed API and network errors to query and mutation consumers", async () => {
  server.use(
    http.get(apiRoutes.listHarnesses.path, () => HttpResponse.error()),
  );
  const { result } = renderHook(
    () => ({
      harnesses: useHarnesses(),
      skill: useSkill("missing-skill"),
      apply: useApplyPlan(),
    }),
    { wrapper: Wrapper },
  );

  await waitFor(() => {
    expect(result.current.harnesses.error).toBeInstanceOf(AgentHubError);
    expect(result.current.harnesses.error?.code).toBe("INTERNAL");
    expect(result.current.skill.error).toBeInstanceOf(AgentHubError);
    expect(result.current.skill.error?.code).toBe("NOT_FOUND");
    expect(result.current.skill.error?.details).toEqual({ status: 404 });
  });

  await act(async () => {
    await expect(
      result.current.apply.mutateAsync("missing-plan"),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Plan not found",
    });
  });
  await waitFor(() =>
    expect(result.current.apply.error).toBeInstanceOf(AgentHubError),
  );
});

test("applies a skill toggle and refetches all affected queries", async () => {
  const requests: string[] = [];
  const onRequest = ({ request }: { request: Request }) => {
    if (request.method === "GET") requests.push(new URL(request.url).pathname);
  };
  server.events.on("request:start", onRequest);
  try {
    const { result } = renderHook(
      () => ({
        harnesses: useHarnesses(),
        skills: useSkills(),
        skill: useSkill("code-review"),
        mcp: useMcpServers(),
        backups: useBackups(),
        toggle: usePlanSkillToggle(),
        apply: useApplyPlan(),
      }),
      { wrapper: Wrapper },
    );

    await waitFor(() => {
      expect(result.current.skill.data?.harnesses.codex.state).toBe("disabled");
      expect(result.current.backups.data).toEqual(fixtures.backups);
      expect(result.current.skills.isSuccess).toBe(true);
      expect(result.current.harnesses.isSuccess).toBe(true);
      expect(result.current.mcp.isSuccess).toBe(true);
    });

    const plan = await act(() =>
      result.current.toggle.mutateAsync({
        name: "code-review",
        harnessId: "codex",
        enabled: true,
      }),
    );
    expect(
      apiRoutes.planSkillToggle.response.parse(plan).operations[0],
    ).toMatchObject({
      kind: "skill.toggle",
      subject: "code-review",
      harnessId: "codex",
    });
    expect(result.current.skill.data?.harnesses.codex.state).toBe("disabled");
    const startOfApply = requests.length;

    const applied = await act(() => result.current.apply.mutateAsync(plan.id));
    expect(applied.planId).toBe(plan.id);
    await waitFor(() => {
      expect(
        result.current.skills.data?.find(({ name }) => name === "code-review")
          ?.harnesses.codex.state,
      ).toBe("enabled");
      expect(result.current.skill.data?.harnesses.codex.state).toBe("enabled");
      expect(result.current.backups.data?.[0].id).toBe(applied.backupId);
    });

    expect(requests.slice(startOfApply).sort()).toEqual(
      [
        apiRoutes.listHarnesses.path,
        apiRoutes.listSkills.path,
        "/api/skills/code-review",
        apiRoutes.listMcpServers.path,
        apiRoutes.listBackups.path,
      ].sort(),
    );

    await act(async () => {
      await expect(
        result.current.apply.mutateAsync(plan.id),
      ).rejects.toMatchObject({
        code: "CONFLICT",
      });
    });
    expect(requests).toHaveLength(startOfApply + 5);
  } finally {
    server.events.removeListener("request:start", onRequest);
  }
});

test("plans the remaining skill, MCP, and restore operations against MSW", async () => {
  const { result } = renderHook(
    () => ({
      inspect: useInspectSkillSource(),
      install: usePlanSkillInstall(),
      assign: usePlanSkillAssign(),
      uninstall: usePlanSkillUninstall(),
      update: usePlanSkillUpdate(),
      upsert: usePlanMcpUpsert(),
      toggle: usePlanMcpToggle(),
      remove: usePlanMcpRemove(),
      import: usePlanMcpImport(),
      restore: usePlanBackupRestore(),
    }),
    { wrapper: Wrapper },
  );

  const api = getApiClient();
  const inspected = await act(() =>
    result.current.inspect.mutateAsync({
      source: { kind: "local", path: "/demo/skills" },
    }),
  );
  expect(inspected.resolved).toEqual({
    kind: "local",
    path: "/demo/skills",
    mode: "link",
  });

  const plans = await act(() =>
    Promise.all([
      result.current.install.mutateAsync({
        sourceId: inspected.sourceId,
        skills: ["sql-optimizer"],
        harnesses: ["codex"],
        mode: "copy",
      }),
      result.current.assign.mutateAsync({
        name: "code-review",
        harnessId: "codex",
        installed: false,
      }),
      result.current.uninstall.mutateAsync({ name: "test-writer" }),
      result.current.update.mutateAsync({ names: ["commit-helper"] }),
      result.current.upsert.mutateAsync({
        server: {
          name: "example",
          transport: {
            type: "stdio",
            command: "example",
            args: [],
            env: { EXAMPLE: "mock-value" },
          },
        },
        targets: { codex: { enabled: true } },
      }),
      result.current.toggle.mutateAsync({
        name: "github",
        harnessId: "codex",
        enabled: true,
      }),
      result.current.remove.mutateAsync({
        name: "filesystem",
        harnesses: ["claude-code"],
      }),
      result.current.import.mutateAsync({ names: ["postgres-analytics"] }),
      result.current.restore.mutateAsync(fixtures.backupDetail.id),
    ]),
  );
  expect(new Set(plans.map(({ id }) => id)).size).toBe(plans.length);
  expect(plans.map(({ operations }) => operations[0].kind)).toEqual([
    "skill.install",
    "skill.assign",
    "skill.uninstall",
    "skill.update",
    "mcp.upsert",
    "mcp.toggle",
    "mcp.remove",
    "mcp.import",
    "backup.restore",
  ]);
  expect(await api.getPlan(plans[0].id)).toEqual(plans[0]);

  const installResult = await api.applyPlan(plans[0].id);
  expect(await api.getSkill("sql-optimizer")).toMatchObject({
    source: { kind: "local", path: "/demo/skills", mode: "copy" },
    harnesses: { codex: { state: "enabled" } },
  });
  await api.applyPlan(plans[4].id);
  expect(
    (await api.listMcpServers()).find(({ name }) => name === "example")?.server
      .transport,
  ).toMatchObject({ env: { EXAMPLE: "••••" } });

  expect(await api.getBackup(installResult.backupId)).toMatchObject({
    planId: plans[0].id,
  });
  const restore = await api.planBackupRestore(installResult.backupId);
  await api.applyPlan(restore.id);
  expect(await api.listSkills()).toEqual(fixtures.skills);
  expect(await api.listMcpServers()).toEqual(fixtures.mcpServers);
  expect(await api.getHealth()).toEqual(fixtures.health);
  expect(await api.refreshHarnesses()).toEqual(fixtures.harnesses);
});

test("rejects malformed planning requests with the contract error shape", async () => {
  const { method, path } = apiRoutes.planSkillToggle;
  const response = await fetch(new URL(path, window.location.origin), {
    method,
    body: "{invalid json",
    headers: { "Content-Type": "application/json" },
  });

  expect(response.status).toBe(400);
  expect(apiErrorSchema.parse(await response.json()).error.code).toBe(
    "VALIDATION",
  );
});
