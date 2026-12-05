import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import manifest from "./package.json" with { type: "json" };

const { name, version } = manifest;
const tarball = resolve(process.argv[2] ?? `${name}-${version}.tgz`);
const temp = await mkdtemp(join(tmpdir(), "harness-panel-smoke-"));
const home = join(temp, "home");
const project = join(temp, "project");
const env = {
  HOME: home,
  PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(delimiter),
};

async function checkResponse(url, path, headers) {
  const response = await fetch(new URL(path, url), {
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 200, `${path} must return HTTP 200`);
  return response;
}

async function smoke() {
  await Promise.all([mkdir(home), mkdir(project)]);
  await writeFile(join(project, "package.json"), '{"private":true}\n');
  execFileSync(
    "npm",
    ["install", "--no-audit", "--no-fund", "--no-package-lock", tarball],
    { cwd: project, env, stdio: "inherit", timeout: 120_000 },
  );
  console.log(`PASS installed ${name}@${version} outside the workspace`);

  const server = spawn(
    join(project, "node_modules/.bin", name),
    ["--home", home, "--port", "0", "--no-open"],
    { cwd: project, env, stdio: ["ignore", "pipe", "inherit"] },
  );
  const closed = once(server, "close");
  const stdout = createInterface({ input: server.stdout });
  try {
    const [url] = await Promise.race([
      once(stdout, "line", { signal: AbortSignal.timeout(15_000) }),
      closed.then(([code, signal]) => {
        throw new Error(
          `The server exited before printing a URL (${signal ?? code}).`,
        );
      }),
    ]);
    assert.match(url, /^http:\/\/127\.0\.0\.1:[1-9]\d*$/);

    const page = await checkResponse(url, "/");
    assert.match(page.headers.get("content-type") ?? "", /^text\/html\b/);
    const html = await page.text();
    const token = /<meta name="agent-hub-token" content="([a-f0-9]{64})">/.exec(
      html,
    )?.[1];
    assert.ok(token, "The HTML must contain the session token");
    console.log("PASS / serves the Agent Hub HTML with a session token");

    const script = /<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/.exec(
      html,
    )?.[1];
    assert.ok(script, "The HTML must reference a built JavaScript asset");
    const asset = await checkResponse(url, script);
    assert.match(asset.headers.get("content-type") ?? "", /javascript/);
    await asset.body?.cancel();
    console.log(
      "PASS the JavaScript asset is served with a JavaScript content type",
    );

    const headers = { "X-Agent-Hub-Token": token };
    const health = await checkResponse(url, "/api/health", headers);
    assert.deepEqual(await health.json(), { ok: true, sandbox: true, version });
    console.log(`PASS /api/health reports sandbox mode and version ${version}`);

    const response = await checkResponse(url, "/api/harnesses", headers);
    const harnesses = await response.json();
    assert.ok(Array.isArray(harnesses), "Expected an array of harnesses");
    for (const id of ["claude-code", "codex"]) {
      assert.ok(
        harnesses.some((harness) => harness.id === id),
        `Missing ${id}`,
      );
    }
    console.log("PASS /api/harnesses lists Claude Code and Codex");
  } finally {
    stdout.close();
    server.kill("SIGKILL");
    await closed;
  }
}

try {
  await smoke();
} finally {
  await rm(temp, { recursive: true, force: true });
}
