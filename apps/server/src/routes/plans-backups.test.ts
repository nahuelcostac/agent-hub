import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  API_TOKEN_HEADER,
  apiErrorSchema,
  apiRoutes,
} from "@agent-hub/contracts";
import {
  createEnvironment,
  createPathGuard,
  createPlanningFs,
  createPlanStore,
} from "@agent-hub/core";
import { createSandbox } from "@agent-hub/testkit";
import { expect, it } from "vitest";
import { createApp } from "../app.js";
import { createServerServices } from "../services.js";

const port = 4519;
const token = "test-token";
const host = `127.0.0.1:${port}`;
const headers = { Host: host, [API_TOKEN_HEADER]: token };
const settings = ".agent-hub/settings.txt";
const added = ".agent-hub/added.txt";
const original = "original configuration\n";
const updated = "updated configuration\n";

async function setup(
  onTestFinished: (cleanup: () => Promise<void>) => void,
  planStore = createPlanStore(),
  files: Record<string, string> = { [settings]: original },
) {
  const sandbox = await createSandbox({ name: "plans and backups", files });
  onTestFinished(sandbox.cleanup);
  const environment = createEnvironment({
    home: sandbox.home,
    env: sandbox.envVars,
  });
  const services = createServerServices(environment, { planStore });
  const app = createApp({ token, port, services });
  const { agentHubHome } = environment;
  const guard = createPathGuard({
    writableRoots: [agentHubHome],
    neverTouch: [],
  });
  const path = join(sandbox.home, settings);

  async function planUpdate(content = updated, addFile = false) {
    const fs = createPlanningFs(environment, guard);
    fs.writeText(path, content);
    if (addFile) fs.writeText(join(sandbox.home, added), "new file\n");
    return planStore.create({
      operations: [{ kind: "test.update", summary: "Update configuration" }],
      changes: await fs.changes(),
      diagnostics: [],
    });
  }

  function request(
    route: Pick<(typeof apiRoutes)[keyof typeof apiRoutes], "path" | "method">,
    id?: string,
    requestHeaders: Record<string, string> = headers,
  ) {
    return app.request(route.path.replace(":id", id ?? ""), {
      method: route.method,
      headers: requestHeaders,
    });
  }

  return { sandbox, path, planUpdate, request, environment, guard };
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  const { error } = apiErrorSchema.parse(await response.json());
  expect(error.code).toBe(code);
  return error;
}

it("applies a plan and restores the original file tree after preview", async ({
  onTestFinished,
}) => {
  const { sandbox, path, planUpdate, request } = await setup(onTestFinished);
  const plan = await planUpdate(updated, true);

  const preview = await request(apiRoutes.getPlan, plan.id);
  expect(preview.status).toBe(200);
  const previewPlan = apiRoutes.getPlan.response.parse(await preview.json());
  expect(
    previewPlan.changes.find((change) => change.path === path)?.diff,
  ).toContain("-original configuration\n+updated configuration");
  expect(await sandbox.read(settings)).toBe(original);

  const applied = await request(apiRoutes.applyPlan, plan.id);
  expect(applied.status).toBe(200);
  const { backupId, changed, planId } = apiRoutes.applyPlan.response.parse(
    await applied.json(),
  );
  expect(planId).toBe(plan.id);
  expect(changed).toEqual(
    expect.arrayContaining([path, join(sandbox.home, added)]),
  );
  expect(await sandbox.read(settings)).toBe(updated);
  expect(await sandbox.read(added)).toBe("new file\n");

  const listed = await request(apiRoutes.listBackups);
  const backupResponse = await request(apiRoutes.getBackup, backupId);
  expect(listed.status).toBe(200);
  expect(backupResponse.status).toBe(200);
  const backupJson = await backupResponse.json();
  const backup = apiRoutes.getBackup.response.parse(backupJson);
  expect(backupJson).toEqual(backup);
  expect(backup).toMatchObject({ id: backupId, planId: plan.id });
  expect(backup.files).toContainEqual({ path, existed: true, kind: "file" });
  expect(await listed.json()).toEqual(
    apiRoutes.listBackups.response.parse([backup]),
  );

  const response = await request(apiRoutes.planBackupRestore, backupId);
  expect(response.status).toBe(200);
  const restore = apiRoutes.planBackupRestore.response.parse(
    await response.json(),
  );
  expect(restore.changes).toContainEqual(
    expect.objectContaining({
      path,
      diff: expect.stringContaining(
        "-updated configuration\n+original configuration",
      ),
    }),
  );
  expect(
    restore.changes.every(
      (change) => !("before" in change) && !("after" in change),
    ),
  ).toBe(true);
  expect(await sandbox.read(settings)).toBe(updated);
  const stored = await request(apiRoutes.getPlan, restore.id);
  expect(apiRoutes.getPlan.response.parse(await stored.json())).toEqual(
    restore,
  );

  const restored = await request(apiRoutes.applyPlan, restore.id);
  expect(restored.status).toBe(200);
  expect(apiRoutes.applyPlan.response.parse(await restored.json()).planId).toBe(
    restore.id,
  );
  expect(await sandbox.read(settings)).toBe(original);
  await expect(sandbox.read(added)).rejects.toMatchObject({ code: "ENOENT" });
});

