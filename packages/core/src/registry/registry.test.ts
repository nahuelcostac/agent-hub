import { mkdir } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { contentHash } from "@agent-hub/config-io";
import {
  AgentHubError,
  type ManagedMcpServer,
  type ManagedSkill,
} from "@agent-hub/contracts";
import { afterEach, describe, expect, test } from "vitest";
import { createEnvironment, createPathGuard } from "../environment/index.js";
import { createMemoryPlanningFs, createPlanningFs } from "../planning/index.js";
import {
  createRegistry,
  REGISTRY_DIR_MODE,
  REGISTRY_FILE_MODE,
  REGISTRY_VERSION,
  type RegistryData,
} from "./index.js";

// The testkit package is compiled independently of core in the root build.
const testkitPackage = "@agent-hub/testkit";
const { createSandbox } = (await import(testkitPackage)) as {
  createSandbox(fixture?: {
    name: string;
    files: Record<string, string | { symlink: string }>;
  }): Promise<{
    home: string;
    envVars: Record<string, string>;
    tree(): Promise<string[]>;
    read(path: string): Promise<string>;
    cleanup(): Promise<void>;
  }>;
};

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function makeSandbox(files: Record<string, string> = {}) {
  const box = await createSandbox({ name: "registry", files });
  cleanups.push(box.cleanup);
  return box;
}

