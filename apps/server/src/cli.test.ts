import { once } from "node:events";
import { API_TOKEN_HEADER, apiRoutes } from "@agent-hub/contracts";
import { createEnvironment } from "@agent-hub/core";
import { createSandbox } from "@agent-hub/testkit";
import { describe, expect, it } from "vitest";
import { listenOnLoopback, parseCliArgs } from "./cli.js";
import { createServerServices } from "./services.js";

describe("CLI arguments", () => {
  it("uses the default port and opens the browser by default", () => {
    expect(parseCliArgs([])).toEqual({
      home: undefined,
      port: 4519,
      open: true,
      help: false,
    });
  });

  it("parses sandbox, ephemeral port, no-open and help flags", () => {
    expect(
      parseCliArgs([
        "--home",
        "/tmp/example",
        "--port",
        "0",
        "--no-open",
        "--help",
      ]),
    ).toEqual({
      home: "/tmp/example",
      port: 0,
      open: false,
      help: true,
    });
  });

  it.each([
    ["--port"],
    ["--port", "65536"],
    ["--port", "1.5"],
    ["--port", "-1"],
    ["--home"],
    ["--home", ""],
    ["--unknown"],
  ])("rejects invalid arguments %j", (...args) => {
    expect(() => parseCliArgs(args)).toThrow();
  });
});

it("binds to 127.0.0.1 and retries with the next free port", async () => {
  const sandbox = await createSandbox();
  const services = createServerServices(
    createEnvironment({
      home: sandbox.home,
      env: sandbox.envVars,
    }),
  );
  const token = "test-token";
  try {
    const first = await listenOnLoopback(services, token, 0);
    try {
      const second = await listenOnLoopback(
        services,
        token,
        first.address.port,
      );
      try {
        expect(first.address.address).toBe("127.0.0.1");
        expect(second.address.address).toBe("127.0.0.1");
        expect(second.address.port).toBeGreaterThan(first.address.port);
        const response = await fetch(
          `http://127.0.0.1:${second.address.port}/api/health`,
          {
            headers: { [API_TOKEN_HEADER]: token },
          },
        );
        expect(response.status).toBe(200);
        expect(
          apiRoutes.getHealth.response.parse(await response.json()).ok,
        ).toBe(true);
      } finally {
        await once(second.server.close(), "close");
      }
    } finally {
      await once(first.server.close(), "close");
    }
  } finally {
    await sandbox.cleanup();
  }
});
