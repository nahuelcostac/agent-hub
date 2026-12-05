import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  API_TOKEN_HEADER,
  apiErrorSchema,
  apiRoutes,
} from "@agent-hub/contracts";
import { createEnvironment, createSourceStaging } from "@agent-hub/core";
import { createSandbox, populatedHome } from "@agent-hub/testkit";
import { expect, it } from "vitest";
import { createApp } from "../app.js";
import { createServerServices } from "../services.js";

const port = 4519;
const token = "test-token";
const headers = { Host: `127.0.0.1:${port}`, [API_TOKEN_HEADER]: token };
const name = "api-route-skill";
const skillMd = `---\nname: ${name}\ndescription: Used in the API test.\n---\n# Sample skill\n`;
const fixtureSecrets = Object.values(populatedHome.files).flatMap((file) =>
  typeof file === "string" ? (file.match(/sk-test-FAKE\d+/g) ?? []) : [],
);
type Route = Pick<
  (typeof apiRoutes)[keyof typeof apiRoutes],
  "path" | "method"
>;

async function setup(onTestFinished: (cleanup: () => Promise<void>) => void) {
  const sandbox = await createSandbox({
    ...populatedHome,
    files: {
      ...populatedHome.files,
      [`sources/${name}/SKILL.md`]: skillMd,
      ...Object.fromEntries(
        Array.from({ length: 205 }, (_, i) => [
          `.claude/skills/commit-helper/references/item-${i}.md`,
          "Reference content\n",
        ]),
      ),
    },
  });
  const staging = createSourceStaging();
  onTestFinished(sandbox.cleanup);
  onTestFinished(staging.dispose);
  const environment = createEnvironment({
    home: sandbox.home,
    env: sandbox.envVars,
  });
  const services = createServerServices(environment, { staging });
  const app = createApp({ services, token, port });

  function request(
    route: Route,
    { param = "", body }: { param?: string; body?: unknown } = {},
    requestHeaders: Record<string, string> = headers,
  ) {
    return app.request(route.path.replace(/:(name|id)\b/, param), {
      method: route.method,
      headers: { ...requestHeaders, "Content-Type": "application/json" },
      body: route.method === "POST" ? JSON.stringify(body) : undefined,
    });
  }

  async function responseData<T>(
    route: Route & { response: { parse(input: unknown): T } },
    options?: Parameters<typeof request>[1],
  ) {
    const response = await request(route, options);
    const payload = await response.text();
    expect(response.status, route.path).toBe(200);
    for (const secret of fixtureSecrets) {
      expect(payload).not.toContain(secret);
    }
    return route.response.parse(JSON.parse(payload));
  }

  return { request, responseData, sandbox };
}

it("detects both harnesses and returns a capped skill detail", async ({
  onTestFinished,
}) => {
  const { responseData, request } = await setup(onTestFinished);
  const harnesses = await responseData(apiRoutes.listHarnesses);
  expect(harnesses.map(({ id, installed }) => [id, installed])).toEqual([
    ["claude-code", true],
    ["codex", true],
  ]);
  expect(await responseData(apiRoutes.refreshHarnesses)).toEqual(harnesses);
  expect(await responseData(apiRoutes.listSkills)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "commit-helper" }),
    ]),
  );
  const detail = await responseData(apiRoutes.getSkill, {
    param: "commit-helper",
  });
  expect(detail.files).toHaveLength(200);
  expect(detail.files).toContain("SKILL.md");
  expect(detail.skillMd).toContain("name: commit-helper");
  const missing = await request(apiRoutes.getSkill, { param: "missing" });
  expect(missing.status).toBe(404);
  expect(apiErrorSchema.parse(await missing.json()).error.code).toBe(
    "NOT_FOUND",
  );
});

