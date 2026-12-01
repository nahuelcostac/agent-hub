import {
  AgentHubError,
  type ChangePlan,
  type Diagnostic,
  type HarnessId,
  type ManagedMcpServer,
  MCP_NAME_RE,
  type McpPresence,
  type McpServer,
  type McpServerInput,
  type McpTransport,
  mcpServerSchema,
  type PlanMcpImportRequest,
  type PlanMcpRemoveRequest,
  type PlanMcpToggleRequest,
  type PlanMcpUpsertRequest,
  type PlannedOperation,
  planMcpImportRequestSchema,
  planMcpRemoveRequestSchema,
  planMcpToggleRequestSchema,
  planMcpUpsertRequestSchema,
  type SecretValue,
  type SecretValueInput,
} from "@agent-hub/contracts";
import {
  type AdapterRegistry,
  createAdapterContext,
  type HarnessAdapter,
} from "../adapters/index.js";
import type { PlanStore } from "../apply/index.js";
import { createPathGuard, type Environment } from "../environment/index.js";
import { createPlanningFs, type PlanningFs } from "../planning/index.js";
import type { Registry } from "../registry/index.js";
import {
  collectSecrets,
  redactMcpServer,
  redactText,
} from "../secrets/index.js";

export interface McpServiceOptions {
  env: Environment;
  adapters: AdapterRegistry | readonly HarnessAdapter[];
  registry: Registry;
  planStore: PlanStore;
  now?: () => number;
}

export interface McpService {
  planUpsert(req: PlanMcpUpsertRequest): Promise<ChangePlan>;
  planToggle(req: PlanMcpToggleRequest): Promise<ChangePlan>;
  planRemove(req: PlanMcpRemoveRequest): Promise<ChangePlan>;
  planImport(req: PlanMcpImportRequest): Promise<ChangePlan>;
}

function listAdapters(
  adapters: AdapterRegistry | readonly HarnessAdapter[],
): readonly HarnessAdapter[] {
  return "list" in adapters ? adapters.list() : adapters;
}

function getAdapter(
  adapters: AdapterRegistry | readonly HarnessAdapter[],
  harnessId: HarnessId,
): HarnessAdapter {
  if ("get" in adapters) {
    return adapters.get(harnessId);
  }
  const adapter = adapters.find((entry) => entry.id === harnessId);
  if (!adapter) {
    throw new AgentHubError(
      "NOT_FOUND",
      `Unknown harness adapter: ${harnessId}`,
    );
  }
  return adapter;
}

function formatErrorMessage(
  error: unknown,
  knownSecrets: readonly string[] = [],
): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String(error);
  return redactText(raw, knownSecrets);
}

function redactDiagnostic(
  diagnostic: Diagnostic,
  knownSecrets: readonly string[],
): Diagnostic {
  return {
    ...diagnostic,
    message: redactText(diagnostic.message, knownSecrets),
    ...(diagnostic.path !== undefined
      ? { path: redactText(diagnostic.path, knownSecrets) }
      : {}),
    ...(diagnostic.field !== undefined
      ? { field: redactText(diagnostic.field, knownSecrets) }
      : {}),
  };
}

function toCanonicalMcpServer(server: McpServer): McpServer {
  return {
    name: server.name,
    ...(server.description !== undefined
      ? { description: server.description }
      : {}),
    transport: structuredClone(server.transport),
  };
}

function cloneSecretValue(value: SecretValue): SecretValue {
  return typeof value === "string" ? value : { fromEnv: value.fromEnv };
}

function isKeepMarker(value: SecretValueInput): value is { keep: true } {
  return (
    typeof value === "object" &&
    value !== null &&
    "keep" in value &&
    value.keep === true
  );
}

function secretValuesEqual(a: SecretValue, b: SecretValue): boolean {
  if (typeof a === "string" && typeof b === "string") {
    return a === b;
  }
  if (typeof a === "object" && typeof b === "object") {
    return a.fromEnv === b.fromEnv;
  }
  return false;
}

function stringArraysEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function formatRedactedSecretValue(value: SecretValue | undefined): string {
  if (value === undefined) return "<unset>";
  if (typeof value === "string") return JSON.stringify(value);
  return `{ fromEnv: ${JSON.stringify(value.fromEnv)} }`;
}

interface ServerDiff {
  fields: string[];
  details: string[];
}

