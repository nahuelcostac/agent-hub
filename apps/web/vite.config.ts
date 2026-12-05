import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const DEFAULT_API_URL = "http://127.0.0.1:4519";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);

function parseLoopbackApiUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(
      `AGENT_HUB_API_URL must be an http:// loopback URL (received "${rawUrl}").`,
    );
  }
  return url;
}

function injectDevTokenPlugin(token: string): Plugin {
  return {
    name: "agent-hub-dev-token",
    apply: "serve",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: {
            name: "agent-hub-token",
            content: token,
          },
          injectTo: "head",
        },
      ];
    },
  };
}

function stripMockWorkerPlugin(): Plugin {
  let outDir = "dist/web";
  return {
    name: "agent-hub-strip-mock-worker",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      await rm(resolve(outDir, "mockServiceWorker.js"), { force: true });
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const isMock = mode === "mock";
  const devToken = process.env.AGENT_HUB_DEV_TOKEN ?? "";
  const rawPort = process.env.AGENT_HUB_WEB_PORT;
  const webPort = rawPort && /^\d+$/.test(rawPort) ? Number(rawPort) : 5173;
  const plugins = [react(), tailwindcss(), stripMockWorkerPlugin()];

  if (command !== "serve") {
    return { plugins };
  }

  if (isMock) {
    return {
      plugins,
      server: {
        host: "127.0.0.1",
        port: webPort,
      },
    };
  }

  const apiUrl = parseLoopbackApiUrl(
    process.env.AGENT_HUB_API_URL || DEFAULT_API_URL,
  );
  if (devToken) {
    plugins.push(injectDevTokenPlugin(devToken));
  }

  return {
    plugins,
    server: {
      host: "127.0.0.1",
      port: webPort,
      proxy: {
        "^/api(?:/|$)": {
          target: apiUrl.origin,
          changeOrigin: false,
          configure(proxy) {
            proxy.on("proxyReq", (proxyReq, req) => {
              const localPort = req.socket.localPort;
              if (!localPort) return;
              const allowedHosts = new Set([
                `127.0.0.1:${localPort}`,
                `localhost:${localPort}`,
              ]);
              const allowedOrigins = new Set(
                [...allowedHosts].map((host) => `http://${host}`),
              );
              const incomingHost = req.headers.host;
              if (incomingHost && allowedHosts.has(incomingHost)) {
                proxyReq.setHeader("host", apiUrl.host);
              }
              const incomingOrigin = req.headers.origin;
              if (incomingOrigin && allowedOrigins.has(incomingOrigin)) {
                proxyReq.setHeader("origin", apiUrl.origin);
              }
            });
          },
        },
      },
    },
  };
});
