import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const exec = promisify(execFile);
const timeout = 20_000;

export class SmokeFailure extends Error {}

export function requireCheck(condition, message) {
  if (!condition) throw new SmokeFailure(message);
}

function parseJson(text, operation) {
  try {
    return JSON.parse(text);
  } catch {
    throw new SmokeFailure(`${operation} returned invalid JSON`);
  }
}

export function createCli(bin, cwd, env) {
  return {
    async run(args, acceptedCodes = [0]) {
      try {
        return (
          await exec(bin, args, { cwd, env, timeout, killSignal: "SIGKILL" })
        ).stdout;
      } catch (error) {
        if (acceptedCodes.includes(error.code)) return error.stdout;
        throw new SmokeFailure(
          `${args.join(" ")} failed (${error.killed ? "timeout" : (error.code ?? error.signal ?? "unknown error")})`,
        );
      }
    },
    async listCodexSkills() {
      const child = spawn(bin, ["app-server", "--stdio"], {
        cwd,
        env,
        stdio: ["pipe", "pipe", "ignore"],
      });
      return new Promise((resolve, reject) => {
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, timeout);
        const lines = createInterface({ input: child.stdout });
        let response;
        child.on("error", () => {});
        child.stdin.on("error", () => {});
        child.on("close", () => {
          clearTimeout(timer);
          const data = response?.result?.data;
          const skills =
            Array.isArray(data) &&
            data.find((entry) => entry.cwd === cwd)?.skills;
          if (!timedOut && Array.isArray(skills)) resolve(skills);
          else {
            reject(
              new SmokeFailure(
                timedOut
                  ? "Codex skills/list timed out"
                  : "Codex skills/list did not return skills for the sandbox",
              ),
            );
          }
        });
        const send = (message) => {
          child.stdin.write(
            `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`,
          );
        };
        lines.on("line", (line) => {
          let message;
          try {
            message = JSON.parse(line);
          } catch {
            child.kill("SIGKILL");
            return;
          }
          if (message.id === 1 && message.result) {
            send({ method: "initialized" });
            send({
              id: 2,
              method: "skills/list",
              params: { cwds: [cwd], forceReload: true },
            });
          }
          if (message.id === 2 || (message.id === 1 && message.error)) {
            response = message;
            child.stdin.end();
          }
        });
        send({
          id: 1,
          method: "initialize",
          params: { clientInfo: { name: "agent-hub-smoke", version: "1" } },
        });
      });
    },
  };
}

export async function verifyClaudeSkill(cli, stub, name, enabled) {
  const before = stub.messages;
  const output = await cli.run(
    [
      "-p",
      "ping",
      "--output-format=stream-json",
      "--verbose",
      "--no-session-persistence",
      "--setting-sources",
      "user",
    ],
    [0, 1],
  );
  const init = output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => parseJson(line, "Claude Code stream"))
    .find(({ type, subtype }) => type === "system" && subtype === "init");
  requireCheck(
    stub.messages > before,
    "Claude Code did not reach the offline stub",
  );
  for (const field of ["skills", "slash_commands"]) {
    requireCheck(
      Array.isArray(init?.[field]) && init[field].includes(name) === enabled,
      `Claude Code init.${field} did not match enabled=${enabled}`,
    );
  }
}

export async function verifyCodexSkill(cli, name, enabled) {
  const skills = await cli.listCodexSkills();
  const skill = skills.find(
    (item) => item.name === name && item.scope === "user",
  );
  requireCheck(
    skill?.enabled === enabled,
    `Codex skills/list did not match enabled=${enabled}`,
  );
}

export async function verifyClaudeMcp(cli, servers, envName, envValue) {
  const list = await cli.run(["mcp", "list"]);
  for (const { name, transport } of servers) {
    requireCheck(
      list.split("\n").some((line) => line.startsWith(`${name}:`)),
      `Claude Code mcp list omitted ${name}`,
    );
    const detail = await cli.run(["mcp", "get", name]);
    requireCheck(
      detail.includes("User config") &&
        detail.includes(`Type: ${transport.type}`),
      `Claude Code mcp get returned an unexpected scope or transport for ${name}`,
    );
    if (transport.type === "http") {
      requireCheck(
        detail.includes(`URL: ${transport.url}`),
        "Claude Code mcp get returned an unexpected HTTP URL",
      );
    } else {
      requireCheck(
        detail.includes(`Command: ${transport.command}`) &&
          detail.includes(`Args: ${transport.args.join(" ")}`) &&
          (detail.includes(`${envName}=${envValue}`) ||
            detail.includes(`${envName}=\${${envName}}`)),
        "Claude Code mcp get did not show the expected stdio command, arguments and environment reference",
      );
    }
  }
}

export async function verifyCodexMcp(cli, servers, envName, enabled) {
  const list = parseJson(
    await cli.run(["mcp", "list", "--json"]),
    "Codex mcp list",
  );
  requireCheck(Array.isArray(list), "Codex mcp list did not return an array");
  for (const { name, transport } of servers) {
    const detail = parseJson(
      await cli.run(["mcp", "get", name, "--json"]),
      "Codex mcp get",
    );
    for (const [command, entry] of [
      ["list", list.find((item) => item.name === name)],
      ["get", detail],
    ]) {
      requireCheck(
        entry?.name === name && entry.enabled === enabled,
        `Codex mcp ${command} did not report ${name} with enabled=${enabled}`,
      );
      const native = entry.transport;
      if (transport.type === "http") {
        requireCheck(
          native?.type === "streamable_http" && native.url === transport.url,
          `Codex mcp ${command} returned an unexpected HTTP transport`,
        );
      } else {
        requireCheck(
          native?.type === "stdio" &&
            native.command === transport.command &&
            JSON.stringify(native.args) === JSON.stringify(transport.args) &&
            Array.isArray(native.env_vars) &&
            native.env_vars.includes(envName),
          `Codex mcp ${command} did not show the expected stdio command, arguments and environment reference`,
        );
      }
    }
  }
}
