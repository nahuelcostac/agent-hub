import type {
  AgentHubError,
  ApiClient,
  ApplyResult,
} from "@agent-hub/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../client.js";
import { queryKeys } from "./queries.js";

function useApiMutation<Input, Output>(
  selectMethod: (api: ApiClient) => (input: Input) => Promise<Output>,
) {
  return useMutation<Output, AgentHubError, Input>({
    mutationFn: (input) => apiRequest((api) => selectMethod(api)(input)),
  });
}

export function useInspectSkillSource() {
  return useApiMutation((api) => api.inspectSkillSource);
}

export function usePlanSkillInstall() {
  return useApiMutation((api) => api.planSkillInstall);
}

export function usePlanSkillToggle() {
  return useApiMutation((api) => api.planSkillToggle);
}

export function usePlanSkillAssign() {
  return useApiMutation((api) => api.planSkillAssign);
}

export function usePlanSkillUninstall() {
  return useApiMutation((api) => api.planSkillUninstall);
}

export function usePlanSkillUpdate() {
  return useApiMutation((api) => api.planSkillUpdate);
}

export function usePlanMcpUpsert() {
  return useApiMutation((api) => api.planMcpUpsert);
}

export function usePlanMcpToggle() {
  return useApiMutation((api) => api.planMcpToggle);
}

export function usePlanMcpRemove() {
  return useApiMutation((api) => api.planMcpRemove);
}

export function usePlanMcpImport() {
  return useApiMutation((api) => api.planMcpImport);
}

export function usePlanBackupRestore() {
  return useApiMutation((api) => api.planBackupRestore);
}

export function useApplyPlan() {
  const queryClient = useQueryClient();

  return useMutation<ApplyResult, AgentHubError, string>({
    mutationFn: (id: string) => apiRequest((api) => api.applyPlan(id)),
    onSuccess: async () => {
      await Promise.all(
        [
          queryKeys.harnesses,
          queryKeys.skills,
          queryKeys.mcpServers,
          queryKeys.backups,
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      );
    },
  });
}
