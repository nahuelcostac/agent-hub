import { once } from "node:events";
import { Readable } from "node:stream";
import { API_TOKEN_HEADER, apiRoutes } from "@agent-hub/contracts";
import { createEnvironment } from "@agent-hub/core";
import { createSandbox } from "@agent-hub/testkit";
import { describe, expect, it } from "vitest";
import { listenOnLoopback, parseCliArgs, readTokenFromStream } from "./cli.js";
import { createServerServices } from "./services.js";

describe("CLI arguments", () => {
  it("uses the default port and opens the browser by default", () => {
    expect(parseCliArgs([])).toEqual({
      home: undefined,
      port: 4519,
      open: true,
      tokenStdin: false,
      help: false,
    });
  });

  it("parses sandbox, ephemeral port, no-open, token-stdin and help flags", () => {
    expect(
      parseCliArgs([
        "--home",
        "/tmp/example",
        "--port",
        "0",
        "--no-open",
        "--token-stdin",
        "--help",
      ]),
    ).toEqual({
      home: "/tmp/example",
      port: 0,
      open: false,
      tokenStdin: true,
      help: true,
    });
  });

  it("accepts a single leading -- forwarded by pnpm scripts", () => {
    expect(parseCliArgs(["--", "--home", "/tmp/example", "--no-open"])).toEqual(
      {
        home: "/tmp/example",
        port: 4519,
        open: false,
        tokenStdin: false,
        help: false,
      },
    );
  });

  it.each([
    ["--port"],
    ["--port", "65536"],
    ["--port", "1.5"],
    ["--port", "-1"],
    ["--home"],
    ["--home", ""],
    ["--unknown"],
    ["--", "--unknown"],
  ])("rejects invalid arguments %j", (...args) => {
    expect(() => parseCliArgs(args)).toThrow();
  });
});

describe("readTokenFromStream", () => {
  it("reads and trims a valid token", async () => {
    const token = "a".repeat(64);
    await expect(
      readTokenFromStream(Readable.from([`${token}\n`])),
    ).resolves.toBe(token);
  });

  it.each([
    ["empty", ""],
    ["too short", "short-token"],
    ["contains whitespace", `${"a".repeat(20)} ${"b".repeat(20)}`],
    ["too large", "a".repeat(5000)],
  ])("rejects %s token", async (_label, input) => {
    await expect(readTokenFromStream(Readable.from([input]))).rejects.toThrow();
  });
});

it("binds to 127.0.0.1 and retries with the next free port", async () => {
  const sandbox = await createSandbox();
  const { home } = parseCliArgs(["--home", sandbox.home]);
  const services = createServerServices(
    createEnvironment({
      home,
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
          apiRoutes.getHealth.response.parse(await response.json()).sandbox,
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
