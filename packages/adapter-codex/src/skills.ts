import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { editToml, parseToml, type TomlOperation } from "@agent-hub/config-io";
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
import { isTomlTable } from "./mcp-mapping.js";

const meta = { harnessId: "codex" };
const rulePath = ["skills", "config"];

type SkillRule = { index: number; enabled: boolean } & (
  | { name: string }
  | { file: string }
);

function diagnostic(
  code: string,
  message: string,
  path: string,
  severity: Diagnostic["severity"] = "error",
): Diagnostic {
  return { ...meta, code, message, path, severity };
}

function isWithin(root: string, file: string): boolean {
  const suffix = relative(root, file);
  return (
    suffix !== ".." && !suffix.startsWith(`..${sep}`) && !isAbsolute(suffix)
  );
}

async function realpath(ctx: AdapterContext, path: string) {
  try {
    return await ctx.fs.realpath(path);
  } catch (error) {
    // A symlink loop has no canonical path.
    if (error instanceof AgentHubError && error.code === "VALIDATION")
      return null;
    throw error;
  }
}

async function protectedReadRoots(ctx: AdapterContext, legacyDir?: string) {
  const { extraSkillDirs, neverTouch } = ctx.paths;
  const paths = [
    ...neverTouch.filter((path) => path !== legacyDir),
    ...extraSkillDirs.map(({ dir }) => join(dir, ".system")),
  ];
  const canonical = await Promise.all(paths.map((path) => realpath(ctx, path)));
  return [...paths, ...canonical.filter((path) => path !== null)];
}

async function readConfig(ctx: AdapterContext) {
  const file = ctx.paths.files.config;
  const entry = await ctx.fs.lstat(file);
  if (entry && entry.kind !== "file") {
    return {
      error: diagnostic(
        entry.kind === "symlink" ? "PATH_FORBIDDEN" : "VALIDATION",
        "Codex config.toml must be a regular file.",
        file,
      ),
    };
  }
  const canonicalFile = entry && (await realpath(ctx, file));
  if (canonicalFile) {
    const home = (await realpath(ctx, ctx.env.homeDir)) ?? ctx.env.homeDir;
    if (
      (ctx.env.sandbox && !isWithin(home, canonicalFile)) ||
      (await protectedReadRoots(ctx)).some((root) =>
        isWithin(root, canonicalFile),
      )
    ) {
      return {
        error: diagnostic(
          "PATH_FORBIDDEN",
          "Codex config.toml is at a protected path.",
          file,
        ),
      };
    }
  }

  const text = (await ctx.fs.readText(file)) ?? "";
  const parsed = parseToml(text);
  if ("code" in parsed) {
    return { error: { ...parsed, ...meta, path: file } };
  }
  const skills = parsed.value.skills;
  const config = isTomlTable(skills) ? skills.config : undefined;
  if (
    (skills !== undefined && !isTomlTable(skills)) ||
    (config !== undefined && !Array.isArray(config))
  ) {
    return {
      error: diagnostic(
        "SKILL_CONFIG_INVALID",
        "Codex skills.config must be an array of tables.",
        file,
      ),
    };
  }

  const rules: SkillRule[] = [];
  const diagnostics: Diagnostic[] = [];
  for (const [index, rule] of (config ?? []).entries()) {
    if (isTomlTable(rule) && typeof rule.enabled === "boolean") {
      const { enabled, name, path } = rule;
      if (path === undefined && typeof name === "string" && name.trim()) {
        rules.push({ index, name: name.trim(), enabled });
        continue;
      }
      if (
        name === undefined &&
        typeof path === "string" &&
        isAbsolute(path) &&
        !path.includes("\0")
      ) {
        rules.push({
          index,
          file: (await realpath(ctx, path)) ?? path,
          enabled,
        });
        continue;
      }
    }
    diagnostics.push(
      diagnostic(
        "SKILL_CONFIG_INVALID_RULE",
        `Ignoring skills.config entry ${index + 1}. Specify either an absolute path or a name and a boolean enabled value.`,
        file,
        "warning",
      ),
    );
  }
  return { file, text, rules, diagnostics };
}

function validateName(skillsDir: string, name: string, installing = false) {
  if (
    !name ||
    name.startsWith(".") ||
    /[/\\\0]/.test(name) ||
    (installing && !SKILL_NAME_RE.test(name))
  ) {
    return [
      diagnostic(
        "SKILL_NAME_INVALID",
        "Invalid skill directory name.",
        skillsDir,
      ),
    ];
  }
  return [];
}