it("reports stale paths without writing or creating a backup", async ({
  onTestFinished,
}) => {
  const { sandbox, path, planUpdate, request } = await setup(onTestFinished);
  const plan = await planUpdate();
  await writeFile(path, "external edit\n");
  const error = await expectError(
    await request(apiRoutes.applyPlan, plan.id),
    409,
    "PLAN_STALE",
  );
  expect(error.details).toEqual({ paths: [path] });
  expect(await sandbox.read(settings)).toBe("external edit\n");
  const backups = await request(apiRoutes.listBackups);
  expect(apiRoutes.listBackups.response.parse(await backups.json())).toEqual(
    [],
  );
});

it("distinguishes expired plans from missing plans and backups", async ({
  onTestFinished,
}) => {
  let time = Date.now();
  const { sandbox, planUpdate, request } = await setup(
    onTestFinished,
    createPlanStore({ now: () => time, ttlMs: 1_000 }),
  );
  const plan = await planUpdate();
  time += 1_000;
  for (const route of [apiRoutes.getPlan, apiRoutes.applyPlan]) {
    await expectError(await request(route, "missing"), 404, "NOT_FOUND");
    await expectError(await request(route, plan.id), 410, "PLAN_EXPIRED");
  }
  for (const route of [apiRoutes.getBackup, apiRoutes.planBackupRestore]) {
    await expectError(await request(route, "missing"), 404, "NOT_FOUND");
  }
  expect(await sandbox.read(settings)).toBe(original);
});

it("allows only one successful apply even when requests overlap", async ({
  onTestFinished,
}) => {
  const { sandbox, planUpdate, request } = await setup(onTestFinished);
  const plan = await planUpdate();
  const [first, second] = await Promise.all([
    request(apiRoutes.applyPlan, plan.id),
    request(apiRoutes.applyPlan, plan.id),
  ]);
  expect(first.status).toBe(200);
  apiRoutes.applyPlan.response.parse(await first.json());
  await expectError(second, 409, "CONFLICT");
  await expectError(
    await request(apiRoutes.applyPlan, plan.id),
    409,
    "CONFLICT",
  );
  expect(await sandbox.read(settings)).toBe(updated);
});