function isUnderDir(parent: string, target: string): boolean {
  const rel = relative(parent, target);
  return (
    rel !== "" &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

function makeSkill(
  name: string,
  overrides: Partial<ManagedSkill> = {},
): ManagedSkill {
  return {
    name,
    manifest: {
      name,
      description: `Description for ${name}`,
      frontmatter: {
        zeta: true,
        alpha: "first",
        nested: { b: 2, a: 1 },
      },
    },
    source: {
      kind: "github",
      repo: "example-org/agent-skills",
      ref: "main",
      subpath: `skills/${name}`,
      commit: "0123456789abcdef0123456789abcdef01234567",
      url: `https://github.com/example-org/agent-skills/tree/main/skills/${name}`,
    },
    storePath: `/virtual/.agent-hub/skills/${name}`,
    contentHash: "a".repeat(64),
    installedAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T11:00:00.000Z",
    ...overrides,
  };
}

function makeMcpServer(
  name: string,
  overrides: Partial<ManagedMcpServer> = {},
): ManagedMcpServer {
  return {
    name,
    description: `MCP server ${name}`,
    transport: {
      type: "stdio",
      command: "npx",
      args: ["-y", "@example/mcp", "--flag"],
      env: {
        Z_VAR: { fromEnv: "EXAMPLE_TOKEN" },
        A_VAR: "plain-value",
      },
      cwd: "/virtual/workspace",
    },
    targets: {
      codex: { enabled: false },
      "claude-code": { enabled: true },
    },
    createdAt: "2026-11-30T10:00:00.000Z",
    updatedAt: "2026-11-30T12:00:00.000Z",
    ...overrides,
  };
}

describe("createRegistry", () => {
  test("derives registry path from env.agentHubHome and returns empty data when missing", async () => {
    const env = createEnvironment({
      home: "/virtual/home",
      env: { AGENT_HUB_HOME: "/virtual/home/custom-hub" },
    });
    const registry = createRegistry(env);
    const fs = createMemoryPlanningFs({});

    expect(registry.path).toBe("/virtual/home/custom-hub/registry.json");
    expect(REGISTRY_VERSION).toBe(1);
    expect(REGISTRY_FILE_MODE).toBe(0o600);
    expect(REGISTRY_DIR_MODE).toBe(0o700);

    const first = await registry.read(fs);
    const second = await registry.read(fs);

    expect(first).toEqual({ version: 1, skills: {}, mcpServers: {} });
    expect(first).not.toBe(second);
    expect(first.skills).not.toBe(second.skills);
    expect(await fs.changes()).toEqual([]);
  });

  test("round-trips skills and MCP servers with deterministic 2-space JSON and trailing newline", async () => {
    const env = createEnvironment({ home: "/virtual/home", env: {} });
    const registry = createRegistry(env);
    const fsA = createMemoryPlanningFs({});
    const fsB = createMemoryPlanningFs({});

    const httpServer = makeMcpServer("linear", {
      transport: {
        type: "http",
        url: "https://mcp.example.com/v1",
        headers: {
          "X-Zebra": "1",
          "X-Alpha": { fromEnv: "LINEAR_KEY" },
        },
        bearerTokenEnvVar: "LINEAR_OAUTH",
      },
    });
    const localSkill = makeSkill("alpha-skill", {
      source: { kind: "local", path: "/virtual/local/alpha", mode: "copy" },
    });
    const gitSkill = makeSkill("zeta-skill");

    const dataA: RegistryData = {
      version: 1,
      skills: {
        "zeta-skill": gitSkill,
        "alpha-skill": localSkill,
      },
      mcpServers: {
        linear: httpServer,
        filesystem: makeMcpServer("filesystem"),
      },
    };

    const dataB: RegistryData = {
      version: 1,
      skills: {
        "alpha-skill": {
          ...localSkill,
          manifest: {
            ...localSkill.manifest,
            frontmatter: {
              nested: { a: 1, b: 2 },
              alpha: "first",
              zeta: true,
            },
          },
        },
        "zeta-skill": gitSkill,
      },
      mcpServers: {
        filesystem: makeMcpServer("filesystem", {
          targets: {
            "claude-code": { enabled: true },
            codex: { enabled: false },
          },
        }),
        linear: {
          ...httpServer,
          transport: {
            type: "http",
            url: "https://mcp.example.com/v1",
            bearerTokenEnvVar: "LINEAR_OAUTH",
            headers: {
              "X-Alpha": { fromEnv: "LINEAR_KEY" },
              "X-Zebra": "1",
            },
          },
        },
      },
    };

    registry.write(fsA, dataA);
    registry.write(fsB, dataB);

    const textA = await fsA.readText(registry.path);
    const textB = await fsB.readText(registry.path);
    expect(textA).not.toBeNull();
    expect(textA).toBe(textB);
    expect(textA?.endsWith("\n")).toBe(true);
    expect(textA?.startsWith('{\n  "version": 1,\n  "skills": {\n')).toBe(true);

    const readBack = await registry.read(fsA);
    expect(readBack).toEqual(dataA);

    const changes = await fsA.changes();
    expect(changes).toEqual([
      {
        path: registry.path,
        kind: "create",
        beforeHash: null,
        before: null,
        after: textA,
      },
    ]);

    // Writing identical data against an already-canonical file produces no changes.
    const fsNoop = createMemoryPlanningFs({
      [registry.path]: textA ?? "",
    });
    registry.write(fsNoop, dataB);
    expect(await fsNoop.changes()).toEqual([]);
  });

  test("rejects newer registry versions with VALIDATION error and never overwrites", async () => {
    const env = createEnvironment({ home: "/virtual/home", env: {} });
    const registry = createRegistry(env);
    const futureJson = `${JSON.stringify({ version: 2, skills: {}, mcpServers: {} }, null, 2)}\n`;
    const fs = createMemoryPlanningFs({ [registry.path]: futureJson });

    let caught: unknown;
    try {
      await registry.read(fs);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AgentHubError);
    const hubError = caught as AgentHubError;
    expect(hubError.code).toBe("VALIDATION");
    expect(hubError.message).toContain("version 2");
    expect(hubError.message).toContain("supported version 1");
    expect(hubError.diagnostics).toEqual([
      expect.objectContaining({
        code: "REGISTRY_VERSION_UNSUPPORTED",
        severity: "error",
        path: registry.path,
        field: "version",
      }),
    ]);
    expect(await fs.changes()).toEqual([]);
    expect(await fs.readText(registry.path)).toBe(futureJson);
  });

  test("reports diagnostics on corrupt JSON without leaking contents or overwriting", async () => {
    const env = createEnvironment({ home: "/virtual/home", env: {} });
    const registry = createRegistry(env);
    const secretMarker = "SUPER_SECRET_TOKEN_987654";
    const corrupt = `{ "version": 1, "secret": "${secretMarker}" `;
    const fs = createMemoryPlanningFs({ [registry.path]: corrupt });

    let caught: unknown;
    try {
      await registry.read(fs);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AgentHubError);
    const hubError = caught as AgentHubError;
    expect(hubError.code).toBe("VALIDATION");
    expect(hubError.message).not.toContain(secretMarker);
    expect(JSON.stringify(hubError.diagnostics)).not.toContain(secretMarker);
    expect(hubError.diagnostics).toEqual([
      expect.objectContaining({
        code: "REGISTRY_CORRUPT",
        severity: "error",
        path: registry.path,
      }),
    ]);
    expect(await fs.changes()).toEqual([]);
    expect(await fs.readText(registry.path)).toBe(corrupt);
  });

  test("rejects empty file and schema violations with structured diagnostics", async () => {
    const env = createEnvironment({ home: "/virtual/home", env: {} });
    const registry = createRegistry(env);

    const emptyFs = createMemoryPlanningFs({ [registry.path]: "   \n" });
    await expect(registry.read(emptyFs)).rejects.toMatchObject({
      code: "VALIDATION",
      diagnostics: [
        expect.objectContaining({
          code: "REGISTRY_CORRUPT",
          path: registry.path,
        }),
      ],
    });
    expect(await emptyFs.changes()).toEqual([]);

    const badRootFs = createMemoryPlanningFs({ [registry.path]: "[]" });
    await expect(registry.read(badRootFs)).rejects.toMatchObject({
      code: "VALIDATION",
      diagnostics: [
        expect.objectContaining({
          code: "REGISTRY_INVALID",
          path: registry.path,
        }),
      ],
    });

    const badVersionFs = createMemoryPlanningFs({
      [registry.path]: JSON.stringify({
        version: 0,
        skills: {},
        mcpServers: {},
      }),
    });
    await expect(registry.read(badVersionFs)).rejects.toMatchObject({
      code: "VALIDATION",
      diagnostics: [
        expect.objectContaining({
          code: "REGISTRY_INVALID",
          field: "version",
        }),
      ],
    });

    const badEntries = {
      version: 1,
      skills: {
        "../escape": makeSkill("valid-name"),
        "alpha-skill": makeSkill("wrong-name"),
      },
      mcpServers: {
        github: makeMcpServer("other-name"),
        broken: { name: "broken", transport: { type: "stdio" } },
      },
    };
    const badEntriesFs = createMemoryPlanningFs({
      [registry.path]: JSON.stringify(badEntries),
    });

    let caught: unknown;
    try {
      await registry.read(badEntriesFs);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AgentHubError);
    const hubError = caught as AgentHubError;
    expect(hubError.code).toBe("VALIDATION");
    expect(hubError.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "SKILL_NAME_INVALID",
          field: "skills.../escape",
        }),
        expect.objectContaining({
          code: "REGISTRY_INVALID",
          field: "skills.alpha-skill.name",
        }),
        expect.objectContaining({
          code: "REGISTRY_INVALID",
          field: "mcpServers.github.name",
        }),
        expect.objectContaining({
          code: "REGISTRY_INVALID",
          path: registry.path,
        }),
      ]),
    );
    expect(await badEntriesFs.changes()).toEqual([]);
  });

  test("validates data on write and does not stage invalid changes", async () => {
    const env = createEnvironment({ home: "/virtual/home", env: {} });
    const registry = createRegistry(env);
    const fs = createMemoryPlanningFs({});

    const invalid = {
      version: 1,
      skills: {
        "../bad": makeSkill("valid"),
      },
      mcpServers: {},
    } as RegistryData;

    expect(() => registry.write(fs, invalid)).toThrow(
      expect.objectContaining({ code: "VALIDATION" }),
    );
    expect(await fs.changes()).toEqual([]);
  });

  test("plans registry changes strictly under agentHubHome in a sandbox without mutating disk", async () => {
    const initial: RegistryData = {
      version: 1,
      skills: {},
      mcpServers: {},
    };
    const initialText = `${JSON.stringify(initial, null, 2)}\n`;
    const box = await makeSandbox({
      ".agent-hub/registry.json": initialText,
    });
    const env = createEnvironment({ home: box.home, env: box.envVars });
    const guard = createPathGuard({
      writableRoots: [env.agentHubHome],
      neverTouch: [],
      sandboxRoot: env.homeDir,
    });
    const fs = createPlanningFs(env, guard);
    const registry = createRegistry(env);

    expect(await registry.read(fs)).toEqual(initial);

    const updated: RegistryData = {
      version: 1,
      skills: {
        "code-review": makeSkill("code-review", {
          storePath: join(env.agentHubHome, "skills", "code-review"),
        }),
      },
      mcpServers: {
        filesystem: makeMcpServer("filesystem"),
      },
    };
    registry.write(fs, updated);

    expect(await registry.read(fs)).toEqual(updated);

    const changes = await fs.changes();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      path: registry.path,
      kind: "modify",
      beforeHash: contentHash(initialText),
      before: initialText,
    });
    expect(isUnderDir(env.agentHubHome, changes[0].path)).toBe(true);
    // Disk remains unchanged until ApplyEngine runs.
    expect(await box.read(".agent-hub/registry.json")).toBe(initialText);
  });

  test("rejects when registry.json path exists on disk as a directory", async () => {
    const box = await makeSandbox();
    await mkdir(join(box.home, ".agent-hub", "registry.json"), {
      recursive: true,
    });
    const env = createEnvironment({ home: box.home, env: box.envVars });
    const guard = createPathGuard({
      writableRoots: [env.agentHubHome],
      neverTouch: [],
      sandboxRoot: env.homeDir,
    });
    const fs = createPlanningFs(env, guard);
    const registry = createRegistry(env);

    await expect(registry.read(fs)).rejects.toMatchObject({
      code: "VALIDATION",
      diagnostics: [
        expect.objectContaining({
          code: "REGISTRY_INVALID",
          path: registry.path,
        }),
      ],
    });
  });
});
