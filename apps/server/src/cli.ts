#!/usr/bin/env node
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createEnvironment } from "@agent-hub/core";
import { createAdaptorServer } from "@hono/node-server";
import { createApp, type ServerServices } from "./app.js";
import { LOOPBACK } from "./security.js";
import { createServerServices } from "./services.js";

const DEFAULT_PORT = 4519;
const MAX_PORT = 65535;
const HELP = `Usage: agent-hub [--home <dir>] [--port <n>] [--no-open]

  --home <dir>  Use the directory as a sandbox HOME.
  --port <n>    Start at this port (default ${DEFAULT_PORT}) or use 0 for an automatic port.
  --no-open     Do not open the browser.
  --help        Show this help.`;

export function parseCliArgs(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      home: { type: "string" },
      port: { type: "string", default: String(DEFAULT_PORT) },
      "no-open": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  const port = Number(values.port);
  if (!/^\d+$/.test(values.port) || port > MAX_PORT) {
    throw new Error(`The port must be an integer from 0 to ${MAX_PORT}.`);
  }
  if (values.home === "") {
    throw new Error("The sandbox HOME directory must not be empty.");
  }
  return {
    home: values.home,
    port,
    open: !values["no-open"],
    help: values.help,
  };
}

export async function listenOnLoopback(
  services: ServerServices,
  token: string,
  requestedPort: number,
) {
  let app: ReturnType<typeof createApp>;
  const server = createAdaptorServer({
    hostname: LOOPBACK,
    fetch: (request) => app.fetch(request),
    overrideGlobalObjects: false,
  });

  let port = requestedPort;
  while (true) {
    try {
      await once(server.listen(port, LOOPBACK), "listening");
      break;
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "EADDRINUSE" ||
        port === 0 ||
        port === MAX_PORT
      ) {
        throw error;
      }
      port++;
    }
  }

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("The server did not bind to a TCP port.");
  }
  // Use the bound port even when the OS picks it or the requested port is busy.
  app = createApp({ services, token, port: address.port });
  return { server, address };
}

async function main(args: string[]): Promise<void> {
  let options: ReturnType<typeof parseCliArgs>;
  try {
    options = parseCliArgs(args);
  } catch (error) {
    console.error((error as Error).message);
    console.error(HELP);
    process.exitCode = 1;
    return;
  }

  if (options.help) {
    console.log(HELP);
    return;
  }

  const environment = createEnvironment({ home: options.home });
  const token = randomBytes(32).toString("hex");
  const { address } = await listenOnLoopback(
    createServerServices(environment),
    token,
    options.port,
  );
  const url = `http://${LOOPBACK}:${address.port}`;
  console.log(url);

  if (options.open) {
    const opener = environment.platform === "darwin" ? "open" : "xdg-open";
    execFile(opener, [url], { shell: false }, (error) => {
      if (error) {
        console.error(
          "Could not open the browser. Open the URL above manually.",
        );
      }
    });
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).catch(() => {
    console.error("Could not start Agent Hub.");
    process.exitCode = 1;
  });
}
