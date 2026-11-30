import { isAbsolute, relative, sep } from "node:path";
import { AgentHubError } from "@agent-hub/contracts";
import { createPathGuard, type Environment } from "../environment/index.js";
import { createPlanningFs, type PlanningFs } from "../planning/index.js";
import type { AdapterContext, HarnessAdapter } from "./types.js";

export function createAdapterContext(
  env: Environment,
  adapter: HarnessAdapter,
  fs?: PlanningFs,
): AdapterContext {
  const paths = adapter.resolvePaths(env);
  const guard = createPathGuard({
    writableRoots: paths.writableRoots,
    neverTouch: paths.neverTouch,
    sandboxRoot: env.sandbox ? env.homeDir : undefined,
  });

  if (!fs) return { env, paths, fs: createPlanningFs(env, guard) };

  function assertTreeWritable(path: string): void {
    guard.assertWritable(path);
    for (const protectedPath of paths.neverTouch) {
      const suffix = relative(path, protectedPath);
      if (
        suffix !== ".." &&
        !suffix.startsWith(`..${sep}`) &&
        !isAbsolute(suffix)
      ) {
        throw new AgentHubError(
          "PATH_FORBIDDEN",
          `Directory operation would cover a protected path: ${path}`,
        );
      }
    }
  }

  return {
    env,
    paths,
    fs: {
      readText: (path) => fs.readText(path),
      exists: (path) => fs.exists(path),
      lstat: (path) => fs.lstat(path),
      readlink: (path) => fs.readlink(path),
      realpath: (path) => fs.realpath(path),
      readdir: (path) => fs.readdir(path),
      writeText(path, content, meta) {
        guard.assertWritable(path);
        fs.writeText(path, content, meta);
      },
      symlink(target, path, meta) {
        guard.assertWritable(path);
        fs.symlink(target, path, meta);
      },
      remove(path, meta) {
        guard.assertWritable(path);
        fs.remove(path, meta);
      },
      copyDir(source, dest) {
        assertTreeWritable(dest);
        fs.copyDir(source, dest);
      },
      removeDir(path) {
        assertTreeWritable(path);
        fs.removeDir(path);
      },
      changes: () => fs.changes(),
    },
  };
}
