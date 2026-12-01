import {
  AgentHubError,
  type ApiClient,
  createApiClient,
} from "@agent-hub/contracts";

let client: ApiClient | undefined;

export function getApiClient(): ApiClient {
  client ??= createApiClient({
    baseUrl: window.location.origin,
    token:
      document.querySelector<HTMLMetaElement>('meta[name="agent-hub-token"]')
        ?.content ?? "",
  });
  return client;
}

export async function apiRequest<T>(
  request: (api: ApiClient) => Promise<T>,
): Promise<T> {
  try {
    return await request(getApiClient());
  } catch (error) {
    if (error instanceof AgentHubError) throw error;
    throw new AgentHubError("INTERNAL", "API request failed", { cause: error });
  }
}
