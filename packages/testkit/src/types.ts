export type SandboxFileEntry = string | { symlink: string };

export interface SandboxFixture {
  name: string;
  /** Paths relative to the sandbox HOME directory. */
  files: Record<string, SandboxFileEntry>;
  /** Optional harness config overrides, relative to the sandbox HOME directory. */
  env?: Partial<Record<"CLAUDE_CONFIG_DIR" | "CODEX_HOME", string>>;
}

export interface Sandbox {
  home: string;
  /** Environment variables pointing to the sandbox (HOME, AGENT_HUB_HOME, optional harness overrides). */
  envVars: Record<string, string>;
  cleanup(): Promise<void>;
  read(rel: string): Promise<string>;
  tree(): Promise<string[]>;
}

export interface FakeBinarySpec {
  version: string;
  path?: string;
}

export interface FakeBinaries {
  which(bin: string): Promise<string | null>;
  exec(
    bin: string,
    args: string[],
  ): Promise<{ code: number; stdout: string; stderr: string }>;
}

export type FixtureName =
  | "emptyHome"
  | "claudeOnly"
  | "codexOnly"
  | "populatedHome"
  | "withComments";
