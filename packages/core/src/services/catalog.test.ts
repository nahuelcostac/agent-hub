import { join } from "node:path";
import { parseJsonStrict, parseToml } from "@agent-hub/config-io";
import {
  AgentHubError,
  type HarnessCapabilities,
  type HarnessId,
  type HarnessInfo,
  harnessesResponseSchema,
  type McpPresence,
  type McpServer,
  mcpServerSchema,
  mcpServersResponseSchema,
  type SkillManifest,
  type SkillPresence,
  skillDetailResponseSchema,
  skillsResponseSchema,
} from "@agent-hub/contracts";
import { createSandbox, fakeBinaries, fixtures } from "@agent-hub/testkit";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AdapterContext,
  createAdapterRegistry,
  type HarnessAdapter,
} from "../adapters/index.js";
import { createEnvironment, type Environment } from "../environment/index.js";
import {
  createRegistry,
  REGISTRY_VERSION,
  type RegistryData,
} from "../registry/index.js";
import { createFakeHarnessAdapter } from "../testing/fake-harness.js";
import { snapshotDisk } from "../testing/sandbox.js";
import { createCatalogService } from "./catalog.js";

function parseSimpleFrontmatter(text: string): SkillManifest | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match?.[1]) return undefined;
  const frontmatter: Record<string, unknown> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.+)$/.exec(line.trim());
    if (kv?.[1] && kv[2]) {
      frontmatter[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
    }
  }
  const name =
    typeof frontmatter.name === "string" ? frontmatter.name : undefined;
  const description =
    typeof frontmatter.description === "string" ? frontmatter.description : "";
  if (!name) return undefined;
  return { name, description, frontmatter };
}

function normalizeHomePaths<T>(value: T, home: string): T {
  const text = JSON.stringify(value);
  return JSON.parse(text.replaceAll(home, "<HOME>")) as T;
}

interface CustomFakeAdapterOptions {
  id: HarnessId;
  displayName: string;
  configDirName: string;
  disableInPlace: boolean;
  extraReadOnlySkillsDir?: string;
  version?: string;
  onListSkills?: (ctx: AdapterContext) => Promise<SkillPresence[]>;
  onListMcp?: (ctx: AdapterContext) => Promise<McpPresence[]>;
  onDetect?: (env: Environment) => Promise<HarnessInfo>;
}

function createConfigurableFakeAdapter(
  opts: CustomFakeAdapterOptions,
): HarnessAdapter {
  const capabilities: HarnessCapabilities = {
    skills: { install: true, toggle: true },
    mcp: { transports: ["stdio", "http"], disableInPlace: opts.disableInPlace },
  };
  const docsUrl = `https://example.test/${opts.id}`;

  const adapter: HarnessAdapter = {
    id: opts.id,
    displayName: opts.displayName,
    docsUrl,
    verifiedAgainst: "test fixture",
    capabilities,
    resolvePaths(env) {
      const configRoot = join(env.homeDir, opts.configDirName);
      const extraSkillDirs = opts.extraReadOnlySkillsDir
        ? [
            {
              dir: join(env.homeDir, opts.extraReadOnlySkillsDir),
              readOnly: true,
            },
          ]
        : [];
      return {
        configRoot,
        skillsDir: join(configRoot, "skills"),
        extraSkillDirs,
        files: {
          settings: join(configRoot, "settings.json"),
          mcp: join(configRoot, "mcp.json"),
        },
        writableRoots: [configRoot],
        neverTouch: [join(configRoot, "credentials.json")],
      };
    },
    async detect(env) {
      if (opts.onDetect) return opts.onDetect(env);
      const paths = adapter.resolvePaths(env);
      const binaryPath = await env.which(opts.id);
      const installed = binaryPath !== null || opts.version !== undefined;
      return {
        id: opts.id,
        displayName: opts.displayName,
        installed,
        ...(binaryPath ? { binaryPath } : {}),
        ...(opts.version ? { version: opts.version } : {}),
        configRoot: paths.configRoot,
        files: paths.files,
        capabilities,
        docsUrl,
        diagnostics: [],
      };
    },
    skills: {
      async list(ctx) {
        if (opts.onListSkills) return opts.onListSkills(ctx);
        const settingsText = await ctx.fs.readText(ctx.paths.files.settings);
        const parsedSettings = settingsText
          ? parseJsonStrict(settingsText)
          : undefined;
        const disabledList =
          parsedSettings &&
          !("code" in parsedSettings) &&
          typeof parsedSettings.value === "object" &&
          parsedSettings.value !== null &&
          Array.isArray(
            (parsedSettings.value as { disabled?: unknown }).disabled,
          )
            ? (parsedSettings.value as { disabled: string[] }).disabled
            : [];
        const disabled = new Set(disabledList);

        const roots = [
          { dir: ctx.paths.skillsDir, readOnly: false },
          ...ctx.paths.extraSkillDirs,
        ];
        const presences: SkillPresence[] = [];
        for (const root of roots) {
          for (const name of await ctx.fs.readdir(root.dir)) {
            const dir = join(root.dir, name);
            const skillMdText = await ctx.fs.readText(join(dir, "SKILL.md"));
            if (skillMdText === null) continue;
            const stat = await ctx.fs.lstat(dir);
            presences.push({
              harnessId: opts.id,
              name,
              dir,
              realDir: (await ctx.fs.realpath(dir)) ?? dir,
              isSymlink: stat?.kind === "symlink",
              state: disabled.has(name) ? "disabled" : "enabled",
              readOnly: root.readOnly,
              manifest: parseSimpleFrontmatter(skillMdText),
              diagnostics: [],
            });
          }
        }
        return presences;
      },
      async planInstall() {
        return [];
      },
      async planUninstall() {
        return [];
      },
      async planSetEnabled() {
        return [];
      },
    },
    mcp: {
      async list(ctx) {
        if (opts.onListMcp) return opts.onListMcp(ctx);
        const mcpText = await ctx.fs.readText(ctx.paths.files.mcp);
        if (!mcpText) return [];
        const parsed = parseJsonStrict(mcpText);
        if (
          "code" in parsed ||
          !parsed.value ||
          typeof parsed.value !== "object"
        ) {
          return [];
        }
        const servers = (parsed.value as { servers?: unknown }).servers;
        if (!servers || typeof servers !== "object") return [];
        const presences: McpPresence[] = [];
        for (const [name, entry] of Object.entries(servers)) {
          if (!entry || typeof entry !== "object") continue;
          const { enabled, description, transport, ...nativeExtras } =
            entry as Record<string, unknown>;
          const server = mcpServerSchema.safeParse({
            name,
            description,
            transport,
          });
          if (!server.success) continue;
          presences.push({
            harnessId: opts.id,
            name,
            enabled: enabled !== false,
            server: server.data,
            nativeExtras,
            file: ctx.paths.files.mcp,
            diagnostics: [],
          });
        }
        return presences;
      },
      async planUpsert() {
        return [];
      },
      async planRemove() {
        return [];
      },
      async planSetEnabled() {
        return [];
      },
    },
  };

  return adapter;
}

