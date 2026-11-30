import { z } from "zod";
import { diagnosticSchema, harnessIdSchema } from "./common.js";

export const HARNESS_MCP_TRANSPORTS = ["stdio", "http", "sse"] as const;

export const harnessCapabilitiesSchema = z.object({
  skills: z.object({
    install: z.boolean(),
    toggle: z.boolean(),
  }),
  mcp: z.object({
    transports: z.array(z.enum(HARNESS_MCP_TRANSPORTS)),
    disableInPlace: z.boolean(),
  }),
});

export type HarnessCapabilities = z.infer<typeof harnessCapabilitiesSchema>;

export const harnessInfoSchema = z.object({
  id: harnessIdSchema,
  displayName: z.string().min(1),
  installed: z.boolean(),
  version: z.string().optional(),
  binaryPath: z.string().optional(),
  configRoot: z.string().min(1),
  files: z.record(z.string(), z.string()),
  capabilities: harnessCapabilitiesSchema,
  docsUrl: z.url(),
  diagnostics: z.array(diagnosticSchema),
});

export type HarnessInfo = z.infer<typeof harnessInfoSchema>;