function diffSecretRecords(
  fieldPrefix: "transport.env" | "transport.headers",
  rawA: Readonly<Record<string, SecretValue>>,
  rawB: Readonly<Record<string, SecretValue>>,
  redactedA: Readonly<Record<string, SecretValue>>,
  redactedB: Readonly<Record<string, SecretValue>>,
): string[] {
  const keys = [...new Set([...Object.keys(rawA), ...Object.keys(rawB)])].sort(
    (a, b) => (a < b ? -1 : a > b ? 1 : 0),
  );
  const details: string[] = [];

  for (const key of keys) {
    const valA = Object.hasOwn(rawA, key) ? rawA[key] : undefined;
    const valB = Object.hasOwn(rawB, key) ? rawB[key] : undefined;
    if (
      valA !== undefined &&
      valB !== undefined &&
      secretValuesEqual(valA, valB)
    ) {
      continue;
    }
    const redA = Object.hasOwn(redactedA, key) ? redactedA[key] : undefined;
    const redB = Object.hasOwn(redactedB, key) ? redactedB[key] : undefined;
    const formattedA = formatRedactedSecretValue(redA);
    const formattedB = formatRedactedSecretValue(redB);
    if (formattedA === formattedB) {
      details.push(`${fieldPrefix}.${key} (values differ: ${formattedA})`);
    } else {
      details.push(`${fieldPrefix}.${key} (${formattedA} vs ${formattedB})`);
    }
  }

  return details;
}

function diffMcpServers(a: McpServer, b: McpServer): ServerDiff {
  const fields: string[] = [];
  const details: string[] = [];
  const redactedA = redactMcpServer(a);
  const redactedB = redactMcpServer(b);

  if (
    a.description !== undefined &&
    b.description !== undefined &&
    a.description !== b.description
  ) {
    fields.push("description");
    details.push(
      `description (${JSON.stringify(redactedA.description)} vs ${JSON.stringify(redactedB.description)})`,
    );
  }

  const ta = a.transport;
  const tb = b.transport;
  const rta = redactedA.transport;
  const rtb = redactedB.transport;

  if (ta.type !== tb.type) {
    fields.push("transport.type");
    details.push(`transport.type ("${ta.type}" vs "${tb.type}")`);
    return { fields, details };
  }

  if (
    ta.type === "stdio" &&
    tb.type === "stdio" &&
    rta.type === "stdio" &&
    rtb.type === "stdio"
  ) {
    if (ta.command !== tb.command) {
      fields.push("transport.command");
      details.push(
        `transport.command (${JSON.stringify(rta.command)} vs ${JSON.stringify(rtb.command)})`,
      );
    }
    if (!stringArraysEqual(ta.args, tb.args)) {
      fields.push("transport.args");
      details.push(
        `transport.args (${JSON.stringify(rta.args)} vs ${JSON.stringify(rtb.args)})`,
      );
    }
    const envDetails = diffSecretRecords(
      "transport.env",
      ta.env,
      tb.env,
      rta.env,
      rtb.env,
    );
    if (envDetails.length > 0) {
      fields.push("transport.env");
      details.push(...envDetails);
    }
    if (ta.cwd !== tb.cwd) {
      fields.push("transport.cwd");
      details.push(
        `transport.cwd (${JSON.stringify(rta.cwd ?? null)} vs ${JSON.stringify(rtb.cwd ?? null)})`,
      );
    }
    return { fields, details };
  }

  if (
    ta.type === "http" &&
    tb.type === "http" &&
    rta.type === "http" &&
    rtb.type === "http"
  ) {
    if (ta.url !== tb.url) {
      fields.push("transport.url");
      details.push(
        `transport.url (${JSON.stringify(rta.url)} vs ${JSON.stringify(rtb.url)})`,
      );
    }
    const headerDetails = diffSecretRecords(
      "transport.headers",
      ta.headers,
      tb.headers,
      rta.headers,
      rtb.headers,
    );
    if (headerDetails.length > 0) {
      fields.push("transport.headers");
      details.push(...headerDetails);
    }
    if (ta.bearerTokenEnvVar !== tb.bearerTokenEnvVar) {
      fields.push("transport.bearerTokenEnvVar");
      details.push(
        `transport.bearerTokenEnvVar (${JSON.stringify(rta.bearerTokenEnvVar ?? null)} vs ${JSON.stringify(rtb.bearerTokenEnvVar ?? null)})`,
      );
    }
    return { fields, details };
  }

  return { fields, details };
}