async function readSkill(
  ctx: AdapterContext,
  root: string,
  name: string,
  protectedPaths: string[],
) {
  const dir = join(root, name);
  const entry = await ctx.fs.lstat(dir);
  if (entry?.kind !== "dir" && entry?.kind !== "symlink") return;
  const realDir = await realpath(ctx, dir);
  const file = join(dir, "SKILL.md");
  const canonicalFile = realDir && (await realpath(ctx, file));
  if (
    protectedPaths.some(
      (path) =>
        (realDir !== null && isWithin(path, realDir)) ||
        (canonicalFile !== null && isWithin(path, canonicalFile)),
    )
  )
    return;

  const text = canonicalFile ? await ctx.fs.readText(file) : null;
  const parsed = text === null ? undefined : parseSkillMd(text);
  const diagnostics = parsed?.diagnostics.map((item) => ({
    ...item,
    ...meta,
    path: file,
  })) ?? [diagnostic("SKILL_MD_MISSING", "Could not read SKILL.md.", file)];
  const manifest = parsed?.manifest;
  if (manifest) {
    const mismatch = validateSkillDirName(name, manifest);
    if (mismatch) diagnostics.push({ ...mismatch, ...meta, path: file });
  }
  return {
    presence: {
      ...meta,
      name,
      dir,
      realDir: realDir ?? dir,
      isSymlink: entry.kind === "symlink",
      ...(manifest && { manifest }),
      diagnostics,
    },
    file,
    canonicalFile,
    // Codex uses the manifest name for its native name selectors.
    nativeName: manifest?.name ?? name,
  };
}

function matchingRules(rules: SkillRule[], name: string, file: string) {
  return rules.filter((rule) =>
    "file" in rule ? rule.file === file : rule.name === name,
  );
}

async function list(ctx: AdapterContext): Promise<SkillPresence[]> {
  const config = await readConfig(ctx);
  const presences: SkillPresence[] = [];
  const roots = [
    { dir: ctx.paths.skillsDir, readOnly: false },
    ...ctx.paths.extraSkillDirs,
  ];
  for (const { dir, readOnly } of roots) {
    const protectedPaths = await protectedReadRoots(
      ctx,
      readOnly ? dir : undefined,
    );
    const realRoot = await realpath(ctx, dir);
    if (!realRoot || protectedPaths.some((path) => isWithin(path, realRoot)))
      continue;
    for (const name of await ctx.fs.readdir(dir)) {
      if (name.startsWith(".")) continue;
      const skill = await readSkill(ctx, dir, name, protectedPaths);
      if (!skill) continue;
      const { presence, nativeName, file, canonicalFile } = skill;
      const diagnostics = [
        ...presence.diagnostics,
        ...(config.error ? [config.error] : config.diagnostics),
      ];
      if (readOnly) {
        diagnostics.push(
          diagnostic(
            "SKILL_LEGACY_DIRECTORY",
            "This skill is in the legacy Codex skills directory and is read-only.",
            presence.dir,
            "warning",
          ),
        );
      }
      const rule = matchingRules(
        config.rules ?? [],
        nativeName,
        canonicalFile ?? file,
      ).at(-1);
      presences.push({
        ...presence,
        readOnly,
        state: rule?.enabled === false ? "disabled" : "enabled",
        diagnostics,
      });
    }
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
      const canonicalTarget = await realpath(ctx, target);
      if (canonicalTarget && canonicalTarget === (await realpath(ctx, dir)))
        return [];
    }
    return [
      diagnostic("CONFLICT", "The skill destination already exists.", dir),
    ];
  }
  ctx.fs.symlink(targetDir, dir, meta);
  return [];
}

function removeRules(indexes: Set<number>): TomlOperation {
  // The range editor visits the array tables in declaration order.
  let index = 0;
  return {
    op: "removeArrayTableWhere",
    path: rulePath,
    predicate: () => indexes.has(index++),
  };
}

function appendRule(file: string, enabled: boolean): TomlOperation {
  return {
    op: "appendArrayTable",
    path: rulePath,
    value: { path: file, enabled },
  };
}

