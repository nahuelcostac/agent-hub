import { AgentHubError } from "../errors.js";
import { apiErrorSchema, type ErrorCode } from "../model/common.js";
import {
  API_TOKEN_HEADER,
  type ApiRouteName,
  apiRoutes,
  type InspectSkillSourceRequest,
  type PlanMcpImportRequest,
  type PlanMcpRemoveRequest,
  type PlanMcpToggleRequest,
  type PlanMcpUpsertRequest,
  type PlanSkillAssignRequest,
  type PlanSkillInstallRequest,
  type PlanSkillToggleRequest,
  type PlanSkillUninstallRequest,
  type PlanSkillUpdateRequest,
  type RouteResponse,
} from "./routes.js";

export type FetchResponseLike = Pick<
  Response,
  "ok" | "status" | "statusText" | "text"
>;

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<FetchResponseLike>;

export interface ApiClientOptions {
  baseUrl: string;
  token: string;
  fetch?: FetchLike;
}

export interface ApiRequestOptions {
  signal?: AbortSignal;
}

export interface ApiClient {
  getHealth(options?: ApiRequestOptions): Promise<RouteResponse<"getHealth">>;
  listHarnesses(
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"listHarnesses">>;
  refreshHarnesses(
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"refreshHarnesses">>;
  listSkills(options?: ApiRequestOptions): Promise<RouteResponse<"listSkills">>;
  getSkill(
    name: string,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"getSkill">>;
  inspectSkillSource(
    body: InspectSkillSourceRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"inspectSkillSource">>;
  planSkillInstall(
    body: PlanSkillInstallRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planSkillInstall">>;
  planSkillToggle(
    body: PlanSkillToggleRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planSkillToggle">>;
  planSkillAssign(
    body: PlanSkillAssignRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planSkillAssign">>;
  planSkillUninstall(
    body: PlanSkillUninstallRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planSkillUninstall">>;
  listSkillUpdates(
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"listSkillUpdates">>;
  planSkillUpdate(
    body: PlanSkillUpdateRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planSkillUpdate">>;
  listMcpServers(
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"listMcpServers">>;
  planMcpUpsert(
    body: PlanMcpUpsertRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planMcpUpsert">>;
  planMcpToggle(
    body: PlanMcpToggleRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planMcpToggle">>;
  planMcpRemove(
    body: PlanMcpRemoveRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planMcpRemove">>;
  planMcpImport(
    body: PlanMcpImportRequest,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planMcpImport">>;
  getPlan(
    id: string,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"getPlan">>;
  applyPlan(
    id: string,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"applyPlan">>;
  listBackups(
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"listBackups">>;
  getBackup(
    id: string,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"getBackup">>;
  planBackupRestore(
    id: string,
    options?: ApiRequestOptions,
  ): Promise<RouteResponse<"planBackupRestore">>;
}

const PATH_PARAM_RE = /:([A-Za-z0-9_]+)/g;

export function interpolateRoutePath(
  pathTemplate: string,
  params: Record<string, string> = {},
): string {
  return pathTemplate.replace(PATH_PARAM_RE, (_match, paramName: string) => {
    const value = params[paramName];
    if (typeof value !== "string" || value.length === 0) {
      throw new AgentHubError(
        "VALIDATION",
        `Missing required path parameter "${paramName}" for route "${pathTemplate}"`,
        { details: { param: paramName, path: pathTemplate } },
      );
    }
    return encodeURIComponent(value);
  });
}

function statusToFallbackErrorCode(status: number): ErrorCode {
  switch (status) {
    case 400:
      return "VALIDATION";
    case 401:
      return "UNAUTHORIZED";
    case 403:
      return "PATH_FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 410:
      return "PLAN_EXPIRED";
    default:
      return "INTERNAL";
  }
}

function attachStatusToDetails(
  status: number,
  details: unknown,
): Record<string, unknown> {
  if (details === undefined) {
    return { status };
  }
  if (
    typeof details === "object" &&
    details !== null &&
    !Array.isArray(details)
  ) {
    return { ...(details as Record<string, unknown>), status };
  }
  return { status, data: details };
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const normalizedBaseUrl = options.baseUrl.replace(/\/+$/, "");
  const token = options.token;
  const fetchImpl: FetchLike =
    options.fetch ??
    ((input, init) => {
      if (typeof globalThis.fetch !== "function") {
        return Promise.reject(
          new AgentHubError(
            "INTERNAL",
            "Fetch implementation is not available",
          ),
        );
      }
      return globalThis.fetch(input, init);
    });

  async function callRoute<TName extends ApiRouteName>(
    routeName: TName,
    config: {
      params?: Record<string, string>;
      body?: unknown;
      requestOptions?: ApiRequestOptions;
    } = {},
  ): Promise<RouteResponse<TName>> {
    const route = apiRoutes[routeName];
    const resolvedPath = interpolateRoutePath(route.path, config.params);
    const url = `${normalizedBaseUrl}${resolvedPath}`;

    const headers: Record<string, string> = {
      Accept: "application/json",
      [API_TOKEN_HEADER]: token,
    };

    const init: RequestInit = {
      method: route.method,
      headers,
      ...(config.requestOptions?.signal !== undefined
        ? { signal: config.requestOptions.signal }
        : {}),
    };

    if (config.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(config.body);
    }

    let response: FetchResponseLike;
    try {
      response = await fetchImpl(url, init);
    } catch (error) {
      if (error instanceof AgentHubError) {
        throw error;
      }
      throw new AgentHubError(
        "INTERNAL",
        error instanceof Error ? error.message : "Network request failed",
        {
          details: { route: routeName, url },
          cause: error,
        },
      );
    }

    const rawText = await response.text();
    let parsedJson: unknown;
    let jsonParseError: unknown;
    if (rawText.length > 0) {
      try {
        parsedJson = JSON.parse(rawText);
      } catch (error) {
        jsonParseError = error;
      }
    }

    if (!response.ok) {
      const apiErrorParsed = apiErrorSchema.safeParse(parsedJson);
      if (apiErrorParsed.success) {
        const { code, message, details, diagnostics } =
          apiErrorParsed.data.error;
        throw new AgentHubError(code, message, {
          details: attachStatusToDetails(response.status, details),
          ...(diagnostics !== undefined ? { diagnostics } : {}),
        });
      }

      const fallbackMessage = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
      throw new AgentHubError(
        statusToFallbackErrorCode(response.status),
        fallbackMessage,
        {
          details: {
            status: response.status,
            ...(rawText.length > 0 ? { body: rawText } : {}),
          },
          ...(jsonParseError !== undefined ? { cause: jsonParseError } : {}),
        },
      );
    }

    if (rawText.length === 0 || jsonParseError !== undefined) {
      throw new AgentHubError(
        "INTERNAL",
        `Invalid JSON response for ${route.method} ${route.path}`,
        {
          details: {
            status: response.status,
            route: routeName,
            ...(rawText.length > 0 ? { body: rawText } : {}),
          },
          ...(jsonParseError !== undefined ? { cause: jsonParseError } : {}),
        },
      );
    }

    const validated = route.response.safeParse(parsedJson);
    if (!validated.success) {
      throw new AgentHubError(
        "INTERNAL",
        `Invalid response payload for ${route.method} ${route.path}`,
        {
          details: {
            status: response.status,
            route: routeName,
            issues: validated.error.issues,
          },
          cause: validated.error,
        },
      );
    }

    return validated.data as RouteResponse<TName>;
  }

  return {
    getHealth: (requestOptions) => callRoute("getHealth", { requestOptions }),
    listHarnesses: (requestOptions) =>
      callRoute("listHarnesses", { requestOptions }),
    refreshHarnesses: (requestOptions) =>
      callRoute("refreshHarnesses", { requestOptions }),
    listSkills: (requestOptions) => callRoute("listSkills", { requestOptions }),
    getSkill: (name, requestOptions) =>
      callRoute("getSkill", { params: { name }, requestOptions }),
    inspectSkillSource: (body, requestOptions) =>
      callRoute("inspectSkillSource", { body, requestOptions }),
    planSkillInstall: (body, requestOptions) =>
      callRoute("planSkillInstall", { body, requestOptions }),
    planSkillToggle: (body, requestOptions) =>
      callRoute("planSkillToggle", { body, requestOptions }),
    planSkillAssign: (body, requestOptions) =>
      callRoute("planSkillAssign", { body, requestOptions }),
    planSkillUninstall: (body, requestOptions) =>
      callRoute("planSkillUninstall", { body, requestOptions }),
    listSkillUpdates: (requestOptions) =>
      callRoute("listSkillUpdates", { requestOptions }),
    planSkillUpdate: (body, requestOptions) =>
      callRoute("planSkillUpdate", { body, requestOptions }),
    listMcpServers: (requestOptions) =>
      callRoute("listMcpServers", { requestOptions }),
    planMcpUpsert: (body, requestOptions) =>
      callRoute("planMcpUpsert", { body, requestOptions }),
    planMcpToggle: (body, requestOptions) =>
      callRoute("planMcpToggle", { body, requestOptions }),
    planMcpRemove: (body, requestOptions) =>
      callRoute("planMcpRemove", { body, requestOptions }),
    planMcpImport: (body, requestOptions) =>
      callRoute("planMcpImport", { body, requestOptions }),
    getPlan: (id, requestOptions) =>
      callRoute("getPlan", { params: { id }, requestOptions }),
    applyPlan: (id, requestOptions) =>
      callRoute("applyPlan", { params: { id }, requestOptions }),
    listBackups: (requestOptions) =>
      callRoute("listBackups", { requestOptions }),
    getBackup: (id, requestOptions) =>
      callRoute("getBackup", { params: { id }, requestOptions }),
    planBackupRestore: (id, requestOptions) =>
      callRoute("planBackupRestore", { params: { id }, requestOptions }),
  };
}
