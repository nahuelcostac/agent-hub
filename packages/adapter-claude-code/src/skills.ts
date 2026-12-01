import { dirname, join, relative, resolve, sep } from "node:path";
import { editJson, parseJsonStrict, readJsonPath } from "@agent-hub/config-io";
import {
  AgentHubError,
  type Diagnostic,
  SKILL_NAME_RE,
  type SkillPresence,
} from "@agent-hub/contracts";
import {
  type AdapterContext,
  type HarnessAdapter,
  parseSkillMd,
  validateSkillDirName,
} from "@agent-hub/core";
import { CLAUDE_CODE_ID, isPlainRecord } from "./mcp-mapping.js";

const overridesKey = "skillOverrides";
const emptySettings = "{\n}\n";
const meta = { harnessId: CLAUDE_CODE_ID };

function skillError(code: string, message: string, path: string): Diagnostic {
  return { ...meta, code, message, path, severity: "error" };
}

function isSynced(name: string): boolean {
  return name.toLowerCase() === "synced";
}

function validateName(
  skillsDir: string,
  name: string,
  installing = false,
): Diagnostic[] {
  if (isSynced(name)) {
    return [
      skillError(
        "PATH_FORBIDDEN",
        "The synced skills directory is reserved by Claude Code.",
        join(skillsDir, "synced"),
      ),
    ];
  }
  // Existing Claude Code skills can have names outside Agent Hub's install rules.
  if (
    !name ||
    name.startsWith(".") ||
    /[/\\\0]/.test(name) ||
    (installing && !SKILL_NAME_RE.test(name))
  ) {
    return [
      skillError(
        "SKILL_NAME_INVALID",
        "Invalid skill directory name.",
        skillsDir,
      ),
    ];
  }
  return [];
}

async function readSettings(ctx: AdapterContext) {
  const file = ctx.paths.files.settings;
  if (!file) {
    throw new AgentHubError(
      "INTERNAL",
      "Claude Code settings path is missing.",
    );
  }
  const text = await ctx.fs.readText(file);
  const parsed = parseJsonStrict(text ?? undefined);
  if ("code" in parsed) {
    return { diagnostic: skillError(parsed.code, parsed.message, file) };
  }
  if (!isPlainRecord(parsed.value)) {
    return {
      diagnostic: skillError(
        "JSON_INVALID",
        "Claude Code settings must be a JSON object.",
        file,
      ),
    };
  }
  const overrides = Object.hasOwn(parsed.value, overridesKey)
    ? parsed.value[overridesKey]
    : undefined;
  if (overrides !== undefined && !isPlainRecord(overrides)) {
    return {
      diagnostic: skillError(
        "JSON_INVALID",
        "The skillOverrides setting must be an object.",
        file,
      ),
    };
  }
  return { file, text, overrides };
}

async function list(ctx: AdapterContext): Promise<SkillPresence[]> {
  const { skillsDir } = ctx.paths;
  const names = (await ctx.fs.readdir(skillsDir)).filter(
    (name) => !name.startsWith(".") && !isSynced(name),
  );
  if (names.length === 0) return [];
  const settings = await readSettings(ctx);
  const configRoot =
    (await ctx.fs.realpath(ctx.paths.configRoot)) ?? ctx.paths.configRoot;
  const protectedPaths = ctx.paths.neverTouch.map((path) =>
    join(configRoot, relative(ctx.paths.configRoot, path)),
  );
  const presences: SkillPresence[] = [];

  for (const name of names) {
    const dir = join(skillsDir, name);
    const entry = await ctx.fs.lstat(dir);
    if (entry?.kind !== "dir" && entry?.kind !== "symlink") continue;

    const realDir = await ctx.fs.realpath(dir);
    const file = join(dir, "SKILL.md");
    const realFile = realDir && (await ctx.fs.realpath(file));
    if (
      realFile &&
      protectedPaths.some(
        (path) => realFile === path || realFile.startsWith(path + sep),
      )
    )
      continue;

    const text = realFile ? await ctx.fs.readText(file) : null;
    const parsed = text === null ? undefined : parseSkillMd(text);
    const diagnostics = parsed?.diagnostics.map((diagnostic) => ({
      ...diagnostic,
      ...meta,
      path: file,
    })) ?? [skillError("SKILL_MD_MISSING", "Could not read SKILL.md.", file)];
    const manifest = parsed?.manifest;
    if (manifest) {
      const mismatch = validateSkillDirName(name, manifest);
      if (mismatch) diagnostics.push({ ...mismatch, ...meta, path: file });
    }
    if (settings.diagnostic) diagnostics.push(settings.diagnostic);

    presences.push({
      ...meta,
      name,
      dir,
      realDir: realDir ?? dir,
      isSymlink: entry.kind === "symlink",
      state: settings.overrides?.[name] === "off" ? "disabled" : "enabled",
      readOnly: false,
      ...(manifest && { manifest }),
      diagnostics,
    });
  }
  return presences;
}