function collectInputSecrets(server: McpServerInput): string[] {
  const transport: McpTransport =
    server.transport.type === "stdio"
      ? {
          type: "stdio",
          command: server.transport.command,
          args: server.transport.args,
          env: Object.fromEntries(
            Object.entries(server.transport.env).filter(
              (entry): entry is [string, SecretValue] =>
                !isKeepMarker(entry[1]),
            ),
          ),
          ...(server.transport.cwd !== undefined
            ? { cwd: server.transport.cwd }
            : {}),
        }
      : {
          type: "http",
          url: server.transport.url,
          headers: Object.fromEntries(
            Object.entries(server.transport.headers).filter(
              (entry): entry is [string, SecretValue] =>
                !isKeepMarker(entry[1]),
            ),
          ),
          ...(server.transport.bearerTokenEnvVar !== undefined
            ? { bearerTokenEnvVar: server.transport.bearerTokenEnvVar }
            : {}),
        };

  return collectSecrets([{ name: server.name, transport }]);
}

function resolveSecretRecord(
  serverName: string,
  fieldPrefix: "transport.env" | "transport.headers",
  inputRecord: Readonly<Record<string, SecretValueInput>>,
  existingRecords: readonly Readonly<Record<string, SecretValue>>[],
): Record<string, SecretValue> {
  const resolved: Record<string, SecretValue> = {};

  for (const [key, value] of Object.entries(inputRecord)) {
    if (!isKeepMarker(value)) {
      resolved[key] = cloneSecretValue(value);
      continue;
    }

    let kept: SecretValue | undefined;
    for (const candidate of existingRecords) {
      if (Object.hasOwn(candidate, key)) {
        kept = candidate[key];
        break;
      }
    }

    if (kept === undefined) {
      const field = `${fieldPrefix}.${key}`;
      const message = `Cannot keep value for "${field}" because MCP server "${serverName}" has no existing value to preserve.`;
      throw new AgentHubError("VALIDATION", message, {
        diagnostics: [
          {
            code: "MCP_SECRET_KEEP_MISSING",
            severity: "error",
            message,
            field,
          },
        ],
      });
    }

    resolved[key] = cloneSecretValue(kept);
  }

  return resolved;
}

function resolveServerInput(
  input: McpServerInput,
  existingManaged: ManagedMcpServer | undefined,
  existingPresences: readonly McpPresence[],
): McpServer {
  const existingSources: McpServer[] = [];
  if (existingManaged) {
    existingSources.push(existingManaged);
  } else {
    for (const presence of existingPresences) {
      existingSources.push(presence.server);
    }
  }

  if (input.transport.type === "stdio") {
    if (input.transport.command.trim().length === 0) {
      const message = `MCP server "${input.name}" command must not be empty.`;
      throw new AgentHubError("VALIDATION", message, {
        diagnostics: [
          {
            code: "VALIDATION",
            severity: "error",
            message,
            field: "server.transport.command",
          },
        ],
      });
    }
    if (
      input.transport.cwd !== undefined &&
      input.transport.cwd.trim().length === 0
    ) {
      const message = `MCP server "${input.name}" cwd must not be empty.`;
      throw new AgentHubError("VALIDATION", message, {
        diagnostics: [
          {
            code: "VALIDATION",
            severity: "error",
            message,
            field: "server.transport.cwd",
          },
        ],
      });
    }

    const existingEnvRecords = existingSources.flatMap((source) =>
      source.transport.type === "stdio" ? [source.transport.env] : [],
    );
    const env = resolveSecretRecord(
      input.name,
      "transport.env",
      input.transport.env,
      existingEnvRecords,
    );

    return {
      name: input.name,
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
      transport: {
        type: "stdio",
        command: input.transport.command,
        args: [...input.transport.args],
        env,
        ...(input.transport.cwd !== undefined
          ? { cwd: input.transport.cwd }
          : {}),
      },
    };
  }

  if (input.transport.url.trim().length === 0) {
    const message = `MCP server "${input.name}" URL must not be empty.`;
    throw new AgentHubError("VALIDATION", message, {
      diagnostics: [
        {
          code: "VALIDATION",
          severity: "error",
          message,
          field: "server.transport.url",
        },
      ],
    });
  }

  if (
    input.transport.bearerTokenEnvVar !== undefined &&
    input.transport.bearerTokenEnvVar.trim().length === 0
  ) {
    const message = `MCP server "${input.name}" bearerTokenEnvVar must not be empty.`;
    throw new AgentHubError("VALIDATION", message, {
      diagnostics: [
        {
          code: "VALIDATION",
          severity: "error",
          message,
          field: "server.transport.bearerTokenEnvVar",
        },
      ],
    });
  }

  const existingHeaderRecords = existingSources.flatMap((source) =>
    source.transport.type === "http" ? [source.transport.headers] : [],
  );
  const headers = resolveSecretRecord(
    input.name,
    "transport.headers",
    input.transport.headers,
    existingHeaderRecords,
  );

  return {
    name: input.name,
    ...(input.description !== undefined
      ? { description: input.description }
      : {}),
    transport: {
      type: "http",
      url: input.transport.url,
      headers,
      ...(input.transport.bearerTokenEnvVar !== undefined
        ? { bearerTokenEnvVar: input.transport.bearerTokenEnvVar }
        : {}),
    },
  };
}

