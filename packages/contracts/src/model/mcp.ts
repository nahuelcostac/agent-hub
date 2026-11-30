import { z } from "zod";
import {
  diagnosticSchema,
  harnessIdSchema,
  isoDateTimeSchema,
} from "./common.js";

export const MCP_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const mcpNameSchema = z.string().regex(MCP_NAME_RE, {
  message: "MCP server name must match ^[A-Za-z0-9_-]{1,64}$",
});

export const secretValueSchema = z.union([
  z.string(),
  z.object({ fromEnv: z.string().min(1) }),
]);

export type SecretValue = z.infer<typeof secretValueSchema>;

export const mcpTransportSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stdio"),
    command: z.string().min(1),
    args: z.array(z.string()),
    env: z.record(z.string(), secretValueSchema),
    cwd: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal("http"),
    url: z.string().min(1),
    headers: z.record(z.string(), secretValueSchema),
    bearerTokenEnvVar: z.string().min(1).optional(),
  }),
]);

export type McpTransport = z.infer<typeof mcpTransportSchema>;

export const mcpServerSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  transport: mcpTransportSchema,
});

export type McpServer = z.infer<typeof mcpServerSchema>;

export const managedMcpTargetSchema = z.object({
  enabled: z.boolean(),
});

export const managedMcpServerSchema = mcpServerSchema.extend({
  targets: z.record(z.string().min(1), managedMcpTargetSchema),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export type ManagedMcpServer = z.infer<typeof managedMcpServerSchema>;

export const mcpPresenceSchema = z.object({
  harnessId: harnessIdSchema,
  name: z.string().min(1),
  enabled: z.boolean(),
  server: mcpServerSchema,
  nativeExtras: z.record(z.string(), z.unknown()),
  file: z.string().min(1),
  diagnostics: z.array(diagnosticSchema),
});

export type McpPresence = z.infer<typeof mcpPresenceSchema>;

export const catalogMcpHarnessEntrySchema = z.object({
  state: z.enum(["absent", "enabled", "disabled"]),
});

export const catalogMcpServerSchema = z.object({
  name: z.string().min(1),
  managed: z.boolean(),
  server: mcpServerSchema,
  harnesses: z.record(z.string().min(1), catalogMcpHarnessEntrySchema),
  conflicts: z.array(diagnosticSchema),
});

export type CatalogMcpServer = z.infer<typeof catalogMcpServerSchema>;
