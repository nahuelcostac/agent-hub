import { z } from "zod";
import { backupSummarySchema } from "../model/backup.js";
import { diagnosticSchema, harnessIdSchema } from "../model/common.js";
import { harnessInfoSchema } from "../model/harness.js";
import {
  catalogMcpServerSchema,
  managedMcpTargetSchema,
  secretValueSchema,
} from "../model/mcp.js";
import { applyResultSchema, changePlanSchema } from "../model/plan.js";
import {
  catalogSkillSchema,
  discoveredSkillSchema,
  skillSourceSchema,
} from "../model/skill.js";

export const API_BASE_PATH = "/api" as const;
export const API_TOKEN_HEADER = "X-Agent-Hub-Token" as const;

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiRouteDefinition<
  TMethod extends HttpMethod = HttpMethod,
  TPath extends string = string,
  TRequest extends z.ZodType | undefined = z.ZodType | undefined,
  TResponse extends z.ZodType = z.ZodType,
> {
  readonly method: TMethod;
  readonly path: TPath;
  readonly request?: TRequest;
  readonly response: TResponse;
}

// ---------- health ----------

export const healthResponseSchema = z.object({
  ok: z.literal(true),
  version: z.string().min(1),
  sandbox: z.boolean(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

// ---------- harnesses ----------

export const harnessesResponseSchema = z.array(harnessInfoSchema);

export type HarnessesResponse = z.infer<typeof harnessesResponseSchema>;

// ---------- skills ----------

export const skillsResponseSchema = z.array(catalogSkillSchema);

export type SkillsResponse = z.infer<typeof skillsResponseSchema>;

export const skillDetailResponseSchema = catalogSkillSchema.extend({
  files: z.array(z.string()),
  skillMd: z.string(),
});

export type SkillDetailResponse = z.infer<typeof skillDetailResponseSchema>;

export const skillSourceInspectInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("local"),
    path: z.string().min(1),
  }),
  z.object({
    kind: z.literal("github"),
    input: z.string().min(1),
  }),
]);

export type SkillSourceInspectInput = z.infer<
  typeof skillSourceInspectInputSchema
>;

export const inspectSkillSourceRequestSchema = z.object({
  source: skillSourceInspectInputSchema,
});

export type InspectSkillSourceRequest = z.infer<
  typeof inspectSkillSourceRequestSchema
>;

export const inspectSkillSourceResponseSchema = z.object({
  sourceId: z.string().min(1),
  resolved: skillSourceSchema,
  skills: z.array(discoveredSkillSchema),
});

export type InspectSkillSourceResponse = z.infer<
  typeof inspectSkillSourceResponseSchema
>;

export const planSkillInstallRequestSchema = z.object({
  sourceId: z.string().min(1),
  skills: z.array(z.string().min(1)),
  harnesses: z.array(harnessIdSchema),
  mode: z.enum(["link", "copy"]).optional(),
});

export type PlanSkillInstallRequest = z.infer<
  typeof planSkillInstallRequestSchema
>;

export const planSkillToggleRequestSchema = z.object({
  name: z.string().min(1),
  harnessId: harnessIdSchema,
  enabled: z.boolean(),
});

export type PlanSkillToggleRequest = z.infer<
  typeof planSkillToggleRequestSchema
>;

export const planSkillAssignRequestSchema = z.object({
  name: z.string().min(1),
  harnessId: harnessIdSchema,
  installed: z.boolean(),
});

export type PlanSkillAssignRequest = z.infer<
  typeof planSkillAssignRequestSchema
>;

export const planSkillUninstallRequestSchema = z.object({
  name: z.string().min(1),
});

export type PlanSkillUninstallRequest = z.infer<
  typeof planSkillUninstallRequestSchema
>;

export const skillUpdateEntrySchema = z.object({
  name: z.string().min(1),
  current: z.string().optional(),
  latest: z.string().optional(),
  updateAvailable: z.boolean(),
  diagnostics: z.array(diagnosticSchema),
});

export type SkillUpdateEntry = z.infer<typeof skillUpdateEntrySchema>;

export const skillUpdatesResponseSchema = z.array(skillUpdateEntrySchema);

export type SkillUpdatesResponse = z.infer<typeof skillUpdatesResponseSchema>;

export const planSkillUpdateRequestSchema = z.object({
  names: z.array(z.string().min(1)),
});

export type PlanSkillUpdateRequest = z.infer<
  typeof planSkillUpdateRequestSchema
>;

// ---------- MCP ----------

export const secretValueInputSchema = z.union([
  secretValueSchema,
  z.object({ keep: z.literal(true) }),
]);

export type SecretValueInput = z.infer<typeof secretValueInputSchema>;

export const mcpTransportInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stdio"),
    command: z.string().min(1),
    args: z.array(z.string()),
    env: z.record(z.string(), secretValueInputSchema),
    cwd: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal("http"),
    url: z.string().min(1),
    headers: z.record(z.string(), secretValueInputSchema),
    bearerTokenEnvVar: z.string().min(1).optional(),
  }),
]);

export type McpTransportInput = z.infer<typeof mcpTransportInputSchema>;

export const mcpServerInputSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  transport: mcpTransportInputSchema,
});