it("redacts pattern and registry secrets while preserving the original data for apply", async ({
  onTestFinished,
}) => {
  const patternSecret = `sk-test-${"FAKE".repeat(6)}`;
  const registrySecret = "fixture words with spaces";
  const registryFile = ".agent-hub/registry.json";
  const registry = JSON.stringify({
    version: 1,
    skills: {},
    mcpServers: {
      fixture: {
        name: "fixture",
        targets: {},
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        transport: {
          type: "stdio",
          command: "fixture",
          args: [],
          env: { API_KEY: registrySecret },
        },
      },
    },
  });
  const input = `old: ${patternSecret}\nknown: ${registrySecret}\n`;
  const output = `new: ${patternSecret}\nknown: ${registrySecret}\n`;
  const { sandbox, planUpdate, request } = await setup(
    onTestFinished,
    createPlanStore(),
    { [settings]: input, [registryFile]: registry },
  );
  const plan = await planUpdate(output);

  async function redacted(response: Response): Promise<unknown> {
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).not.toContain(patternSecret);
    expect(body).not.toContain(registrySecret);
    return JSON.parse(body);
  }

  const preview = apiRoutes.getPlan.response.parse(
    await redacted(await request(apiRoutes.getPlan, plan.id)),
  );
  expect(preview.changes[0]).toMatchObject({
    before: "old: ••••\nknown: ••••\n",
    after: "new: ••••\nknown: ••••\n",
    diff: expect.stringContaining("-old: ••••\n+new: ••••"),
  });
  const result = apiRoutes.applyPlan.response.parse(
    await redacted(await request(apiRoutes.applyPlan, plan.id)),
  );
  expect(await sandbox.read(settings)).toBe(output);

  apiRoutes.getBackup.response.parse(
    await redacted(await request(apiRoutes.getBackup, result.backupId)),
  );
  apiRoutes.listBackups.response.parse(
    await redacted(await request(apiRoutes.listBackups)),
  );
  const restore = apiRoutes.planBackupRestore.response.parse(
    await redacted(await request(apiRoutes.planBackupRestore, result.backupId)),
  );
  expect(restore.changes[0]).toMatchObject({
    diff: expect.stringContaining("+old: ••••"),
  });
  expect(restore.changes[0]).not.toHaveProperty("after");
  apiRoutes.getPlan.response.parse(
    await redacted(await request(apiRoutes.getPlan, restore.id)),
  );
  apiRoutes.applyPlan.response.parse(
    await redacted(await request(apiRoutes.applyPlan, restore.id)),
  );
  expect(await sandbox.read(settings)).toBe(input);
});

it("exposes registry changes as a diff and masks secrets from both registry versions", async ({
  onTestFinished,
}) => {
  const registryFile = ".agent-hub/registry.json";
  const oldSecret = "old fixture phrase";
  const newSecret = "new fixture phrase";
  function registryText(secret: string, command: string) {
    return JSON.stringify({
      version: 1,
      skills: {},
      mcpServers: {
        fixture: {
          name: "fixture",
          targets: {},
          createdAt: "2026-11-30T12:00:00Z",
          updatedAt: "2026-11-30T12:00:00Z",
          transport: {
            type: "stdio",
            command,
            args: [],
            env: { API_KEY: secret },
          },
        },
      },
    });
  }
  const store = createPlanStore();
  const { sandbox, environment, guard, request } = await setup(
    onTestFinished,
    store,
    { [registryFile]: registryText(oldSecret, "original") },
  );
  const fs = createPlanningFs(environment, guard);
  fs.writeText(
    join(sandbox.home, registryFile),
    registryText(newSecret, "updated"),
  );
  const plan = store.create({
    operations: [{ kind: "mcp.upsert", summary: "Update fixture" }],
    changes: await fs.changes(),
    diagnostics: [],
  });
  const response = await request(apiRoutes.getPlan, plan.id);
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).not.toContain(oldSecret);
  expect(body).not.toContain(newSecret);
  const [change] = apiRoutes.getPlan.response.parse(JSON.parse(body)).changes;
  expect(change).toMatchObject({ diff: expect.stringContaining("••••") });
  expect(change).not.toHaveProperty("before");
  expect(change).not.toHaveProperty("after");
});

it("checks Host and token before reaching plan and backup handlers", async ({
  onTestFinished,
}) => {
  const { request } = await setup(onTestFinished);
  for (const route of [
    apiRoutes.getPlan,
    apiRoutes.applyPlan,
    apiRoutes.listBackups,
    apiRoutes.getBackup,
    apiRoutes.planBackupRestore,
  ]) {
    await expectError(
      await request(route, "fixture", { Host: host }),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await request(route, "fixture", { ...headers, Host: "foreign.example" }),
      403,
      "PATH_FORBIDDEN",
    );
    if (route.method === "POST") {
      await expectError(
        await request(route, "fixture", {
          ...headers,
          Origin: "https://foreign.example",
        }),
        403,
        "PATH_FORBIDDEN",
      );
    }
  }
});
