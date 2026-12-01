import type { McpTransport } from "@agent-hub/contracts";
import { t } from "../../../i18n/index.js";
import type { messages } from "./messages.js";

export type McpListMessageKey = keyof typeof messages;

export function formatMessage(
  key: McpListMessageKey,
  values: Record<string, string | number>,
): string {
  return t(key).replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}

/**
 * Formats a concise, secret-safe summary for an MCP server transport.
 * Environment variables and HTTP headers are intentionally excluded from the
 * list summary; any embedded URL credentials are also stripped defensively.
 */
export function formatTransportSummary(transport: McpTransport): string {
  if (transport.type === "stdio") {
    return [transport.command, ...transport.args].join(" ");
  }

  try {
    const parsed = new URL(transport.url);
    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
      return parsed.toString();
    }
    return transport.url;
  } catch {
    return transport.url;
  }
}

export function getTransportLabel(transport: McpTransport): string {
  return t(
    transport.type === "stdio"
      ? "mcpListTransportStdio"
      : "mcpListTransportHttp",
  );
}
