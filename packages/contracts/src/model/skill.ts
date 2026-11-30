import { z } from "zod";
import {
  diagnosticSchema,
  harnessIdSchema,
  isoDateTimeSchema,
} from "./common.js";

export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export const skillNameSchema = z.string().regex(SKILL_NAME_RE, {
  message: "Skill name must match ^[a-z0-9][a-z0-9._-]{0,63}$",
});

export const skillManifestSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  frontmatter: z.record(z.string(), z.unknown()),
});

export type SkillManifest = z.infer<typeof skillManifestSchema>;

export const skillSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("local"),
    path: z.string().min(1),
    mode: z.enum(["link", "copy"]),
  }),
  z.object({
    kind: z.literal("github"),
    repo: z.string().min(1),
    ref: z.string().min(1).optional(),
    subpath: z.string().optional(),
    commit: z.string().min(1).optional(),
    treeSha: z.string().min(1).optional(),
    url: z.url(),
  }),
  z.object({
    kind: z.literal("skills-cli"),
    lockEntry: z.record(z.string(), z.unknown()),
  }),
  z.object({
    kind: z.literal("unknown"),
  }),
]);

export type SkillSource = z.infer<typeof skillSourceSchema>;

export const managedSkillSchema = z.object({
  name: skillNameSchema,
  manifest: skillManifestSchema,
  source: skillSourceSchema,
  storePath: z.string().min(1),
  contentHash: z.string().min(1),
  installedAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type ManagedSkill = z.infer<typeof managedSkillSchema>;

export const HARNESS_SKILL_STATES = ["absent", "enabled", "disabled"] as const;

export const harnessSkillStateSchema = z.enum(HARNESS_SKILL_STATES);

export type HarnessSkillState = z.infer<typeof harnessSkillStateSchema>;

export const skillPresenceSchema = z.object({
  harnessId: harnessIdSchema,
  name: z.string().min(1),
  dir: z.string().min(1),
  realDir: z.string().min(1),
  isSymlink: z.boolean(),
  state: z.enum(["enabled", "disabled"]),
  readOnly: z.boolean(),
  manifest: skillManifestSchema.optional(),
  diagnostics: z.array(diagnosticSchema),
});

export type SkillPresence = z.infer<typeof skillPresenceSchema>;

export const catalogSkillHarnessEntrySchema = z.object({
  state: harnessSkillStateSchema,
  dir: z.string().min(1).optional(),
  readOnly: z.boolean().optional(),
});

export const catalogSkillSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  managed: z.boolean(),
  source: skillSourceSchema,
  harnesses: z.record(z.string().min(1), catalogSkillHarnessEntrySchema),
  updateAvailable: z.boolean().optional(),
  conflicts: z.array(diagnosticSchema),
});

export type CatalogSkill = z.infer<typeof catalogSkillSchema>;

export const discoveredSkillSchema = z.object({
  name: z.string().min(1),
  relPath: z.string(),
  manifest: skillManifestSchema.optional(),
  files: z.array(z.string()),
  diagnostics: z.array(diagnosticSchema),
});

export type DiscoveredSkill = z.infer<typeof discoveredSkillSchema>;