export type McpServerInput = z.infer<typeof mcpServerInputSchema>;

export const mcpServersResponseSchema = z.array(catalogMcpServerSchema);

export type McpServersResponse = z.infer<typeof mcpServersResponseSchema>;

export const planMcpUpsertRequestSchema = z.object({
  server: mcpServerInputSchema,
  targets: z.record(z.string().min(1), managedMcpTargetSchema),
});

export type PlanMcpUpsertRequest = z.infer<typeof planMcpUpsertRequestSchema>;

export const planMcpToggleRequestSchema = z.object({
  name: z.string().min(1),
  harnessId: harnessIdSchema,
  enabled: z.boolean(),
});

export type PlanMcpToggleRequest = z.infer<typeof planMcpToggleRequestSchema>;

export const planMcpRemoveRequestSchema = z.object({
  name: z.string().min(1),
  harnesses: z.array(harnessIdSchema).optional(),
});

export type PlanMcpRemoveRequest = z.infer<typeof planMcpRemoveRequestSchema>;

export const planMcpImportRequestSchema = z.object({
  names: z.array(z.string().min(1)),
});

export type PlanMcpImportRequest = z.infer<typeof planMcpImportRequestSchema>;

// ---------- backups ----------

export const backupsResponseSchema = z.array(backupSummarySchema);

export type BackupsResponse = z.infer<typeof backupsResponseSchema>;

// ---------- route table (INTERFACES.md §2) ----------

export const apiRoutes = {
  getHealth: {
    method: "GET",
    path: "/api/health",
    response: healthResponseSchema,
  },
  listHarnesses: {
    method: "GET",
    path: "/api/harnesses",
    response: harnessesResponseSchema,
  },
  refreshHarnesses: {
    method: "POST",
    path: "/api/harnesses/refresh",
    response: harnessesResponseSchema,
  },
  listSkills: {
    method: "GET",
    path: "/api/skills",
    response: skillsResponseSchema,
  },
  getSkill: {
    method: "GET",
    path: "/api/skills/:name",
    response: skillDetailResponseSchema,
  },
  inspectSkillSource: {
    method: "POST",
    path: "/api/skills/sources/inspect",
    request: inspectSkillSourceRequestSchema,
    response: inspectSkillSourceResponseSchema,
  },
  planSkillInstall: {
    method: "POST",
    path: "/api/skills/plan/install",
    request: planSkillInstallRequestSchema,
    response: changePlanSchema,
  },
  planSkillToggle: {
    method: "POST",
    path: "/api/skills/plan/toggle",
    request: planSkillToggleRequestSchema,
    response: changePlanSchema,
  },
  planSkillAssign: {
    method: "POST",
    path: "/api/skills/plan/assign",
    request: planSkillAssignRequestSchema,
    response: changePlanSchema,
  },
  planSkillUninstall: {
    method: "POST",
    path: "/api/skills/plan/uninstall",
    request: planSkillUninstallRequestSchema,
    response: changePlanSchema,
  },
  listSkillUpdates: {
    method: "GET",
    path: "/api/skills/updates",
    response: skillUpdatesResponseSchema,
  },
  planSkillUpdate: {
    method: "POST",
    path: "/api/skills/plan/update",
    request: planSkillUpdateRequestSchema,
    response: changePlanSchema,
  },
  listMcpServers: {
    method: "GET",
    path: "/api/mcp",
    response: mcpServersResponseSchema,
  },
  planMcpUpsert: {
    method: "POST",
    path: "/api/mcp/plan/upsert",
    request: planMcpUpsertRequestSchema,
    response: changePlanSchema,
  },
  planMcpToggle: {
    method: "POST",
    path: "/api/mcp/plan/toggle",
    request: planMcpToggleRequestSchema,
    response: changePlanSchema,
  },
  planMcpRemove: {
    method: "POST",
    path: "/api/mcp/plan/remove",
    request: planMcpRemoveRequestSchema,
    response: changePlanSchema,
  },
  planMcpImport: {
    method: "POST",
    path: "/api/mcp/plan/import",
    request: planMcpImportRequestSchema,
    response: changePlanSchema,
  },
  getPlan: {
    method: "GET",
    path: "/api/plans/:id",
    response: changePlanSchema,
  },
  applyPlan: {
    method: "POST",
    path: "/api/plans/:id/apply",
    response: applyResultSchema,
  },
  listBackups: {
    method: "GET",
    path: "/api/backups",
    response: backupsResponseSchema,
  },
  getBackup: {
    method: "GET",
    path: "/api/backups/:id",
    response: backupSummarySchema,
  },
  planBackupRestore: {
    method: "POST",
    path: "/api/backups/:id/plan-restore",
    response: changePlanSchema,
  },
} as const satisfies Record<string, ApiRouteDefinition>;

export type ApiRoutes = typeof apiRoutes;
export type ApiRouteName = keyof ApiRoutes;

export type RouteRequest<TName extends ApiRouteName> =
  ApiRoutes[TName] extends { readonly request: z.ZodType }
    ? z.infer<ApiRoutes[TName]["request"]>
    : undefined;

export type RouteResponse<TName extends ApiRouteName> = z.infer<
  ApiRoutes[TName]["response"]
>;
