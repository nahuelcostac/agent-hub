import type { FakeBinaries, FakeBinarySpec } from "./types.js";

const VERSION_FLAGS = new Set(["--version", "-V", "-v"]);

/**
 * Creates mock `which` and `exec` implementations for CLI binaries such as
 * `claude` ("2.1.332 (Claude Code)") and `codex` ("codex-cli 0.166.0").
 */
export function fakeBinaries(
  map: Record<string, FakeBinarySpec>,
): FakeBinaries {
  const entries = new Map<string, FakeBinarySpec>();
  for (const [name, spec] of Object.entries(map)) {
    entries.set(name, spec);
  }

  return {
    async which(bin: string): Promise<string | null> {
      const spec = entries.get(bin);
      if (!spec) {
        return null;
      }
      return spec.path ?? `/usr/local/bin/${bin}`;
    },

    async exec(
      bin: string,
      args: string[],
    ): Promise<{ code: number; stdout: string; stderr: string }> {
      const spec = entries.get(bin);
      if (!spec) {
        return {
          code: 127,
          stdout: "",
          stderr: `${bin}: command not found\n`,
        };
      }

      if (args.length === 1 && VERSION_FLAGS.has(args[0] ?? "")) {
        return {
          code: 0,
          stdout: `${spec.version}\n`,
          stderr: "",
        };
      }

      return {
        code: 1,
        stdout: "",
        stderr: `${bin}: unsupported fake arguments: ${args.join(" ")}\n`,
      };
    },
  };
}
