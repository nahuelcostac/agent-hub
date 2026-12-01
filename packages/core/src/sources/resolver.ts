import {
  AgentHubError,
  type DiscoveredSkill,
  type SkillSource,
  type SkillSourceInspectInput,
} from "@agent-hub/contracts";
import type { Environment } from "../environment/index.js";
import { inspectLocalSource, type LocalSourceInput } from "./local.js";

type GithubSourceInput = Extract<SkillSourceInspectInput, { kind: "github" }>;

export interface SourceInspection {
  resolved: SkillSource;
  stagingDir: string;
  skills: DiscoveredSkill[];
}

export interface SkillSourceResolver {
  inspect(
    input: LocalSourceInput | GithubSourceInput,
  ): Promise<SourceInspection>;
}

export function createSkillSourceResolver({
  env,
  github,
  tempDir,
}: {
  env: Environment;
  github?: (input: GithubSourceInput) => Promise<SourceInspection>;
  tempDir?: () => string;
}): SkillSourceResolver {
  return {
    async inspect(input) {
      switch (input?.kind) {
        case "local":
          return inspectLocalSource(input, env, tempDir);
        case "github":
          if (typeof input.input !== "string" || !input.input.trim()) {
            throw new AgentHubError(
              "VALIDATION",
              "A GitHub skill source is required.",
            );
          }
          if (github) return github(input);
          throw new AgentHubError(
            "SOURCE_FETCH_FAILED",
            "GitHub skill sources are unavailable.",
          );
        default:
          throw new AgentHubError("VALIDATION", "Unknown skill source kind.");
      }
    },
  };
}
