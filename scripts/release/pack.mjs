import { execFileSync } from "node:child_process";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import manifest from "./package.json" with { type: "json" };

const root = fileURLToPath(new URL("../../", import.meta.url));

async function collectDependencies() {
  const dependencies = {};
  const pending = new Set(["apps/server"]);
  for (const workspace of pending) {
    const data = await readFile(join(root, workspace, "package.json"), "utf8");
    const pkg = JSON.parse(data);
    for (const [name, range] of Object.entries(pkg.dependencies ?? {})) {
      if (range.startsWith("workspace:")) {
        pending.add(`packages/${name.replace(/^@agent-hub\//, "")}`);
      } else {
        if (dependencies[name] && dependencies[name] !== range) {
          throw new Error(`Conflicting runtime dependency ranges for ${name}.`);
        }
        dependencies[name] = range;
      }
    }
  }
  return dependencies;
}

const staging = await mkdtemp(join(tmpdir(), "harness-panel-pack-"));
try {
  const dependencies = await collectDependencies();
  const cli = join(staging, manifest.bin[manifest.name]);
  // The bundle locates the package manifest and web build two directories up.
  await build({
    absWorkingDir: root,
    entryPoints: ["apps/server/dist/cli.js"],
    outfile: cli,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22.12",
    external: Object.keys(dependencies),
    legalComments: "inline",
  });
  await chmod(cli, 0o755);

  const webBuild = join(root, "apps/web/dist/web");
  const web = join(staging, "web/dist/web");
  await mkdir(web, { recursive: true });
  await copyFile(join(webBuild, "index.html"), join(web, "index.html"));
  await cp(join(webBuild, "assets"), join(web, "assets"), {
    recursive: true,
    filter: (source) => !source.endsWith(".map"),
  });
  await copyFile(join(root, "LICENSE"), join(staging, "LICENSE"));
  await copyFile(join(root, "README.md"), join(staging, "README.md"));
  await copyFile(join(root, "CHANGELOG.md"), join(staging, "CHANGELOG.md"));
  await writeFile(
    join(staging, "package.json"),
    `${JSON.stringify({ ...manifest, dependencies }, null, 2)}\n`,
  );
  execFileSync("npm", ["pack", "--pack-destination", root], {
    cwd: staging,
    stdio: "inherit",
  });
} finally {
  await rm(staging, { recursive: true, force: true });
}