function planConfigEdit(
  ctx: AdapterContext,
  { file, text }: { file: string; text: string },
  operations: TomlOperation[],
): Diagnostic | undefined {
  if (operations.length === 0) return;
  const edited = editToml(text, operations);
  if (typeof edited !== "string") return { ...edited, ...meta, path: file };
  if (edited !== text) ctx.fs.writeText(file, edited, meta);
}

async function findLegacySkill(ctx: AdapterContext, name: string) {
  for (const root of ctx.paths.extraSkillDirs) {
    if (!root.readOnly) continue;
    const dir = join(root.dir, name);
    const entry = await ctx.fs.lstat(dir);
    if (entry?.kind === "dir" || entry?.kind === "symlink") return dir;
  }
}

async function planUninstall(
  ctx: AdapterContext,
  name: string,
): Promise<Diagnostic[]> {
  const { skillsDir } = ctx.paths;
  const diagnostics = validateName(skillsDir, name);
  if (diagnostics.length) return diagnostics;
  const dir = join(skillsDir, name);
  const entry = await ctx.fs.lstat(dir);
  if (!entry) {
    const legacy = await findLegacySkill(ctx, name);
    return legacy
      ? [
          diagnostic(
            "SKILL_NOT_MANAGED",
            "Legacy Codex skills are read-only.",
            legacy,
          ),
        ]
      : [];
  }
  if (entry.kind !== "symlink") {
    return [
      diagnostic(
        "SKILL_NOT_MANAGED",
        "Only linked skills can be uninstalled.",
        dir,
      ),
    ];
  }

  const config = await readConfig(ctx);
  if (config.error) return [config.error];
  const file = join(dir, "SKILL.md");
  const canonicalFile = (await realpath(ctx, file)) ?? file;
  const indexes = new Set(
    config.rules.flatMap((rule) =>
      "file" in rule && rule.file === canonicalFile ? [rule.index] : [],
    ),
  );
  const error = planConfigEdit(
    ctx,
    config,
    indexes.size ? [removeRules(indexes)] : [],
  );
  if (error) return [...config.diagnostics, error];
  ctx.fs.remove(dir, meta);
  return config.diagnostics;
}

async function planSetEnabled(
  ctx: AdapterContext,
  name: string,
  enabled: boolean,
): Promise<Diagnostic[]> {
  const { skillsDir } = ctx.paths;
  const diagnostics = validateName(skillsDir, name);
  if (diagnostics.length) return diagnostics;
  const skill = await readSkill(
    ctx,
    skillsDir,
    name,
    await protectedReadRoots(ctx),
  );
  if (!skill) {
    const legacy = await findLegacySkill(ctx, name);
    return legacy
      ? [
          diagnostic(
            "SKILL_READ_ONLY",
            "Legacy Codex skills are read-only.",
            legacy,
          ),
        ]
      : [
          diagnostic(
            "NOT_FOUND",
            "Codex skill not found.",
            join(skillsDir, name),
          ),
        ];
  }
  const { file, canonicalFile, nativeName } = skill;
  if (!canonicalFile)
    return [diagnostic("SKILL_MD_MISSING", "Could not read SKILL.md.", file)];
  const config = await readConfig(ctx);
  if (config.error) return [config.error];
  const matches = matchingRules(config.rules, nativeName, canonicalFile);
  if ((matches.at(-1)?.enabled ?? true) === enabled) return config.diagnostics;

  const operations: TomlOperation[] = [];
  if (!enabled) {
    operations.push(appendRule(file, false));
  } else {
    // Keep earlier disables already superseded by an enable or a name rule.
    // This restores the original TOML when undoing an appended disable.
    const indexes = new Set<number>();
    let rule = matches.at(-1);
    while (rule?.enabled === false && "file" in rule) {
      indexes.add(rule.index);
      matches.pop();
      rule = matches.at(-1);
    }
    if (indexes.size) operations.push(removeRules(indexes));
    if (rule?.enabled === false) {
      operations.push(appendRule(file, true));
      config.diagnostics.push(
        diagnostic(
          "SKILL_NAME_RULE_OVERRIDDEN",
          "A Codex name rule disables this skill. A path rule enables only this skill.",
          config.file,
          "warning",
        ),
      );
    }
  }
  const error = planConfigEdit(ctx, config, operations);
  return error ? [...config.diagnostics, error] : config.diagnostics;
}

export const codexSkills: HarnessAdapter["skills"] = {
  list,
  planInstall,
  planUninstall,
  planSetEnabled,
};