function throwZodValidationError(
  contextMessage: string,
  issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }>,
): never {
  const diagnostics: Diagnostic[] = issues.map((issue) => {
    const field = issue.path.map((segment) => String(segment)).join(".");
    return {
      code: "VALIDATION",
      severity: "error",
      message: redactText(issue.message, []),
      ...(field.length > 0 ? { field } : {}),
    };
  });
  throw new AgentHubError("VALIDATION", contextMessage, { diagnostics });
}

interface ObservedAdapterMcp {
  presences: McpPresence[];
  diagnostics: Diagnostic[];
}

async function observeAdapterMcp(
  env: Environment,
  adapter: HarnessAdapter,
  fs: PlanningFs,
): Promise<ObservedAdapterMcp> {
  try {
    const ctx = createAdapterContext(env, adapter, fs);
    const presences = await adapter.mcp.list(ctx);
    return { presences, diagnostics: [] };
  } catch (error) {
    if (error instanceof AgentHubError) {
      const diagnostics = error.diagnostics?.length
        ? error.diagnostics.map((diag) => ({
            ...diag,
            harnessId: diag.harnessId ?? adapter.id,
          }))
        : [
            {
              code: error.code,
              severity: "error" as const,
              message: formatErrorMessage(error),
              harnessId: adapter.id,
            },
          ];
      return { presences: [], diagnostics };
    }
    return {
      presences: [],
      diagnostics: [
        {
          code: "ADAPTER_ERROR",
          severity: "error",
          message: `Adapter "${adapter.id}" failed during mcp.list: ${formatErrorMessage(error)}`,
          harnessId: adapter.id,
        },
      ],
    };
  }
}

