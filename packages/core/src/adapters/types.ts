import type {
  Diagnostic,
  HarnessCapabilities,
  HarnessId,
  HarnessInfo,
  McpPresence,
  McpServer,
  SkillPresence,
} from "@agent-hub/contracts";
import type { Environment } from "../environment/index.js";
import type { PlanningFs } from "../planning/index.js";

export interface AdapterContext {
  env: Environment;
  fs: PlanningFs;
  paths: HarnessPaths;
}

export interface HarnessPaths {
  configRoot: string;
  skillsDir: string;
  extraSkillDirs: Array<{ dir: string; readOnly: boolean }>;
  files: Record<string, string>;
  writableRoots: string[];
  neverTouch: string[];
}

export interface HarnessAdapter {
  readonly id: HarnessId;
  readonly displayName: string;
  readonly docsUrl: string;
  readonly verifiedAgainst: string;
  readonly capabilities: HarnessCapabilities;

  resolvePaths(env: Environment): HarnessPaths;
  detect(env: Environment): Promise<HarnessInfo>;

  skills: {
    list(ctx: AdapterContext): Promise<SkillPresence[]>;
    /** Link the skill to targetDir. Report a conflict if another skill has this name. */
    planInstall(
      ctx: AdapterContext,
      skill: { name: string; targetDir: string },
    ): Promise<Diagnostic[]>;
    planUninstall(ctx: AdapterContext, name: string): Promise<Diagnostic[]>;
    planSetEnabled(
      ctx: AdapterContext,
      name: string,
      enabled: boolean,
    ): Promise<Diagnostic[]>;
  };

  mcp: {
    list(ctx: AdapterContext): Promise<McpPresence[]>;
    /** Preserve native extras. For harnesses without disableInPlace, disabling removes the entry. */
    planUpsert(
      ctx: AdapterContext,
      server: McpServer,
      opts: { enabled: boolean },
    ): Promise<Diagnostic[]>;
    planRemove(ctx: AdapterContext, name: string): Promise<Diagnostic[]>;
    planSetEnabled(
      ctx: AdapterContext,
      name: string,
      enabled: boolean,
    ): Promise<Diagnostic[]>;
  };
}