async function planInstall(
  ctx: AdapterContext,
  { name, targetDir }: { name: string; targetDir: string },
): Promise<Diagnostic[]> {
  const diagnostics = validateName(ctx.paths.skillsDir, name, true);
  if (diagnostics.length) return diagnostics;
  const dir = join(ctx.paths.skillsDir, name);
  if (await ctx.fs.exists(dir)) {
    const link = await ctx.fs.readlink(dir);
    if (link !== null) {
      const target = resolve(dirname(dir), targetDir);
      if (resolve(dirname(dir), link) === target) return [];
      const realTarget = await ctx.fs.realpath(target);
      if (realTarget !== null && realTarget === (await ctx.fs.realpath(dir)))
        return [];
    }
    return [
      skillError("CONFLICT", "The skill destination already exists.", dir),
    ];
  }
  ctx.fs.symlink(targetDir, dir, meta);
  return [];
}

async function planOverride(
  ctx: AdapterContext,
  name: string,
  action: "enable" | "disable" | "remove",
): Promise<Diagnostic[]> {
  const settings = await readSettings(ctx);
  if (settings.diagnostic) return [settings.diagnostic];
  const { file, text, overrides } = settings;
  const path = [overridesKey, name];
  const current =
    overrides && Object.hasOwn(overrides, name) ? overrides[name] : undefined;
  const disabling = action === "disable";
  if (disabling ? current === "off" : current === undefined) return [];
  if (action === "enable" && current !== "off") return [];

  let editPath = path;
  let value: unknown = disabling ? "off" : undefined;
  if (!disabling && text !== null) {
    // The overlay can distinguish an object added by this plan from one on disk.
    const settingsPath = await ctx.fs.realpath(file);
    const change = (await ctx.fs.changes()).find(
      (change) => change.path === settingsPath && change.after === text,
    );
    if (change?.before !== undefined) {
      const before = change.before;
      if (action === "enable") {
        const disabled = editJson(before ?? emptySettings, [
          { path, value: "off" },
        ]);
        if (disabled === text) {
          if (before === null) ctx.fs.remove(file, meta);
          else ctx.fs.writeText(file, before, meta);
          return [];
        }
        const original = readJsonPath(before ?? undefined, path);
        if ("value" in original && original.value !== "off")
          value = original.value;
      }
      if (
        value === undefined &&
        overrides &&
        Object.keys(overrides).length === 1
      ) {
        const original = readJsonPath(before ?? undefined, [overridesKey]);
        if ("value" in original && original.value === undefined)
          editPath = [overridesKey];
      }
    }
  }

  // Removing the last override drops the now-empty object, so re-enabling a skill
  // disabled by an earlier plan restores settings.json to its pre-disable shape.
  if (
    !disabling &&
    value === undefined &&
    overrides &&
    Object.keys(overrides).length === 1
  ) {
    editPath = [overridesKey];
  }

  const edited = editJson(text ?? emptySettings, [{ path: editPath, value }]);
  if (typeof edited !== "string") {
    return [skillError(edited.code, edited.message, file)];
  }
  if (edited !== text) ctx.fs.writeText(file, edited, meta);
  return [];
}

async function planUninstall(
  ctx: AdapterContext,
  name: string,
): Promise<Diagnostic[]> {
  const diagnostics = validateName(ctx.paths.skillsDir, name);
  if (diagnostics.length) return diagnostics;
  const dir = join(ctx.paths.skillsDir, name);
  const entry = await ctx.fs.lstat(dir);
  if (!entry) return [];
  if (entry.kind !== "symlink") {
    return [
      skillError(
        "SKILL_NOT_MANAGED",
        "Only linked skills can be uninstalled.",
        dir,
      ),
    ];
  }
  const overrideDiagnostics = await planOverride(ctx, name, "remove");
  if (overrideDiagnostics.length === 0) ctx.fs.remove(dir, meta);
  return overrideDiagnostics;
}

export const claudeCodeSkillsAdapter: HarnessAdapter["skills"] = {
  list,
  planInstall,
  planUninstall,
  async planSetEnabled(ctx, name, enabled) {
    const diagnostics = validateName(ctx.paths.skillsDir, name);
    if (diagnostics.length) return diagnostics;
    return planOverride(ctx, name, enabled ? "enable" : "disable");
  },
};
