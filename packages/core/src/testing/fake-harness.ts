import { join } from "node:path";
import { editJson, type JsonEdit, readJsonPath } from "@agent-hub/config-io";
import {
  AgentHubError,
  type Diagnostic,
  type HarnessCapabilities,
  type HarnessInfo,
  MCP_NAME_RE,
  type McpPresence,
  mcpServerSchema,
  SKILL_NAME_RE,
  type SkillPresence,
} from "@agent-hub/contracts";
import type { AdapterContext, HarnessAdapter } from "../adapters/index.js";

const id = "fake-harness";
const displayName = "Fake Harness";
const docsUrl = "https://example.test/fake-harness";
const capabilities: HarnessCapabilities = {
  skills: { install: true, toggle: true },
  mcp: { transports: ["stdio", "http"], disableInPlace: true },
};

function issue(code: string, message: string): Diagnostic[] {
  return [{ code, message, severity: "error", harnessId: id }];
}

async function readSetting(
  ctx: AdapterContext,
  file: string,
  path: string[],
): Promise<unknown> {
  const text = await ctx.fs.readText(file);
  const result = readJsonPath(text ?? undefined, path);
  if ("code" in result) throw new AgentHubError("VALIDATION", result.message);
  return result.value;
}

async function editSettings(
  ctx: AdapterContext,
  file: string,
  edits: JsonEdit[],
): Promise<Diagnostic[]> {
  const text = await ctx.fs.readText(file);
  const result = editJson(text ?? undefined, edits);
  if (typeof result !== "string") return issue(result.code, result.message);
  if (result !== (text ?? "{}")) {
    ctx.fs.writeText(file, result, { harnessId: id });
  }
  return [];
}

export function createFakeHarnessAdapter(): HarnessAdapter {
  const adapter: HarnessAdapter = {
    id,
    displayName,
    docsUrl,
    verifiedAgainst: "test fixture",
    capabilities,
    resolvePaths(env) {
      const configRoot = join(env.homeDir, ".fake");
      return {
        configRoot,
        skillsDir: join(configRoot, "skills"),
        extraSkillDirs: [],
        files: {
          settings: join(configRoot, "settings.json"),
          mcp: join(configRoot, "mcp.json"),
        },
        writableRoots: [configRoot],
        neverTouch: [join(configRoot, "protected.txt")],
      };
    },
    async detect(env): Promise<HarnessInfo> {
      const paths = adapter.resolvePaths(env);
      const binaryPath = await env.which(id);
      return {
        id,
        displayName,
        installed: binaryPath !== null,
        ...(binaryPath !== null && { binaryPath }),
        configRoot: paths.configRoot,
        files: paths.files,
        capabilities,
        docsUrl,
        diagnostics: [],
      };
    },
    skills: {
      async list(ctx) {
        const { skillsDir, files } = ctx.paths;
        const overrides = await readSetting(ctx, files.settings, ["disabled"]);
        const disabled = new Set(Array.isArray(overrides) ? overrides : []);
        const skills: SkillPresence[] = [];
        for (const name of await ctx.fs.readdir(skillsDir)) {
          const dir = join(skillsDir, name);
          const entry = await ctx.fs.lstat(dir);
          if (!(await ctx.fs.exists(join(dir, "SKILL.md")))) continue;
          skills.push({
            harnessId: id,
            name,
            dir,
            realDir: (await ctx.fs.realpath(dir)) ?? dir,
            isSymlink: entry?.kind === "symlink",
            state: disabled.has(name) ? "disabled" : "enabled",
            readOnly: false,
            diagnostics: [],
          });
        }
        return skills;
      },
      async planInstall(ctx, { name, targetDir }) {
        if (!SKILL_NAME_RE.test(name))
          return issue("VALIDATION", "Invalid skill name.");
        const path = join(ctx.paths.skillsDir, name);
        if (await ctx.fs.exists(path)) {
          return (await ctx.fs.readlink(path)) === targetDir
            ? []
            : issue("CONFLICT", "A skill already exists at the destination.");
        }
        ctx.fs.symlink(targetDir, path, { harnessId: id });
        return [];
      },
      async planUninstall(ctx, name) {
        if (!SKILL_NAME_RE.test(name))
          return issue("VALIDATION", "Invalid skill name.");
        const path = join(ctx.paths.skillsDir, name);
        const entry = await ctx.fs.lstat(path);
        if (!entry) return [];
        if (entry.kind !== "symlink")
          return issue("CONFLICT", "The skill is not a link.");
        const diagnostics = await adapter.skills.planSetEnabled(
          ctx,
          name,
          true,
        );
        if (diagnostics.length === 0) ctx.fs.remove(path, { harnessId: id });
        return diagnostics;
      },
      async planSetEnabled(ctx, name, enabled) {
        if (!SKILL_NAME_RE.test(name))
          return issue("VALIDATION", "Invalid skill name.");
        if (!(await ctx.fs.exists(join(ctx.paths.skillsDir, name)))) {
          return issue("NOT_FOUND", "Skill not found.");
        }
        const file = ctx.paths.files.settings;
        const entries = await readSetting(ctx, file, ["disabled"]);
        const disabled = new Set(Array.isArray(entries) ? entries : []);
        if (enabled) disabled.delete(name);
        else disabled.add(name);
        return editSettings(ctx, file, [
          {
            path: ["disabled"],
            value: disabled.size ? [...disabled] : undefined,
          },
        ]);
      },
    },
    mcp: {
      async list(ctx) {
        const file = ctx.paths.files.mcp;
        const servers = await readSetting(ctx, file, ["servers"]);
        if (!servers || typeof servers !== "object") return [];
        const presences: McpPresence[] = [];
        for (const [name, entry] of Object.entries(servers)) {
          if (!entry || typeof entry !== "object") continue;
          const { enabled, description, transport, ...nativeExtras } = entry;
          const server = mcpServerSchema.safeParse({
            name,
            description,
            transport,
          });
          if (!server.success) continue;
          presences.push({
            harnessId: id,
            name,
            enabled: enabled !== false,
            server: server.data,
            nativeExtras,
            file,
            diagnostics: [],
          });
        }
        return presences;
      },
      async planUpsert(ctx, { name, description, transport }, { enabled }) {
        if (!MCP_NAME_RE.test(name))
          return issue("VALIDATION", "Invalid MCP server name.");
        return editSettings(ctx, ctx.paths.files.mcp, [
          { path: ["servers", name, "transport"], value: transport },
          { path: ["servers", name, "description"], value: description },
          { path: ["servers", name, "enabled"], value: enabled },
        ]);
      },
      async planRemove(ctx, name) {
        if (!MCP_NAME_RE.test(name))
          return issue("VALIDATION", "Invalid MCP server name.");
        return editSettings(ctx, ctx.paths.files.mcp, [
          { path: ["servers", name], value: undefined },
        ]);
      },
      async planSetEnabled(ctx, name, enabled) {
        if (!MCP_NAME_RE.test(name))
          return issue("VALIDATION", "Invalid MCP server name.");
        const file = ctx.paths.files.mcp;
        if (!(await readSetting(ctx, file, ["servers", name]))) {
          return issue("NOT_FOUND", "MCP server not found.");
        }
        return editSettings(ctx, file, [
          { path: ["servers", name, "enabled"], value: enabled },
        ]);
      },
    },
  };
  return adapter;
}