export function createMcpService({
  env,
  adapters,
  registry,
  planStore,
  now = Date.now,
}: McpServiceOptions): McpService {
  function createServicePlanningFs(
    adapterList: readonly HarnessAdapter[],
  ): PlanningFs {
    const paths = adapterList.map((adapter) => adapter.resolvePaths(env));
    const guard = createPathGuard({
      writableRoots: [
        env.agentHubHome,
        ...paths.flatMap(({ writableRoots }) => writableRoots),
      ],
      neverTouch: paths.flatMap(({ neverTouch }) => neverTouch),
      sandboxRoot: env.sandbox ? env.homeDir : undefined,
    });
    return createPlanningFs(env, guard);
  }

  return {
    async planUpsert(req: PlanMcpUpsertRequest): Promise<ChangePlan> {
      const parsed = planMcpUpsertRequestSchema.safeParse(req);
      if (!parsed.success) {
        throwZodValidationError(
          "Invalid MCP upsert request.",
          parsed.error.issues,
        );
      }

      const { server: serverInput, targets } = parsed.data;
      const adapterList = listAdapters(adapters);

      // Verify all requested target harness IDs are registered.
      for (const harnessId of Object.keys(targets)) {
        getAdapter(adapters, harnessId);
      }

      const fs = createServicePlanningFs(adapterList);
      const registryData = await registry.read(fs);
      const existingManaged = registryData.mcpServers[serverInput.name];

      const presencesByHarness = new Map<HarnessId, McpPresence>();
      const allPresencesForName: McpPresence[] = [];
      for (const adapter of adapterList) {
        const observed = await observeAdapterMcp(env, adapter, fs);
        const match = observed.presences.find(
          (entry) => entry.name === serverInput.name,
        );
        if (match) {
          presencesByHarness.set(adapter.id, match);
          allPresencesForName.push(match);
        }
      }

      const isExisting =
        existingManaged !== undefined || allPresencesForName.length > 0;
      if (!isExisting && !MCP_NAME_RE.test(serverInput.name)) {
        const message = `Invalid MCP server name "${serverInput.name}". New names must match ${MCP_NAME_RE.source}.`;
        throw new AgentHubError("VALIDATION", message, {
          diagnostics: [
            {
              code: "MCP_NAME_INVALID",
              severity: "error",
              message,
              field: "server.name",
            },
          ],
        });
      }

      const resolvedServer = resolveServerInput(
        serverInput,
        existingManaged,
        allPresencesForName,
      );
      const validatedServer = mcpServerSchema.safeParse(resolvedServer);
      if (!validatedServer.success) {
        throwZodValidationError(
          "Invalid MCP server configuration.",
          validatedServer.error.issues,
        );
      }

      const canonicalServer = validatedServer.data;
      const knownSecrets = [
        ...collectSecrets([
          canonicalServer,
          ...(existingManaged ? [existingManaged] : []),
          ...allPresencesForName.map((entry) => entry.server),
        ]),
        ...collectInputSecrets(serverInput),
      ];

      const normalizedTargets: ManagedMcpServer["targets"] = {};
      for (const adapter of adapterList) {
        const target = Object.hasOwn(targets, adapter.id)
          ? targets[adapter.id]
          : undefined;
        if (target) {
          normalizedTargets[adapter.id] = { enabled: target.enabled };
        }
      }

      const timestamp = new Date(now()).toISOString();
      const nextManaged: ManagedMcpServer = {
        ...toCanonicalMcpServer(canonicalServer),
        targets: normalizedTargets,
        createdAt: existingManaged?.createdAt ?? timestamp,
        updatedAt: timestamp,
      };

      const operations: PlannedOperation[] = [];
      const diagnostics: Diagnostic[] = [];

      for (const adapter of adapterList) {
        const target = Object.hasOwn(normalizedTargets, adapter.id)
          ? normalizedTargets[adapter.id]
          : undefined;
        const prevPresence = presencesByHarness.get(adapter.id);
        const prevTarget = existingManaged?.targets[adapter.id];

        if (target) {
          const { enabled } = target;
          if (
            !adapter.capabilities.mcp.transports.includes(
              canonicalServer.transport.type,
            )
          ) {
            diagnostics.push({
              code: "MCP_TRANSPORT_UNSUPPORTED",
              severity: "error",
              message: `Harness "${adapter.displayName}" does not support "${canonicalServer.transport.type}" MCP transport.`,
              harnessId: adapter.id,
              field: "transport.type",
            });
            continue;
          }

          const ctx = createAdapterContext(env, adapter, fs);
          const adapterDiags = await adapter.mcp.planUpsert(
            ctx,
            canonicalServer,
            { enabled },
          );
          diagnostics.push(
            ...adapterDiags.map((diag) => redactDiagnostic(diag, knownSecrets)),
          );

          const hadEntry =
            prevPresence !== undefined || prevTarget !== undefined;
          const wasEnabled = prevPresence?.enabled ?? prevTarget?.enabled;
          let summary: string;
          if (!enabled) {
            if (!hadEntry) {
              summary = `Add server '${canonicalServer.name}' to ${adapter.displayName} (disabled)`;
            } else if (wasEnabled) {
              summary = `Disable '${canonicalServer.name}' in ${adapter.displayName}`;
            } else {
              summary = `Update server '${canonicalServer.name}' in ${adapter.displayName} (disabled)`;
            }
          } else if (!hadEntry) {
            summary = `Add server '${canonicalServer.name}' to ${adapter.displayName}`;
          } else {
            summary = `Update server '${canonicalServer.name}' in ${adapter.displayName}`;
          }

          operations.push({
            kind: "mcp.upsert",
            summary,
            harnessId: adapter.id,
            subject: canonicalServer.name,
          });
        } else if (prevTarget !== undefined || prevPresence !== undefined) {
          const ctx = createAdapterContext(env, adapter, fs);
          const adapterDiags = await adapter.mcp.planRemove(
            ctx,
            canonicalServer.name,
          );
          diagnostics.push(
            ...adapterDiags.map((diag) => redactDiagnostic(diag, knownSecrets)),
          );
          operations.push({
            kind: "mcp.remove",
            summary: `Remove server '${canonicalServer.name}' from ${adapter.displayName}`,
            harnessId: adapter.id,
            subject: canonicalServer.name,
          });
        }
      }

      if (operations.length === 0) {
        operations.push({
          kind: "mcp.upsert",
          summary: existingManaged
            ? `Update server '${canonicalServer.name}' in registry`
            : `Save server '${canonicalServer.name}' to registry`,
          subject: canonicalServer.name,
        });
      }

      registry.write(fs, {
        ...registryData,
        mcpServers: {
          ...registryData.mcpServers,
          [canonicalServer.name]: nextManaged,
        },
      });

      const changes = await fs.changes();
      return planStore.create({ operations, changes, diagnostics });
    },

    async planToggle(req: PlanMcpToggleRequest): Promise<ChangePlan> {
      const parsed = planMcpToggleRequestSchema.safeParse(req);
      if (!parsed.success) {
        throwZodValidationError(
          "Invalid MCP toggle request.",
          parsed.error.issues,
        );
      }

      const { name, harnessId, enabled } = parsed.data;
      const adapterList = listAdapters(adapters);
      const adapter = getAdapter(adapters, harnessId);

      const fs = createServicePlanningFs(adapterList);
      const registryData = await registry.read(fs);
      const managed = registryData.mcpServers[name];

      const observed = await observeAdapterMcp(env, adapter, fs);
      const presence = observed.presences.find((entry) => entry.name === name);
      const knownSecrets = collectSecrets([
        ...(managed ? [managed] : []),
        ...(presence ? [presence.server] : []),
      ]);

      const operations: PlannedOperation[] = [
        {
          kind: "mcp.toggle",
          summary: enabled
            ? `Enable '${name}' in ${adapter.displayName}`
            : `Disable '${name}' in ${adapter.displayName}`,
          harnessId: adapter.id,
          subject: name,
        },
      ];
      const diagnostics: Diagnostic[] = observed.diagnostics.map((diag) =>
        redactDiagnostic(diag, knownSecrets),
      );

      if (diagnostics.some((diag) => diag.severity === "error")) {
        return planStore.create({ operations, changes: [], diagnostics });
      }

      const ctx = createAdapterContext(env, adapter, fs);

      if (!adapter.capabilities.mcp.disableInPlace) {
        if (enabled) {
          if (managed && !presence) {
            if (
              !adapter.capabilities.mcp.transports.includes(
                managed.transport.type,
              )
            ) {
              diagnostics.push({
                code: "MCP_TRANSPORT_UNSUPPORTED",
                severity: "error",
                message: `Harness "${adapter.displayName}" does not support "${managed.transport.type}" MCP transport.`,
                harnessId: adapter.id,
                field: "transport.type",
              });
            } else {
              const adapterDiags = await adapter.mcp.planUpsert(
                ctx,
                toCanonicalMcpServer(managed),
                { enabled: true },
              );
              diagnostics.push(
                ...adapterDiags.map((diag) =>
                  redactDiagnostic(diag, knownSecrets),
                ),
              );
            }
          } else if (presence) {
            const adapterDiags = await adapter.mcp.planSetEnabled(
              ctx,
              name,
              true,
            );
            diagnostics.push(
              ...adapterDiags.map((diag) =>
                redactDiagnostic(diag, knownSecrets),
              ),
            );
          } else {
            diagnostics.push({
              code: "MCP_DEFINITION_REQUIRED",
              severity: "error",
              message: `Cannot enable MCP server "${name}" in ${adapter.displayName} without a managed definition in the registry.`,
              harnessId: adapter.id,
              field: "name",
            });
          }
        } else if (presence) {
          const adapterDiags = await adapter.mcp.planSetEnabled(
            ctx,
            name,
            false,
          );
          diagnostics.push(
            ...adapterDiags.map((diag) => redactDiagnostic(diag, knownSecrets)),
          );
        } else if (!managed) {
          diagnostics.push({
            code: "NOT_FOUND",
            severity: "error",
            message: `MCP server "${name}" was not found in ${adapter.displayName}.`,
            harnessId: adapter.id,
            field: "name",
          });
        }
      } else if (presence) {
        const adapterDiags = await adapter.mcp.planSetEnabled(
          ctx,
          name,
          enabled,
        );
        diagnostics.push(
          ...adapterDiags.map((diag) => redactDiagnostic(diag, knownSecrets)),
        );
      } else if (managed) {
        if (
          !adapter.capabilities.mcp.transports.includes(managed.transport.type)
        ) {
          diagnostics.push({
            code: "MCP_TRANSPORT_UNSUPPORTED",
            severity: "error",
            message: `Harness "${adapter.displayName}" does not support "${managed.transport.type}" MCP transport.`,
            harnessId: adapter.id,
            field: "transport.type",
          });
        } else {
          const adapterDiags = await adapter.mcp.planUpsert(
            ctx,
            toCanonicalMcpServer(managed),
            { enabled },
          );
          diagnostics.push(
            ...adapterDiags.map((diag) => redactDiagnostic(diag, knownSecrets)),
          );
        }
      } else {
        const adapterDiags = await adapter.mcp.planSetEnabled(
          ctx,
          name,
          enabled,
        );
        if (adapterDiags.length > 0) {
          diagnostics.push(
            ...adapterDiags.map((diag) => redactDiagnostic(diag, knownSecrets)),
          );
        } else {
          diagnostics.push({
            code: "NOT_FOUND",
            severity: "error",
            message: `MCP server "${name}" was not found in ${adapter.displayName}.`,
            harnessId: adapter.id,
            field: "name",
          });
        }
      }

      const hasError = diagnostics.some((diag) => diag.severity === "error");
      if (!hasError && managed) {
        const currentTarget = managed.targets[adapter.id];
        if (!currentTarget || currentTarget.enabled !== enabled) {
          const timestamp = new Date(now()).toISOString();
          registry.write(fs, {
            ...registryData,
            mcpServers: {
              ...registryData.mcpServers,
              [name]: {
                ...managed,
                targets: {
                  ...managed.targets,
                  [adapter.id]: { enabled },
                },
                updatedAt: timestamp,
              },
            },
          });
        }
      }

      const changes = await fs.changes();
      return planStore.create({ operations, changes, diagnostics });
    },

    async planRemove(req: PlanMcpRemoveRequest): Promise<ChangePlan> {
      const parsed = planMcpRemoveRequestSchema.safeParse(req);
      if (!parsed.success) {
        throwZodValidationError(
          "Invalid MCP remove request.",
          parsed.error.issues,
        );
      }

      const { name, harnesses } = parsed.data;
      const adapterList = listAdapters(adapters);
      const removeFromAllAndRegistry = harnesses === undefined;

      const targetAdapters: HarnessAdapter[] = removeFromAllAndRegistry
        ? [...adapterList]
        : [...new Set(harnesses)].map((harnessId) =>
            getAdapter(adapters, harnessId),
          );

      const fs = createServicePlanningFs(adapterList);
      const registryData = await registry.read(fs);
      const managed = registryData.mcpServers[name];

      const presencesByHarness = new Map<HarnessId, McpPresence>();
      for (const adapter of targetAdapters) {
        const observed = await observeAdapterMcp(env, adapter, fs);
        const match = observed.presences.find((entry) => entry.name === name);
        if (match) {
          presencesByHarness.set(adapter.id, match);
        }
      }

      const knownSecrets = collectSecrets([
        ...(managed ? [managed] : []),
        ...[...presencesByHarness.values()].map((entry) => entry.server),
      ]);

      const operations: PlannedOperation[] = [];
      const diagnostics: Diagnostic[] = [];

      for (const adapter of targetAdapters) {
        const hadPresence = presencesByHarness.has(adapter.id);
        const hadTarget =
          managed !== undefined && Object.hasOwn(managed.targets, adapter.id);

        if (hadPresence || hadTarget || !removeFromAllAndRegistry) {
          const ctx = createAdapterContext(env, adapter, fs);
          const adapterDiags = await adapter.mcp.planRemove(ctx, name);
          diagnostics.push(
            ...adapterDiags.map((diag) => redactDiagnostic(diag, knownSecrets)),
          );
          if (hadPresence || hadTarget) {
            operations.push({
              kind: "mcp.remove",
              summary: `Remove server '${name}' from ${adapter.displayName}`,
              harnessId: adapter.id,
              subject: name,
            });
          }
        }
      }

      if (managed) {
        if (removeFromAllAndRegistry) {
          const nextServers = { ...registryData.mcpServers };
          delete nextServers[name];
          registry.write(fs, {
            ...registryData,
            mcpServers: nextServers,
          });
          operations.push({
            kind: "mcp.remove",
            summary: `Remove server '${name}' from registry`,
            subject: name,
          });
        } else {
          const removedIds = new Set(targetAdapters.map((a) => a.id));
          let changedTargets = false;
          const nextTargets: ManagedMcpServer["targets"] = {};
          for (const [id, target] of Object.entries(managed.targets)) {
            if (removedIds.has(id)) {
              changedTargets = true;
            } else {
              nextTargets[id] = target;
            }
          }
          if (changedTargets) {
            registry.write(fs, {
              ...registryData,
              mcpServers: {
                ...registryData.mcpServers,
                [name]: {
                  ...managed,
                  targets: nextTargets,
                  updatedAt: new Date(now()).toISOString(),
                },
              },
            });
          }
        }
      }

      const changes = await fs.changes();
      return planStore.create({ operations, changes, diagnostics });
    },

    async planImport(req: PlanMcpImportRequest): Promise<ChangePlan> {
      const parsed = planMcpImportRequestSchema.safeParse(req);
      if (!parsed.success) {
        throwZodValidationError(
          "Invalid MCP import request.",
          parsed.error.issues,
        );
      }

      const uniqueNames = [...new Set(parsed.data.names)];
      const adapterList = listAdapters(adapters);
      const displayNameById = new Map<HarnessId, string>(
        adapterList.map((adapter) => [adapter.id, adapter.displayName]),
      );

      const fs = createServicePlanningFs(adapterList);
      const registryData = await registry.read(fs);

      const presencesByName = new Map<string, McpPresence[]>();
      const diagnostics: Diagnostic[] = [];

      for (const adapter of adapterList) {
        const observed = await observeAdapterMcp(env, adapter, fs);
        diagnostics.push(...observed.diagnostics);
        for (const presence of observed.presences) {
          const list = presencesByName.get(presence.name);
          if (list) {
            list.push(presence);
          } else {
            presencesByName.set(presence.name, [presence]);
          }
        }
      }

      const allObservedServers: McpServer[] = [
        ...Object.values(registryData.mcpServers),
        ...[...presencesByName.values()].flat().map((entry) => entry.server),
      ];
      const knownSecrets = collectSecrets(allObservedServers);

      const operations: PlannedOperation[] = [];
      const nextMcpServers: Record<string, ManagedMcpServer> = {
        ...registryData.mcpServers,
      };
      const timestamp = new Date(now()).toISOString();
      let importedCount = 0;

      for (const name of uniqueNames) {
        const existingManaged = registryData.mcpServers[name];
        const presences = presencesByName.get(name) ?? [];

        if (existingManaged) {
          diagnostics.push({
            code: "MCP_ALREADY_MANAGED",
            severity: "info",
            message: `MCP server "${name}" is already managed in the registry.`,
            field: "names",
          });
          continue;
        }

        const base = presences[0];
        if (!base) {
          diagnostics.push({
            code: "NOT_FOUND",
            severity: "error",
            message: `MCP server "${name}" was not found in any harness.`,
            field: "names",
          });
          continue;
        }

        for (const presence of presences) {
          for (const diag of presence.diagnostics) {
            diagnostics.push(redactDiagnostic(diag, knownSecrets));
          }
        }

        let hasConflict = false;
        const baseDisplayName =
          displayNameById.get(base.harnessId) ?? base.harnessId;

        for (const other of presences.slice(1)) {
          const diff = diffMcpServers(base.server, other.server);
          if (diff.fields.length > 0) {
            hasConflict = true;
            const otherDisplayName =
              displayNameById.get(other.harnessId) ?? other.harnessId;
            const rawMessage = `MCP server "${name}" has conflicting definitions between ${baseDisplayName} and ${otherDisplayName}: ${diff.details.join("; ")}.`;
            diagnostics.push({
              code: "CONFLICT",
              severity: "error",
              message: redactText(rawMessage, knownSecrets),
              harnessId: other.harnessId,
              path: other.file,
              field: diff.fields[0],
            });
          }
        }

        if (hasConflict) {
          continue;
        }

        const targets: ManagedMcpServer["targets"] = {};
        let description: string | undefined;
        for (const presence of presences) {
          targets[presence.harnessId] = { enabled: presence.enabled };
          if (
            description === undefined &&
            presence.server.description !== undefined
          ) {
            description = presence.server.description;
          }
        }

        nextMcpServers[name] = {
          name,
          ...(description !== undefined ? { description } : {}),
          transport: structuredClone(base.server.transport),
          targets,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        importedCount += 1;

        const harnessLabels = presences
          .map(
            (entry) => displayNameById.get(entry.harnessId) ?? entry.harnessId,
          )
          .join(", ");
        operations.push({
          kind: "mcp.import",
          summary: `Import server '${name}' from ${harnessLabels}`,
          subject: name,
        });
      }

      const sanitizedDiagnostics = diagnostics.map((diag) =>
        redactDiagnostic(diag, knownSecrets),
      );
      const hasBlockingError = sanitizedDiagnostics.some(
        (diag) => diag.severity === "error",
      );

      if (!hasBlockingError && importedCount > 0) {
        registry.write(fs, {
          ...registryData,
          mcpServers: nextMcpServers,
        });
      }

      const changes = await fs.changes();
      return planStore.create({
        operations,
        changes,
        diagnostics: sanitizedDiagnostics,
      });
    },
  };
}
