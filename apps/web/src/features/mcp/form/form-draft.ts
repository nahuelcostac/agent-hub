import {
  type CatalogMcpServer,
  MCP_NAME_RE,
  type McpTransportInput,
  type PlanMcpUpsertRequest,
  planMcpUpsertRequestSchema,
  type SecretValue,
  type SecretValueInput,
} from "@agent-hub/contracts";
import type { MessageKey } from "../../../i18n/index.js";

const REDACTION_MASK = "••••";

export type ValueMode = "keep" | "env" | "literal";

export interface ValueRow {
  id: number;
  key: string;
  mode: ValueMode;
  value: string;
  canKeep?: boolean;
  sourceChosen?: boolean;
}

export interface ArgumentRow {
  id: number;
  value: string;
  hidden?: boolean;
}

export interface Draft {
  name: string;
  description: string;
  type: McpTransportInput["type"];
  command: string;
  args: ArgumentRow[];
  cwd: string;
  env: ValueRow[];
  url: string;
  urlHidden: boolean;
  headers: ValueRow[];
  bearer: string;
  targets: PlanMcpUpsertRequest["targets"];
}

export type FieldErrors = Partial<Record<string, MessageKey>>;

// Keep this suggestion aligned with the key patterns used for API redaction.
export function suggestsEnvironmentReference(key: string) {
  const segments = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return (
    /^(authorization|proxy-authorization|cookie|set-cookie)$/i.test(key) ||
    /secret|password|passwd|credential/i.test(key) ||
    ["token", "key", "apikey", "pat"].includes(segments.at(-1) ?? "")
  );
}

function valueRows(values: Record<string, SecretValue>): ValueRow[] {
  return Object.entries(values).map(([key, value], id) => {
    if (typeof value !== "string") {
      return { id, key, mode: "env", value: value.fromEnv, sourceChosen: true };
    }
    if (value.startsWith(REDACTION_MASK) || suggestsEnvironmentReference(key)) {
      return { id, key, mode: "keep", value: "", canKeep: true };
    }
    return { id, key, mode: "literal", value, sourceChosen: true };
  });
}

export function createDraft(entry?: CatalogMcpServer): Draft {
  const transport = entry?.server.transport;
  const stdio = transport?.type === "stdio" ? transport : undefined;
  const http = transport?.type === "http" ? transport : undefined;
  const urlHidden = http?.url.startsWith(REDACTION_MASK) ?? false;
  return {
    name: entry?.name ?? "",
    description: entry?.server.description ?? "",
    type: transport?.type ?? "stdio",
    command: stdio?.command ?? "",
    args:
      stdio?.args.map((value, id) =>
        value.includes(REDACTION_MASK)
          ? { id, value: "", hidden: true }
          : { id, value },
      ) ?? [],
    cwd: stdio?.cwd ?? "",
    env: valueRows(stdio?.env ?? {}),
    url: urlHidden ? "" : (http?.url ?? ""),
    urlHidden,
    headers: valueRows(http?.headers ?? {}),
    bearer: http?.bearerTokenEnvVar ?? "",
    targets: Object.fromEntries(
      Object.entries(entry?.harnesses ?? {})
        .filter(([, item]) => item.state !== "absent")
        .map(([id, item]) => [id, { enabled: item.state === "enabled" }]),
    ),
  };
}

function valueRecord(rows: ValueRow[], errors: FieldErrors) {
  const values = new Map<string, SecretValueInput>();
  for (const row of rows) {
    const key = row.key;
    if (!key.trim()) errors[`key-${row.id}`] = "mcpFormRequiredKey";
    else if (key === "__proto__") errors[`key-${row.id}`] = "mcpFormInvalidKey";
    else if (values.has(key)) errors[`key-${row.id}`] = "mcpFormDuplicateKey";

    if (row.mode === "env" && !row.value.trim()) {
      errors[`value-${row.id}`] = "mcpFormRequiredReference";
    }
    if (row.mode === "literal" && row.canKeep && !row.value) {
      errors[`value-${row.id}`] = "mcpFormRedactedField";
    }
    if (row.mode === "keep") values.set(key, { keep: true });
    else if (row.mode === "env") values.set(key, { fromEnv: row.value });
    else values.set(key, row.value);
  }
  return Object.fromEntries(values);
}

export function validateDraft(
  draft: Draft,
  editing: boolean,
  servers: CatalogMcpServer[],
) {
  const errors: FieldErrors = {};
  if (!editing) {
    if (!MCP_NAME_RE.test(draft.name)) errors.name = "mcpFormInvalidName";
    else if (servers.some(({ name }) => name === draft.name)) {
      errors.name = "mcpFormDuplicateName";
    }
    if (Object.keys(draft.targets).length === 0) {
      errors.targets = "mcpFormRequiredHarness";
    }
  }

  let transport: McpTransportInput;
  if (draft.type === "stdio") {
    if (!draft.command.trim()) errors.command = "mcpFormRequiredCommand";
    for (const arg of draft.args) {
      if (arg.hidden && !arg.value)
        errors[`arg-${arg.id}`] = "mcpFormRedactedField";
    }
    transport = {
      type: "stdio",
      command: draft.command,
      args: draft.args.map(({ value }) => value),
      cwd: draft.cwd.trim() ? draft.cwd : undefined,
      env: valueRecord(draft.env, errors),
    };
  } else {
    if (!draft.url.trim()) {
      errors.url = draft.urlHidden
        ? "mcpFormRedactedField"
        : "mcpFormRequiredUrl";
    }
    transport = {
      type: "http",
      url: draft.url,
      bearerTokenEnvVar: draft.bearer.trim() || undefined,
      headers: valueRecord(draft.headers, errors),
    };
  }

  const parsed = planMcpUpsertRequestSchema.safeParse({
    server: {
      name: draft.name,
      description: draft.description || undefined,
      transport,
    },
    targets: draft.targets,
  });
  if (Object.keys(errors).length > 0) return { errors };
  if (!parsed.success)
    return { errors: { form: "mcpFormInvalidConfig" } satisfies FieldErrors };
  return { request: parsed.data };
}