it("inspects, installs, toggles, assigns and uninstalls through the shared plan store", async ({
  onTestFinished,
}) => {
  const { responseData, sandbox } = await setup(onTestFinished);
  const { sourceId, skills } = await responseData(
    apiRoutes.inspectSkillSource,
    {
      body: { source: { kind: "local", path: `~/sources/${name}` } },
    },
  );
  expect(skills.map((skill) => skill.name)).toEqual([name]);
  const install = await responseData(apiRoutes.planSkillInstall, {
    body: { sourceId, skills: [name], harnesses: ["codex"] },
  });
  expect(install.changes.some((change) => change.diff)).toBe(true);
  expect(await responseData(apiRoutes.getPlan, { param: install.id })).toEqual(
    install,
  );

  const list = () => responseData(apiRoutes.listSkills);
  const apply = (id: string) =>
    responseData(apiRoutes.applyPlan, { param: id });
  const detail = () => responseData(apiRoutes.getSkill, { param: name });
  expect((await list()).some((skill) => skill.name === name)).toBe(false);
  await apply(install.id);
  expect(await list()).toContainEqual(
    expect.objectContaining({
      name,
      managed: true,
      harnesses: expect.objectContaining({
        codex: expect.objectContaining({ state: "enabled" }),
      }),
    }),
  );
  expect((await detail()).skillMd).toBe(skillMd);

  const configPath = ".codex/config.toml";
  const originalConfig = await sandbox.read(configPath);
  expect(fixtureSecrets.some((secret) => originalConfig.includes(secret))).toBe(
    true,
  );
  for (const enabled of [false, true]) {
    const toggle = await responseData(apiRoutes.planSkillToggle, {
      body: { name, harnessId: "codex", enabled },
    });
    expect(toggle.changes[0]?.diff).toContain("enabled = false");
    await apply(toggle.id);
    expect((await detail()).harnesses.codex?.state).toBe(
      enabled ? "enabled" : "disabled",
    );
  }
  expect(await sandbox.read(configPath)).toBe(originalConfig);

  const assign = await responseData(apiRoutes.planSkillAssign, {
    body: { name, harnessId: "claude-code", installed: true },
  });
  await apply(assign.id);
  expect((await detail()).harnesses["claude-code"]?.state).toBe("enabled");

  const uninstall = await responseData(apiRoutes.planSkillUninstall, {
    body: { name },
  });
  await apply(uninstall.id);
  expect((await list()).some((skill) => skill.name === name)).toBe(false);
});

it("validates POST bodies for skill routes", async ({ onTestFinished }) => {
  const { request } = await setup(onTestFinished);
  for (const route of [
    apiRoutes.inspectSkillSource,
    apiRoutes.planSkillInstall,
    apiRoutes.planSkillToggle,
    apiRoutes.planSkillAssign,
    apiRoutes.planSkillUninstall,
    apiRoutes.planSkillUpdate,
  ]) {
    const response = await request(route, { body: {} });
    expect(response.status, route.path).toBe(400);
    expect(apiErrorSchema.parse(await response.json()).error.code).toBe(
      "VALIDATION",
    );
  }
});

it("lists updates and applies a local copy update through the shared plan store", async ({
  onTestFinished,
}) => {
  const { request, responseData, sandbox } = await setup(onTestFinished);
  const list = () => responseData(apiRoutes.listSkillUpdates);
  const apply = (id: string) =>
    responseData(apiRoutes.applyPlan, { param: id });
  const { sourceId } = await responseData(apiRoutes.inspectSkillSource, {
    body: { source: { kind: "local", path: "~/sources" } },
  });
  const install = await responseData(apiRoutes.planSkillInstall, {
    body: { sourceId, skills: [name], harnesses: ["codex"], mode: "copy" },
  });
  await apply(install.id);
  expect(await list()).toContainEqual(
    expect.objectContaining({ name, updateAvailable: false, diagnostics: [] }),
  );

  const updatedMd = skillMd.replace("# Sample skill", "# Updated skill");
  await writeFile(join(sandbox.home, "sources", name, "SKILL.md"), updatedMd);
  expect(await list()).toContainEqual(
    expect.objectContaining({ name, updateAvailable: true, diagnostics: [] }),
  );
  const update = await responseData(apiRoutes.planSkillUpdate, {
    body: { names: [name] },
  });
  expect(update.blocking).toBe(false);
  expect(update.changes.map(({ kind }) => kind)).toEqual([
    "copy-dir",
    "modify",
  ]);
  expect(await responseData(apiRoutes.getPlan, { param: update.id })).toEqual(
    update,
  );
  const detail = () => responseData(apiRoutes.getSkill, { param: name });
  expect((await detail()).skillMd).toBe(skillMd);
  const concurrentUpdate = await responseData(apiRoutes.planSkillUpdate, {
    body: { names: [name] },
  });
  await apply(update.id);
  const stale = await request(apiRoutes.applyPlan, {
    param: concurrentUpdate.id,
  });
  expect(stale.status).toBe(409);
  expect(apiErrorSchema.parse(await stale.json()).error.code).toBe(
    "PLAN_STALE",
  );
  expect((await detail()).skillMd).toBe(updatedMd);
  expect(await list()).toContainEqual(
    expect.objectContaining({ name, updateAvailable: false, diagnostics: [] }),
  );
});

it("requires a valid Host and token on the new routes", async ({
  onTestFinished,
}) => {
  const { request } = await setup(onTestFinished);
  const invalidHost = await request(
    apiRoutes.listHarnesses,
    {},
    {
      ...headers,
      Host: "example.com",
    },
  );
  const missingToken = await request(
    apiRoutes.listSkills,
    {},
    {
      Host: headers.Host,
    },
  );
  expect(invalidHost.status).toBe(403);
  expect(apiErrorSchema.parse(await invalidHost.json()).error.code).toBe(
    "PATH_FORBIDDEN",
  );
  expect(missingToken.status).toBe(401);
  expect(apiErrorSchema.parse(await missingToken.json()).error.code).toBe(
    "UNAUTHORIZED",
  );
});
