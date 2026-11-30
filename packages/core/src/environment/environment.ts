import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, relative, resolve, sep } from "node:path";

export interface Environment {
  homeDir: string;
  agentHubHome: string;
  env: Readonly<Record<string, string | undefined>>;
  platform: NodeJS.Platform;
  sandbox: boolean;
  which(bin: string): Promise<string | null>;
  exec(
    bin: string,
    args: string[],
    opts?: { timeoutMs?: number },
  ): Promise<{ code: number; stdout: string; stderr: string }>;
}

function sandboxConfigDir(
  home: string,
  configured: string | undefined,
  fallback: string,
): string {
  if (configured) {
    const candidate = resolve(home, configured);
    const fromHome = relative(home, candidate);
    if (
      fromHome !== ".." &&
      !fromHome.startsWith(`..${sep}`) &&
      !isAbsolute(fromHome)
    ) {
      return candidate;
    }
  }
  return join(home, fallback);
}

export function createEnvironment(
  opts: {
    home?: string;
    env?: Record<string, string | undefined>;
    which?: Environment["which"];
    exec?: Environment["exec"];
  } = {},
): Environment {
  const values = { ...(opts.env ?? process.env) };
  const homeDir = resolve(opts.home ?? values.HOME ?? homedir());
  const agentHubHome = resolve(
    values.AGENT_HUB_HOME ?? join(homeDir, ".agent-hub"),
  );
  const sandbox = opts.home !== undefined;

  if (sandbox) {
    values.HOME = homeDir;
    values.AGENT_HUB_HOME = agentHubHome;
    values.CLAUDE_CONFIG_DIR = sandboxConfigDir(
      homeDir,
      values.CLAUDE_CONFIG_DIR,
      ".claude",
    );
    values.CODEX_HOME = sandboxConfigDir(homeDir, values.CODEX_HOME, ".codex");
  }

  const env = Object.freeze(values);
  const which: Environment["which"] = async (bin) => {
    if (!bin) return null;
    const candidates = bin.includes(sep)
      ? [resolve(bin)]
      : (env.PATH?.split(delimiter) ?? []).map((dir) => resolve(dir, bin));
    for (const candidate of candidates) {
      try {
        if (!(await stat(candidate)).isFile()) continue;
        await access(candidate, constants.X_OK);
        return candidate;
      } catch {
        // Continue searching PATH if this candidate cannot run.
      }
    }
    return null;
  };

  const exec: Environment["exec"] = (bin, args, { timeoutMs = 5_000 } = {}) =>
    new Promise((done) => {
      execFile(
        bin,
        args,
        { env, timeout: timeoutMs, shell: false, killSignal: "SIGKILL" },
        (error, stdout, stderr) => {
          let code = 0;
          if (error) {
            if (typeof error.code === "number") code = error.code;
            else if (error.killed) code = 124;
            else if (error.code === "ENOENT") code = 127;
            else if (error.code === "EACCES") code = 126;
            else code = 1;
          }
          done({ code, stdout, stderr });
        },
      );
    });

  return {
    homeDir,
    agentHubHome,
    env,
    platform: process.platform,
    sandbox,
    which: opts.which ?? which,
    exec: opts.exec ?? exec,
  };
}
