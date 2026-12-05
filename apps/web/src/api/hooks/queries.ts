import type {
  AgentHubError,
  ApiRouteName,
  RouteResponse,
} from "@agent-hub/contracts";
import { type UseQueryOptions, useQuery } from "@tanstack/react-query";
import { apiRequest } from "../client.js";

export const queryKeys = {
  harnesses: ["harnesses"],
  skills: ["skills"],
  skill: (name: string) => ["skills", "detail", name] as const,
  skillUpdates: ["skills", "updates"],
  mcpServers: ["mcp"],
  backups: ["backups"],
  plan: (id: string) => ["plans", id] as const,
  health: ["health"],
} as const;

function useApiQuery<Route extends ApiRouteName>(
  options: UseQueryOptions<RouteResponse<Route>, AgentHubError>,
) {
  return useQuery<RouteResponse<Route>, AgentHubError>(options);
}

export function useHarnesses() {
  return useApiQuery<"listHarnesses">({
    queryKey: queryKeys.harnesses,
    queryFn: ({ signal }) => apiRequest((api) => api.listHarnesses({ signal })),
  });
}

export function useSkills() {
  return useApiQuery<"listSkills">({
    queryKey: queryKeys.skills,
    queryFn: ({ signal }) => apiRequest((api) => api.listSkills({ signal })),
  });
}

export function useSkill(name: string) {
  return useApiQuery<"getSkill">({
    queryKey: queryKeys.skill(name),
    enabled: name.length > 0,
    queryFn: ({ signal }) =>
      apiRequest((api) => api.getSkill(name, { signal })),
  });
}

export function useSkillUpdates() {
  return useApiQuery<"listSkillUpdates">({
    queryKey: queryKeys.skillUpdates,
    queryFn: ({ signal }) =>
      apiRequest((api) => api.listSkillUpdates({ signal })),
  });
}

export function useMcpServers() {
  return useApiQuery<"listMcpServers">({
    queryKey: queryKeys.mcpServers,
    queryFn: ({ signal }) =>
      apiRequest((api) => api.listMcpServers({ signal })),
  });
}

export function useBackups() {
  return useApiQuery<"listBackups">({
    queryKey: queryKeys.backups,
    queryFn: ({ signal }) => apiRequest((api) => api.listBackups({ signal })),
  });
}

export function usePlan(id: string) {
  return useApiQuery<"getPlan">({
    queryKey: queryKeys.plan(id),
    enabled: id.length > 0,
    queryFn: ({ signal }) => apiRequest((api) => api.getPlan(id, { signal })),
  });
}

export function useHealth(enabled = true) {
  return useApiQuery<"getHealth">({
    queryKey: queryKeys.health,
    enabled,
    queryFn: ({ signal }) => apiRequest((api) => api.getHealth({ signal })),
  });
}