describe("CatalogService", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("builds the expected unified catalog snapshot from two fake adapters and a fixture registry without disk mutations", async () => {
    const registryFixture: RegistryData = {
      version: REGISTRY_VERSION,
      skills: {
        "managed-shared": {
          name: "managed-shared",
          manifest: {
            name: "managed-shared",
            description: "Shared managed skill from GitHub.",
            frontmatter: {
              name: "managed-shared",
              description: "Shared managed skill from GitHub.",
            },
          },
          source: {
            kind: "github",
            repo: "example-org/agent-skills",
            ref: "main",
            subpath: "skills/managed-shared",
            url: "https://github.com/example-org/agent-skills/tree/main/skills/managed-shared",
          },
          storePath: "<STORE_MANAGED_SHARED>",
          contentHash: "hash-managed-shared",
          installedAt: "2026-11-01T10:00:00.000Z",
          updatedAt: "2026-11-10T10:00:00.000Z",
        },
        "managed-absent": {
          name: "managed-absent",
          manifest: {
            name: "managed-absent",
            description: "Stored in registry only, not linked anywhere yet.",
            frontmatter: {
              name: "managed-absent",
              description: "Stored in registry only, not linked anywhere yet.",
            },
          },
          source: {
            kind: "local",
            path: "/workspace/local-skills/managed-absent",
            mode: "copy",
          },
          storePath: "<STORE_MANAGED_ABSENT>",
          contentHash: "hash-managed-absent",
          installedAt: "2026-11-02T10:00:00.000Z",
          updatedAt: "2026-11-02T10:00:00.000Z",
        },
      },
      mcpServers: {
        github: {
          name: "github",
          description: "GitHub MCP server",
          transport: {
            type: "stdio",
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-github"],
            env: {
              GITHUB_TOKEN: "ghp_FAKE0000000000000000000000007f3a",
              LOG_LEVEL: "info",
            },
          },
          targets: {
            alpha: { enabled: false },
            beta: { enabled: true },
          },
          createdAt: "2026-11-01T10:00:00.000Z",
          updatedAt: "2026-11-05T10:00:00.000Z",
        },
        linear: {
          name: "linear",
          description: "Linear HTTP MCP server",
          transport: {
            type: "http",
            url: "https://mcp.linear.example.test/mcp",
            headers: {
              "X-Api-Key": "sk-test-FAKE00000000000000009999",
              "X-Workspace": { fromEnv: "LINEAR_WORKSPACE" },
            },
            bearerTokenEnvVar: "LINEAR_OAUTH_TOKEN",
          },
          targets: {
            alpha: { enabled: true },
            beta: { enabled: false },
          },
          createdAt: "2026-11-01T10:00:00.000Z",
          updatedAt: "2026-11-05T10:00:00.000Z",
        },
      },
    };

    const sandbox = await createSandbox({
      name: "catalogSnapshot",
      files: {
        ".agent-hub/skills/managed-shared/SKILL.md":
          "---\nname: managed-shared\ndescription: Shared managed skill from GitHub.\n---\n# Managed Shared\n",
        ".agent-hub/skills/managed-shared/references/guide.md": "# Guide\n",
        ".agent-hub/skills/managed-absent/SKILL.md":
          "---\nname: managed-absent\ndescription: Stored in registry only, not linked anywhere yet.\n---\n# Managed Absent\n",
        ".alpha/skills/managed-shared": {
          symlink: ".agent-hub/skills/managed-shared",
        },
        ".beta/skills/managed-shared": {
          symlink: ".agent-hub/skills/managed-shared",
        },
        ".beta/settings.json": JSON.stringify({
          disabled: ["managed-shared"],
        }),
        ".agents/skills/cli-skill/SKILL.md":
          "---\nname: cli-skill\ndescription: Installed via skills CLI.\n---\n# CLI Skill\n",
        ".alpha/skills/cli-skill": {
          symlink: ".agents/skills/cli-skill",
        },
        ".beta/skills/cli-skill": {
          symlink: ".agents/skills/cli-skill",
        },
        ".agents/.skill-lock.json": JSON.stringify({
          version: 3,
          skills: {
            "cli-skill": {
              source: "example-org/cli-skills",
              sourceType: "github",
              skillFolderHash: "abc1234567890",
            },
          },
        }),
        ".alpha/skills/divergent/SKILL.md":
          "---\nname: divergent\ndescription: Alpha copy.\n---\n# Alpha\n",
        ".beta/skills/divergent/SKILL.md":
          "---\nname: divergent\ndescription: Beta copy.\n---\n# Beta\n",
        ".beta-system/system-tool/SKILL.md":
          "---\nname: system-tool\ndescription: Bundled read-only skill.\n---\n# System\n",
        ".alpha/mcp.json": JSON.stringify({
          servers: {
            linear: {
              enabled: true,
              transport: {
                type: "http",
                url: "https://mcp.linear.example.test/mcp",
                headers: {
                  "X-Api-Key": "sk-test-FAKE00000000000000009999",
                  "X-Workspace": { fromEnv: "LINEAR_WORKSPACE" },
                },
                bearerTokenEnvVar: "LINEAR_OAUTH_TOKEN",
              },
            },
            shared: {
              enabled: true,
              transport: {
                type: "stdio",
                command: "node",
                args: ["server.js"],
                env: { B: "2", A: "1" },
              },
            },
            drifting: {
              enabled: true,
              transport: {
                type: "stdio",
                command: "npx",
                args: ["-y", "mcp-a"],
                env: { API_KEY: "sk-test-FAKE0000000000000001" },
              },
            },
          },
        }),
        ".beta/mcp.json": JSON.stringify({
          servers: {
            github: {
              enabled: true,
              transport: {
                type: "stdio",
                command: "npx",
                args: ["-y", "@modelcontextprotocol/server-github"],
                env: {
                  GITHUB_TOKEN: "ghp_FAKE0000000000000000000000007f3a",
                  LOG_LEVEL: "info",
                },
              },
            },
            linear: {
              enabled: false,
              transport: {
                type: "http",
                url: "https://mcp.linear.example.test/mcp",
                headers: {
                  "X-Workspace": { fromEnv: "LINEAR_WORKSPACE" },
                  "X-Api-Key": "sk-test-FAKE00000000000000009999",
                },
                bearerTokenEnvVar: "LINEAR_OAUTH_TOKEN",
              },
            },
            shared: {
              enabled: true,
              transport: {
                type: "stdio",
                command: "node",
                args: ["server.js"],
                env: { A: "1", B: "2" },
              },
            },
            drifting: {
              enabled: true,
              transport: {
                type: "stdio",
                command: "npx",
                args: ["-y", "mcp-b"],
                env: { API_KEY: "sk-test-FAKE0000000000000002" },
              },
            },
          },
        }),
      },
    });
    cleanups.push(() => sandbox.cleanup());

    // Materialize registry.json with real sandbox store paths.
    const managedShared = registryFixture.skills["managed-shared"];
    const managedAbsent = registryFixture.skills["managed-absent"];
    if (!managedShared || !managedAbsent) {
      throw new Error("Missing expected fixture skills.");
    }
    const materializedRegistry: RegistryData = {
      ...registryFixture,
      skills: {
        "managed-shared": {
          ...managedShared,
          storePath: join(
            sandbox.home,
            ".agent-hub",
            "skills",
            "managed-shared",
          ),
        },
        "managed-absent": {
          ...managedAbsent,
          storePath: join(
            sandbox.home,
            ".agent-hub",
            "skills",
            "managed-absent",
          ),
        },
      },
    };
    const { writeFile } = await import("node:fs/promises");
    await writeFile(
      join(sandbox.home, ".agent-hub", "registry.json"),
      JSON.stringify(materializedRegistry, null, 2),
      "utf8",
    );

    const beforeDisk = await snapshotDisk(sandbox.home);
    const binaries = fakeBinaries({
      alpha: { version: "1.0.0" },
      beta: { version: "2.3.0" },
    });
    const env = createEnvironment({
      home: sandbox.home,
      env: sandbox.envVars,
      which: binaries.which,
      exec: binaries.exec,
    });

    const adapterRegistry = createAdapterRegistry();
    adapterRegistry.register(
      createConfigurableFakeAdapter({
        id: "alpha",
        displayName: "Alpha Harness",
        configDirName: ".alpha",
        disableInPlace: false,
        version: "1.0.0",
      }),
    );
    adapterRegistry.register(
      createConfigurableFakeAdapter({
        id: "beta",
        displayName: "Beta Harness",
        configDirName: ".beta",
        disableInPlace: true,
        extraReadOnlySkillsDir: ".beta-system",
        version: "2.3.0",
      }),
    );

    const catalog = createCatalogService({
      env,
      adapters: adapterRegistry,
      registry: createRegistry(env),
    });

    const harnesses = harnessesResponseSchema.parse(await catalog.harnesses());
    const skills = skillsResponseSchema.parse(await catalog.skills());
    const detail = skillDetailResponseSchema.parse(
      await catalog.skill("managed-shared"),
    );
    const absentDetail = skillDetailResponseSchema.parse(
      await catalog.skill("managed-absent"),
    );
    const mcp = mcpServersResponseSchema.parse(await catalog.mcp());

    expect(
      normalizeHomePaths(
        { harnesses, skills, detail, absentDetail, mcp },
        sandbox.home,
      ),
    ).toMatchInlineSnapshot(`
      {
        "absentDetail": {
          "conflicts": [],
          "description": "Stored in registry only, not linked anywhere yet.",
          "files": [
            "SKILL.md",
          ],
          "harnesses": {
            "alpha": {
              "state": "absent",
            },
            "beta": {
              "state": "absent",
            },
          },
          "managed": true,
          "name": "managed-absent",
          "skillMd": "---
      name: managed-absent
      description: Stored in registry only, not linked anywhere yet.
      ---
      # Managed Absent
      ",
          "source": {
            "kind": "local",
            "mode": "copy",
            "path": "/workspace/local-skills/managed-absent",
          },
        },
        "detail": {
          "conflicts": [],
          "description": "Shared managed skill from GitHub.",
          "files": [
            "SKILL.md",
            "references/guide.md",
          ],
          "harnesses": {
            "alpha": {
              "dir": "<HOME>/.alpha/skills/managed-shared",
              "readOnly": false,
              "state": "enabled",
            },
            "beta": {
              "dir": "<HOME>/.beta/skills/managed-shared",
              "readOnly": false,
              "state": "disabled",
            },
          },
          "managed": true,
          "name": "managed-shared",
          "skillMd": "---
      name: managed-shared
      description: Shared managed skill from GitHub.
      ---
      # Managed Shared
      ",
          "source": {
            "kind": "github",
            "ref": "main",
            "repo": "example-org/agent-skills",
            "subpath": "skills/managed-shared",
            "url": "https://github.com/example-org/agent-skills/tree/main/skills/managed-shared",
          },
        },
        "harnesses": [
          {
            "binaryPath": "/usr/local/bin/alpha",
            "capabilities": {
              "mcp": {
                "disableInPlace": false,
                "transports": [
                  "stdio",
                  "http",
                ],
              },
              "skills": {
                "install": true,
                "toggle": true,
              },
            },
            "configRoot": "<HOME>/.alpha",
            "diagnostics": [],
            "displayName": "Alpha Harness",
            "docsUrl": "https://example.test/alpha",
            "files": {
              "mcp": "<HOME>/.alpha/mcp.json",
              "settings": "<HOME>/.alpha/settings.json",
            },
            "id": "alpha",
            "installed": true,
            "version": "1.0.0",
          },
          {
            "binaryPath": "/usr/local/bin/beta",
            "capabilities": {
              "mcp": {
                "disableInPlace": true,
                "transports": [
                  "stdio",
                  "http",
                ],
              },
              "skills": {
                "install": true,
                "toggle": true,
              },
            },
            "configRoot": "<HOME>/.beta",
            "diagnostics": [],
            "displayName": "Beta Harness",
            "docsUrl": "https://example.test/beta",
            "files": {
              "mcp": "<HOME>/.beta/mcp.json",
              "settings": "<HOME>/.beta/settings.json",
            },
            "id": "beta",
            "installed": true,
            "version": "2.3.0",
          },
        ],
        "mcp": [
          {
            "conflicts": [
              {
                "code": "MCP_DEFINITION_CONFLICT",
                "field": "transport.args",
                "harnessId": "beta",
                "message": "MCP server "drifting" has conflicting definitions in alpha and beta (transport.args, transport.env).",
                "path": "<HOME>/.beta/mcp.json",
                "severity": "warning",
              },
            ],
            "harnesses": {
              "alpha": {
                "state": "enabled",
              },
              "beta": {
                "state": "enabled",
              },
            },
            "managed": false,
            "name": "drifting",
            "server": {
              "name": "drifting",
              "transport": {
                "args": [
                  "-y",
                  "mcp-a",
                ],
                "command": "npx",
                "env": {
                  "API_KEY": "••••0001",
                },
                "type": "stdio",
              },
            },
          },
          {
            "conflicts": [],
            "harnesses": {
              "alpha": {
                "state": "disabled",
              },
              "beta": {
                "state": "enabled",
              },
            },
            "managed": true,
            "name": "github",
            "server": {
              "description": "GitHub MCP server",
              "name": "github",
              "transport": {
                "args": [
                  "-y",
                  "@modelcontextprotocol/server-github",
                ],
                "command": "npx",
                "env": {
                  "GITHUB_TOKEN": "••••7f3a",
                  "LOG_LEVEL": "info",
                },
                "type": "stdio",
              },
            },
          },
          {
            "conflicts": [],
            "harnesses": {
              "alpha": {
                "state": "enabled",
              },
              "beta": {
                "state": "disabled",
              },
            },
            "managed": true,
            "name": "linear",
            "server": {
              "description": "Linear HTTP MCP server",
              "name": "linear",
              "transport": {
                "bearerTokenEnvVar": "LINEAR_OAUTH_TOKEN",
                "headers": {
                  "X-Api-Key": "••••9999",
                  "X-Workspace": {
                    "fromEnv": "LINEAR_WORKSPACE",
                  },
                },
                "type": "http",
                "url": "https://mcp.linear.example.test/mcp",
              },
            },
          },
          {
            "conflicts": [],
            "harnesses": {
              "alpha": {
                "state": "enabled",
              },
              "beta": {
                "state": "enabled",
              },
            },
            "managed": false,
            "name": "shared",
            "server": {
              "name": "shared",
              "transport": {
                "args": [
                  "server.js",
                ],
                "command": "node",
                "env": {
                  "A": "1",
                  "B": "2",
                },
                "type": "stdio",
              },
            },
          },
        ],
        "skills": [
          {
            "conflicts": [],
            "description": "Installed via skills CLI.",
            "harnesses": {
              "alpha": {
                "dir": "<HOME>/.alpha/skills/cli-skill",
                "readOnly": false,
                "state": "enabled",
              },
              "beta": {
                "dir": "<HOME>/.beta/skills/cli-skill",
                "readOnly": false,
                "state": "enabled",
              },
            },
            "managed": false,
            "name": "cli-skill",
            "source": {
              "kind": "skills-cli",
              "lockEntry": {
                "skillFolderHash": "abc1234567890",
                "source": "example-org/cli-skills",
                "sourceType": "github",
              },
            },
          },
          {
            "conflicts": [
              {
                "code": "SKILL_CONTENT_CONFLICT",
                "harnessId": "beta",
                "message": "Skill "divergent" resolves to different directories in alpha (<HOME>/.alpha/skills/divergent) and beta (<HOME>/.beta/skills/divergent).",
                "path": "<HOME>/.beta/skills/divergent",
                "severity": "warning",
              },
            ],
            "description": "Alpha copy.",
            "harnesses": {
              "alpha": {
                "dir": "<HOME>/.alpha/skills/divergent",
                "readOnly": false,
                "state": "enabled",
              },
              "beta": {
                "dir": "<HOME>/.beta/skills/divergent",
                "readOnly": false,
                "state": "enabled",
              },
            },
            "managed": false,
            "name": "divergent",
            "source": {
              "kind": "unknown",
            },
          },
          {
            "conflicts": [],
            "description": "Stored in registry only, not linked anywhere yet.",
            "harnesses": {
              "alpha": {
                "state": "absent",
              },
              "beta": {
                "state": "absent",
              },
            },
            "managed": true,
            "name": "managed-absent",
            "source": {
              "kind": "local",
              "mode": "copy",
              "path": "/workspace/local-skills/managed-absent",
            },
          },
          {
            "conflicts": [],
            "description": "Shared managed skill from GitHub.",
            "harnesses": {
              "alpha": {
                "dir": "<HOME>/.alpha/skills/managed-shared",
                "readOnly": false,
                "state": "enabled",
              },
              "beta": {
                "dir": "<HOME>/.beta/skills/managed-shared",
                "readOnly": false,
                "state": "disabled",
              },
            },
            "managed": true,
            "name": "managed-shared",
            "source": {
              "kind": "github",
              "ref": "main",
              "repo": "example-org/agent-skills",
              "subpath": "skills/managed-shared",
              "url": "https://github.com/example-org/agent-skills/tree/main/skills/managed-shared",
            },
          },
          {
            "conflicts": [],
            "description": "Bundled read-only skill.",
            "harnesses": {
              "alpha": {
                "state": "absent",
              },
              "beta": {
                "dir": "<HOME>/.beta-system/system-tool",
                "readOnly": true,
                "state": "enabled",
              },
            },
            "managed": false,
            "name": "system-tool",
            "source": {
              "kind": "unknown",
            },
          },
        ],
      }
    `);

    // Ensure no raw secrets leaked anywhere in the MCP catalog or conflict diagnostics.
    const serializedMcp = JSON.stringify(mcp);
    expect(serializedMcp).not.toContain("ghp_FAKE0000000000000000000000007f3a");
    expect(serializedMcp).not.toContain("sk-test-FAKE00000000000000009999");
    expect(serializedMcp).not.toContain("sk-test-FAKE0000000000000001");
    expect(serializedMcp).not.toContain("sk-test-FAKE0000000000000002");

    expect(catalog.diagnostics()).toEqual([]);
    expect(await snapshotDisk(sandbox.home)).toEqual(beforeDisk);
  });

  it("throws NOT_FOUND from skill(name) when the skill does not exist", async () => {
    const sandbox = await createSandbox(fixtures.emptyHome);
    cleanups.push(() => sandbox.cleanup());

    const env = createEnvironment({ home: sandbox.home, env: sandbox.envVars });
    const catalog = createCatalogService({
      env,
      adapters: [createFakeHarnessAdapter()],
      registry: createRegistry(env),
    });

    await expect(catalog.skill("non-existent")).rejects.toThrow(AgentHubError);
    await expect(catalog.skill("non-existent")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("ignores unknown skills-lock version in CatalogService and records a diagnostic", async () => {
    const sandbox = await createSandbox({
      name: "unknownLockVersion",
      files: {
        ".fake/skills/demo/SKILL.md":
          "---\nname: demo\ndescription: Demo skill\n---\n# Demo\n",
        ".agents/.skill-lock.json": JSON.stringify({
          version: 99,
          skills: {
            demo: { source: "org/repo", sourceType: "github" },
          },
        }),
      },
    });
    cleanups.push(() => sandbox.cleanup());

    const env = createEnvironment({ home: sandbox.home, env: sandbox.envVars });
    const catalog = createCatalogService({
      env,
      adapters: [createFakeHarnessAdapter()],
      registry: createRegistry(env),
    });

    const skills = await catalog.skills();

    expect(skills).toHaveLength(1);
    expect(skills[0]?.source).toEqual({ kind: "unknown" });
    expect(catalog.diagnostics()).toEqual([
      expect.objectContaining({
        code: "SKILLS_LOCK_VERSION_UNSUPPORTED",
        severity: "warning",
        field: "version",
      }),
    ]);
  });

  it("tolerates adapters that throw in detect, skills.list, or mcp.list and converts failures into harness diagnostics", async () => {
    const sandbox = await createSandbox({
      name: "throwingAdapter",
      files: {
        ".fake/skills/healthy-skill/SKILL.md":
          "---\nname: healthy-skill\ndescription: Works fine\n---\n# Healthy\n",
        ".fake/mcp.json": JSON.stringify({
          servers: {
            healthy: {
              enabled: true,
              transport: {
                type: "stdio",
                command: "node",
                args: ["healthy.js"],
                env: {},
              },
            },
          },
        }),
      },
    });
    cleanups.push(() => sandbox.cleanup());

    const env = createEnvironment({ home: sandbox.home, env: sandbox.envVars });
    const brokenAdapter = createConfigurableFakeAdapter({
      id: "broken",
      displayName: "Broken Harness",
      configDirName: ".broken",
      disableInPlace: false,
      onDetect: async () => {
        throw new Error("detect boom with secret sk-test-FAKE0000000000000099");
      },
      onListSkills: async () => {
        throw new Error("skills list exploded");
      },
      onListMcp: async () => {
        throw new Error("mcp list exploded");
      },
    });

    const catalog = createCatalogService({
      env,
      adapters: [createFakeHarnessAdapter(), brokenAdapter],
      registry: createRegistry(env),
    });

    const skills = await catalog.skills();
    expect(skills).toHaveLength(1);
    expect(skills[0]).toMatchObject({
      name: "healthy-skill",
      harnesses: {
        "fake-harness": { state: "enabled" },
        broken: { state: "absent" },
      },
    });

    const mcp = await catalog.mcp();
    expect(mcp).toHaveLength(1);
    expect(mcp[0]).toMatchObject({
      name: "healthy",
      harnesses: {
        "fake-harness": { state: "enabled" },
        broken: { state: "absent" },
      },
    });

    const harnesses = harnessesResponseSchema.parse(await catalog.harnesses());
    expect(harnesses).toHaveLength(2);
    const brokenInfo = harnesses.find((h) => h.id === "broken");
    expect(brokenInfo?.installed).toBe(false);
    expect(brokenInfo?.diagnostics).toHaveLength(3);
    expect(
      brokenInfo?.diagnostics.map((d) => ({
        code: d.code,
        severity: d.severity,
        harnessId: d.harnessId,
      })),
    ).toEqual([
      { code: "ADAPTER_ERROR", severity: "error", harnessId: "broken" },
      { code: "ADAPTER_ERROR", severity: "error", harnessId: "broken" },
      { code: "ADAPTER_ERROR", severity: "error", harnessId: "broken" },
    ]);
    // Secret inside thrown error message must be redacted.
    expect(JSON.stringify(brokenInfo?.diagnostics)).not.toContain(
      "sk-test-FAKE0000000000000099",
    );
  });

  it("rejects an adapter that plans filesystem changes during read-only list calls", async () => {
    const sandbox = await createSandbox({
      name: "mutatingAdapter",
      files: {
        ".fake/skills/safe/SKILL.md":
          "---\nname: safe\ndescription: Safe\n---\n# Safe\n",
      },
    });
    cleanups.push(() => sandbox.cleanup());

    const beforeDisk = await snapshotDisk(sandbox.home);
    const env = createEnvironment({ home: sandbox.home, env: sandbox.envVars });
    const mutatingAdapter = createConfigurableFakeAdapter({
      id: "mutator",
      displayName: "Mutating Harness",
      configDirName: ".mutator",
      disableInPlace: true,
      onListSkills: async (ctx) => {
        ctx.fs.writeText(join(ctx.paths.configRoot, "sneaky.json"), "{}");
        return [];
      },
      onListMcp: async (ctx) => {
        ctx.fs.writeText(join(ctx.paths.configRoot, "sneaky-mcp.json"), "{}");
        return [];
      },
    });

    const catalog = createCatalogService({
      env,
      adapters: [createFakeHarnessAdapter(), mutatingAdapter],
      registry: createRegistry(env),
    });

    const skills = await catalog.skills();
    expect(skills.map((s) => s.name)).toEqual(["safe"]);

    await catalog.mcp();

    const harnesses = await catalog.harnesses();
    const mutatorInfo = harnesses.find((h) => h.id === "mutator");
    expect(mutatorInfo?.diagnostics).toEqual([
      expect.objectContaining({
        code: "ADAPTER_READ_ONLY_VIOLATION",
        severity: "error",
        harnessId: "mutator",
      }),
      expect.objectContaining({
        code: "ADAPTER_READ_ONLY_VIOLATION",
        severity: "error",
        harnessId: "mutator",
      }),
    ]);

    // Nothing was written to disk.
    expect(await snapshotDisk(sandbox.home)).toEqual(beforeDisk);
  });

  it("treats managed MCP servers as absent (not disabled) on disableInPlace harnesses when missing on disk", async () => {
    const sandbox = await createSandbox({
      name: "mcpDisabledSemantics",
      files: {
        ".agent-hub/registry.json": JSON.stringify({
          version: 1,
          skills: {},
          mcpServers: {
            db: {
              name: "db",
              transport: {
                type: "stdio",
                command: "npx",
                args: ["-y", "db-mcp"],
                env: {},
              },
              targets: {
                "no-disable-in-place": { enabled: false },
                "no-disable-in-place-enabled": { enabled: true },
                "supports-disable-in-place": { enabled: false },
              },
              createdAt: "2026-11-01T10:00:00.000Z",
              updatedAt: "2026-11-01T10:00:00.000Z",
            },
          },
        }),
      },
    });
    cleanups.push(() => sandbox.cleanup());

    const env = createEnvironment({ home: sandbox.home, env: sandbox.envVars });
    const catalog = createCatalogService({
      env,
      adapters: [
        createConfigurableFakeAdapter({
          id: "no-disable-in-place",
          displayName: "No Disable In Place",
          configDirName: ".h1",
          disableInPlace: false,
        }),
        createConfigurableFakeAdapter({
          id: "no-disable-in-place-enabled",
          displayName: "No Disable In Place (Enabled Target)",
          configDirName: ".h2",
          disableInPlace: false,
        }),
        createConfigurableFakeAdapter({
          id: "supports-disable-in-place",
          displayName: "Supports Disable In Place",
          configDirName: ".h3",
          disableInPlace: true,
        }),
      ],
      registry: createRegistry(env),
    });

    const mcp = await catalog.mcp();
    expect(mcp).toHaveLength(1);
    expect(mcp[0]?.harnesses).toEqual({
      "no-disable-in-place": { state: "disabled" },
      "no-disable-in-place-enabled": { state: "absent" },
      "supports-disable-in-place": { state: "absent" },
    });
  });

  it("integrates with populatedHome fixture via fake adapters reading Claude and Codex layouts", async () => {
    const sandbox = await createSandbox(fixtures.populatedHome);
    cleanups.push(() => sandbox.cleanup());

    const beforeDisk = await snapshotDisk(sandbox.home);
    const binaries = fakeBinaries({
      claude: { version: "2.1.332" },
      codex: { version: "0.166.0" },
    });
    const env = createEnvironment({
      home: sandbox.home,
      env: sandbox.envVars,
      which: binaries.which,
      exec: binaries.exec,
    });

    // Lightweight fake adapters tailored to the populatedHome fixture layout.
    const fakeClaude = createConfigurableFakeAdapter({
      id: "claude-code",
      displayName: "Claude Code",
      configDirName: ".claude",
      disableInPlace: false,
      version: "2.1.332",
      onListSkills: async (ctx) => {
        const skillsDir = join(env.homeDir, ".claude", "skills");
        const presences: SkillPresence[] = [];
        for (const name of await ctx.fs.readdir(skillsDir)) {
          const dir = join(skillsDir, name);
          const skillMd = await ctx.fs.readText(join(dir, "SKILL.md"));
          if (skillMd === null) continue;
          const stat = await ctx.fs.lstat(dir);
          presences.push({
            harnessId: "claude-code",
            name,
            dir,
            realDir: (await ctx.fs.realpath(dir)) ?? dir,
            isSymlink: stat?.kind === "symlink",
            state: "enabled",
            readOnly: false,
            manifest: parseSimpleFrontmatter(skillMd),
            diagnostics: [],
          });
        }
        return presences;
      },
      onListMcp: async (ctx) => {
        const file = join(env.homeDir, ".claude.json");
        const text = await ctx.fs.readText(file);
        if (!text) return [];
        const parsed = parseJsonStrict(text);
        if (
          "code" in parsed ||
          !parsed.value ||
          typeof parsed.value !== "object"
        ) {
          return [];
        }
        const raw = (parsed.value as { mcpServers?: Record<string, unknown> })
          .mcpServers;
        if (!raw) return [];
        const presences: McpPresence[] = [];
        for (const [name, entry] of Object.entries(raw)) {
          const rec = entry as Record<string, unknown>;
          const server: McpServer =
            rec.type === "http"
              ? {
                  name,
                  transport: {
                    type: "http",
                    url: String(rec.url),
                    headers: { "X-Workspace": "agent-hub-demo" },
                    bearerTokenEnvVar: "CONTEXT7_API_KEY",
                  },
                }
              : {
                  name,
                  transport: {
                    type: "stdio",
                    command: String(rec.command),
                    args: (rec.args as string[]) ?? [],
                    env: (rec.env as Record<string, string>) ?? {},
                  },
                };
          presences.push({
            harnessId: "claude-code",
            name,
            enabled: true,
            server,
            nativeExtras: {},
            file,
            diagnostics: [],
          });
        }
        return presences;
      },
    });

    const fakeCodex = createConfigurableFakeAdapter({
      id: "codex",
      displayName: "Codex",
      configDirName: ".codex",
      disableInPlace: true,
      version: "0.166.0",
      onListSkills: async (ctx) => {
        const roots = [
          { dir: join(env.homeDir, ".agents", "skills"), readOnly: false },
          {
            dir: join(env.homeDir, ".codex", "skills", ".system"),
            readOnly: true,
          },
        ];
        const presences: SkillPresence[] = [];
        for (const root of roots) {
          for (const name of await ctx.fs.readdir(root.dir)) {
            const dir = join(root.dir, name);
            const skillMd = await ctx.fs.readText(join(dir, "SKILL.md"));
            if (skillMd === null) continue;
            const stat = await ctx.fs.lstat(dir);
            presences.push({
              harnessId: "codex",
              name,
              dir,
              realDir: (await ctx.fs.realpath(dir)) ?? dir,
              isSymlink: stat?.kind === "symlink",
              state: "enabled",
              readOnly: root.readOnly,
              manifest: parseSimpleFrontmatter(skillMd),
              diagnostics: [],
            });
          }
        }
        return presences;
      },
      onListMcp: async (ctx) => {
        const file = join(env.homeDir, ".codex", "config.toml");
        const text = await ctx.fs.readText(file);
        if (!text) return [];
        const parsed = parseToml(text);
        if ("code" in parsed) return [];
        const raw = parsed.value.mcp_servers as
          | Record<string, Record<string, unknown>>
          | undefined;
        if (!raw) return [];
        const presences: McpPresence[] = [];
        for (const [name, rec] of Object.entries(raw)) {
          const server: McpServer =
            typeof rec.url === "string"
              ? {
                  name,
                  transport: {
                    type: "http",
                    url: rec.url,
                    headers: (rec.http_headers as Record<string, string>) ?? {},
                    ...(typeof rec.bearer_token_env_var === "string"
                      ? { bearerTokenEnvVar: rec.bearer_token_env_var }
                      : {}),
                  },
                }
              : {
                  name,
                  transport: {
                    type: "stdio",
                    command: String(rec.command),
                    args: (rec.args as string[]) ?? [],
                    env: (rec.env as Record<string, string>) ?? {},
                    ...(typeof rec.cwd === "string" ? { cwd: rec.cwd } : {}),
                  },
                };
          presences.push({
            harnessId: "codex",
            name,
            enabled: rec.enabled !== false,
            server,
            nativeExtras: {},
            file,
            diagnostics: [],
          });
        }
        return presences;
      },
    });

    const catalog = createCatalogService({
      env,
      adapters: [fakeClaude, fakeCodex],
      registry: createRegistry(env),
    });

    const skills = skillsResponseSchema.parse(await catalog.skills());
    expect(skills.map((s) => s.name)).toEqual([
      "code-review",
      "commit-helper",
      "skill-creator",
      "test-writer",
    ]);

    // code-review is symlinked from .claude/skills/code-review -> .agents/skills/code-review:
    // same realDir -> no conflict, and provenance comes from .agents/.skill-lock.json v3.
    const codeReview = skills.find((s) => s.name === "code-review");
    expect(codeReview).toMatchObject({
      managed: false,
      source: {
        kind: "skills-cli",
        lockEntry: {
          source: "example-org/agent-skills",
          sourceType: "github",
        },
      },
      harnesses: {
        "claude-code": { state: "enabled", readOnly: false },
        codex: { state: "enabled", readOnly: false },
      },
      conflicts: [],
    });

    // commit-helper has nested references/conventions.md in skill detail.
    const commitHelperDetail = skillDetailResponseSchema.parse(
      await catalog.skill("commit-helper"),
    );
    expect(commitHelperDetail.source).toEqual({ kind: "unknown" });
    expect(commitHelperDetail.files).toEqual([
      "SKILL.md",
      "references/conventions.md",
    ]);
    expect(commitHelperDetail.skillMd).toContain("# Commit Helper");

    // skill-creator is readOnly on codex and absent on claude-code.
    const skillCreator = skills.find((s) => s.name === "skill-creator");
    expect(skillCreator?.harnesses).toEqual({
      "claude-code": { state: "absent" },
      codex: {
        state: "enabled",
        dir: join(sandbox.home, ".codex", "skills", ".system", "skill-creator"),
        readOnly: true,
      },
    });

    // MCP: context7 is equivalent across both; postgres differs (env secret + cwd) and is redacted.
    const mcp = mcpServersResponseSchema.parse(await catalog.mcp());
    const context7 = mcp.find((m) => m.name === "context7");
    expect(context7?.conflicts).toEqual([]);

    const postgres = mcp.find((m) => m.name === "postgres");
    expect(postgres?.conflicts).toEqual([
      expect.objectContaining({
        code: "MCP_DEFINITION_CONFLICT",
        severity: "warning",
        harnessId: "codex",
      }),
    ]);
    expect(JSON.stringify(postgres)).not.toContain(
      "sk-test-FAKE0000000000000001",
    );
    expect(JSON.stringify(postgres)).not.toContain(
      "sk-test-FAKE0000000000000002",
    );
    expect(postgres?.server.transport).toMatchObject({
      type: "stdio",
      env: {
        PGHOST: "127.0.0.1",
        PGDATABASE: "demo_local",
        PGPASSWORD: "••••0001",
      },
    });

    expect(await snapshotDisk(sandbox.home)).toEqual(beforeDisk);
  });

  it("reads skills-cli lock from $XDG_STATE_HOME when configured on env.env", async () => {
    const sandbox = await createSandbox({
      name: "catalogXdgLock",
      files: {
        ".fake/skills/xdg-only/SKILL.md":
          "---\nname: xdg-only\ndescription: XDG skill\n---\n# XDG\n",
        "xdg-state/skills/.skill-lock.json": JSON.stringify({
          version: 3,
          skills: {
            "xdg-only": {
              source: "example-org/xdg-skills",
              sourceType: "github",
            },
          },
        }),
      },
    });
    cleanups.push(() => sandbox.cleanup());

    const env = createEnvironment({
      home: sandbox.home,
      env: {
        ...sandbox.envVars,
        XDG_STATE_HOME: join(sandbox.home, "xdg-state"),
      },
    });

    const catalog = createCatalogService({
      env,
      adapters: [createFakeHarnessAdapter()],
      registry: createRegistry(env),
    });

    const skills = await catalog.skills();
    expect(skills).toHaveLength(1);
    expect(skills[0]?.source).toEqual({
      kind: "skills-cli",
      lockEntry: {
        source: "example-org/xdg-skills",
        sourceType: "github",
      },
    });
  });

  it("detects MCP transport type and HTTP field conflicts and clears adapter diagnostics on recovery", async () => {
    const sandbox = await createSandbox({
      name: "mcpHttpAndRecovery",
      files: {
        ".alpha/mcp.json": JSON.stringify({
          servers: {
            mismatch: {
              enabled: true,
              transport: {
                type: "stdio",
                command: "node",
                args: ["a.js"],
                env: {},
              },
            },
            remote: {
              enabled: true,
              transport: {
                type: "http",
                url: "https://mcp.a.example.test",
                headers: { "X-Api-Key": "sk-test-FAKE0000000000000011" },
                bearerTokenEnvVar: "TOKEN_A",
              },
            },
          },
        }),
        ".beta/mcp.json": JSON.stringify({
          servers: {
            mismatch: {
              enabled: true,
              transport: {
                type: "http",
                url: "https://mcp.b.example.test",
                headers: {},
              },
            },
            remote: {
              enabled: true,
              transport: {
                type: "http",
                url: "https://mcp.b.example.test",
                headers: { "X-Api-Key": "sk-test-FAKE0000000000000022" },
                bearerTokenEnvVar: "TOKEN_B",
              },
            },
          },
        }),
      },
    });
    cleanups.push(() => sandbox.cleanup());

    const env = createEnvironment({ home: sandbox.home, env: sandbox.envVars });
    let shouldFailBeta = true;

    const alpha = createConfigurableFakeAdapter({
      id: "alpha",
      displayName: "Alpha",
      configDirName: ".alpha",
      disableInPlace: false,
    });
    const betaBase = createConfigurableFakeAdapter({
      id: "beta",
      displayName: "Beta",
      configDirName: ".beta",
      disableInPlace: true,
    });
    const flakyBeta: HarnessAdapter = {
      ...betaBase,
      mcp: {
        ...betaBase.mcp,
        async list(ctx) {
          if (shouldFailBeta) {
            throw new Error("temporary beta outage");
          }
          return betaBase.mcp.list(ctx);
        },
      },
    };

    const catalog = createCatalogService({
      env,
      adapters: [alpha, flakyBeta],
      registry: createRegistry(env),
    });

    // First call: beta throws, diagnostic recorded on beta.
    const firstMcp = await catalog.mcp();
    expect(firstMcp).toHaveLength(2);
    expect(
      (await catalog.harnesses()).find((h) => h.id === "beta")?.diagnostics,
    ).toEqual([
      expect.objectContaining({ code: "ADAPTER_ERROR", harnessId: "beta" }),
    ]);

    // Second call: beta recovers, diagnostic clears and conflicts are detected.
    shouldFailBeta = false;
    const recoveredMcp = mcpServersResponseSchema.parse(await catalog.mcp());
    expect(
      (await catalog.harnesses()).find((h) => h.id === "beta")?.diagnostics,
    ).toEqual([]);

    const mismatch = recoveredMcp.find((m) => m.name === "mismatch");
    expect(mismatch?.conflicts).toEqual([
      expect.objectContaining({
        code: "MCP_DEFINITION_CONFLICT",
        field: "transport.type",
        harnessId: "beta",
      }),
    ]);

    const remote = recoveredMcp.find((m) => m.name === "remote");
    expect(remote?.conflicts).toEqual([
      expect.objectContaining({
        code: "MCP_DEFINITION_CONFLICT",
        field: "transport.url",
        harnessId: "beta",
      }),
    ]);
    expect(JSON.stringify(recoveredMcp)).not.toContain(
      "sk-test-FAKE0000000000000011",
    );
    expect(JSON.stringify(recoveredMcp)).not.toContain(
      "sk-test-FAKE0000000000000022",
    );
  });
});
