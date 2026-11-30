import { deepStrictEqual } from "node:assert/strict";
import { join } from "node:path";
import {
  type Diagnostic,
  harnessInfoSchema,
  type McpServer,
  type McpTransport,
} from "@agent-hub/contracts";
import { describe, expect, test } from "vitest";
import {
  type AdapterContext,
  createAdapterContext,
  type HarnessAdapter,
} from "../adapters/index.js";
import { createEnvironment, createPathGuard } from "../environment/index.js";
import {
  createContractSandbox,
  type SandboxFixture,
  snapshotDisk,
} from "./sandbox.js";

type AdapterFactory = () => HarnessAdapter;
type ContractFixtures = {
  emptyHome: SandboxFixture;
  populatedHome: SandboxFixture;
};

const skillName = "contract-suite-skill";
const sourceRelativePath = `contract-suite-source/${skillName}`;

const sampleTransports = {
  stdio: {
    type: "stdio",
    command: "example-mcp",
    args: ["--stdio"],
    env: { LOG_LEVEL: "info" },
  },
  http: {
    type: "http",
    url: "https://example.test/mcp",
    headers: {},
  },
} satisfies Record<string, McpTransport>;

async function inSandbox(
  makeAdapter: AdapterFactory,
  fixture: SandboxFixture,
  check: (adapter: HarnessAdapter, ctx: AdapterContext) => Promise<void>,
): Promise<void> {
  const box = await createContractSandbox(fixture);
  try {
    const before = await snapshotDisk(box.home);
    const env = createEnvironment({ home: box.home, env: box.envVars });
    const adapter = makeAdapter();
    const ctx = createAdapterContext(env, adapter);
    const guard = createPathGuard({
      writableRoots: ctx.paths.writableRoots,
      neverTouch: ctx.paths.neverTouch,
      sandboxRoot: env.homeDir,
    });

    try {
      await check(adapter, ctx);
      for (const change of await ctx.fs.changes())
        guard.assertWritable(change.path);
    } finally {
      deepStrictEqual(
        await snapshotDisk(box.home),
        before,
        "Adapter changed the sandbox on disk",
      );
    }
  } finally {
    await box.cleanup();
  }
}

function expectNoErrors(diagnostics: Diagnostic[]): void {
  expect(
    diagnostics.filter((diagnostic) => diagnostic.severity === "error"),
  ).toEqual([]);
}

function withSkillSource(fixture: SandboxFixture): SandboxFixture {
  return {
    ...fixture,
    files: {
      ...fixture.files,
      [`${sourceRelativePath}/SKILL.md`]: `---\nname: ${skillName}\ndescription: Adapter contract fixture\n---\n`,
    },
  };
}

export async function checkSkillInstall(
  makeAdapter: AdapterFactory,
  fixture: SandboxFixture,
): Promise<void> {
  await inSandbox(
    makeAdapter,
    withSkillSource(fixture),
    async (adapter, ctx) => {
      const targetDir = join(ctx.env.homeDir, sourceRelativePath);
      expectNoErrors(
        await adapter.skills.planInstall(ctx, { name: skillName, targetDir }),
      );
      const installed = (await adapter.skills.list(ctx)).find(
        ({ name }) => name === skillName,
      );
      expect(installed).toMatchObject({
        state: "enabled",
        isSymlink: true,
        realDir: targetDir,
      });
      expect(
        (await ctx.fs.changes()).some(({ kind }) => kind === "symlink"),
      ).toBe(true);

      expectNoErrors(await adapter.skills.planUninstall(ctx, skillName));
      expect(
        (await adapter.skills.list(ctx)).some(({ name }) => name === skillName),
      ).toBe(false);
    },
  );
}

export function runAdapterContractSuite(
  makeAdapter: AdapterFactory,
  fixtures: ContractFixtures,
): void {
  const { id, capabilities } = makeAdapter();
  describe(`${id} adapter contract`, () => {
    test("detects the harness on an empty HOME", async () => {
      await inSandbox(makeAdapter, fixtures.emptyHome, async (adapter, ctx) => {
        const info = harnessInfoSchema.parse(await adapter.detect(ctx.env));
        expect(info.id).toBe(adapter.id);
        expect(await ctx.fs.changes()).toEqual([]);
      });
    });

    test("lists no skills or MCP servers on an empty HOME", async () => {
      await inSandbox(makeAdapter, fixtures.emptyHome, async (adapter, ctx) => {
        expect(await adapter.skills.list(ctx)).toEqual([]);
        expect(await adapter.mcp.list(ctx)).toEqual([]);
        expect(await ctx.fs.changes()).toEqual([]);
      });
    });

    test.skipIf(!capabilities.skills.install)(
      "plans installation and removal inside its writable roots, excluding protected paths",
      async () => checkSkillInstall(makeAdapter, fixtures.populatedHome),
    );

    test.skipIf(!capabilities.skills.toggle)(
      "toggles a skill idempotently",
      async () => {
        await inSandbox(
          makeAdapter,
          fixtures.populatedHome,
          async (adapter, ctx) => {
            const skill = (await adapter.skills.list(ctx)).find(
              ({ readOnly, state }) => !readOnly && state === "enabled",
            );
            expect(
              skill,
              "The populated fixture needs an enabled, writable skill",
            ).toBeDefined();
            if (!skill) return;
            const findSkill = async () =>
              (await adapter.skills.list(ctx)).find(
                ({ name }) => name === skill.name,
              );
            for (const enabled of [false, true]) {
              expectNoErrors(
                await adapter.skills.planSetEnabled(ctx, skill.name, enabled),
              );
              expect(await findSkill()).toMatchObject({
                state: enabled ? "enabled" : "disabled",
              });
              const once = await ctx.fs.changes();

              expectNoErrors(
                await adapter.skills.planSetEnabled(ctx, skill.name, enabled),
              );
              expect(await ctx.fs.changes()).toEqual(once);
            }
          },
        );
      },
    );

    for (const transport of Object.values(sampleTransports)) {
      test.skipIf(!capabilities.mcp.transports.includes(transport.type))(
        `round-trips a ${transport.type} MCP server through a fresh planning view`,
        async () => {
          await inSandbox(
            makeAdapter,
            fixtures.emptyHome,
            async (adapter, ctx) => {
              const server: McpServer = {
                name: "contract-suite-mcp",
                transport,
              };
              expectNoErrors(
                await adapter.mcp.planUpsert(ctx, server, { enabled: true }),
              );
              const changes = await ctx.fs.changes();
              expect(changes).not.toHaveLength(0);

              const freshAdapter = makeAdapter();
              const freshCtx = createAdapterContext(
                ctx.env,
                freshAdapter,
                ctx.fs,
              );
              const entries = await freshAdapter.mcp.list(freshCtx);
              expect(entries).toHaveLength(1);
              expect(entries[0]).toMatchObject({
                harnessId: adapter.id,
                name: server.name,
                enabled: true,
              });
              expect(entries[0].server).toEqual(server);
              expect(await freshCtx.fs.changes()).toEqual(changes);
            },
          );
        },
      );
    }

    const transport = Object.values(sampleTransports).find(({ type }) =>
      capabilities.mcp.transports.includes(type),
    );
    test.skipIf(!transport)(
      "removes one MCP server and preserves all other entries",
      async () => {
        if (!transport) return;
        await inSandbox(
          makeAdapter,
          fixtures.populatedHome,
          async (adapter, ctx) => {
            const name = "contract-suite-mcp";
            const peer = "contract-suite-peer";
            for (const serverName of [name, peer]) {
              expectNoErrors(
                await adapter.mcp.planUpsert(
                  ctx,
                  { name: serverName, transport },
                  { enabled: true },
                ),
              );
            }

            if (adapter.capabilities.mcp.disableInPlace) {
              expectNoErrors(
                await adapter.mcp.planSetEnabled(ctx, name, false),
              );
              expect(
                (await adapter.mcp.list(ctx)).find(
                  (entry) => entry.name === name,
                )?.enabled,
              ).toBe(false);
            }
            const byName = async () =>
              new Map(
                (await adapter.mcp.list(ctx)).map((entry) => [
                  entry.name,
                  entry,
                ]),
              );
            const expected = await byName();
            expect(expected.has(peer)).toBe(true);
            expect(expected.delete(name)).toBe(true);

            expectNoErrors(await adapter.mcp.planRemove(ctx, name));
            expect(await byName()).toEqual(expected);
          },
        );
      },
    );
  });
}
