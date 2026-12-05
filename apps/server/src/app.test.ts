import { join } from "node:path";
import {
  AgentHubError,
  API_TOKEN_HEADER,
  apiErrorSchema,
  apiRoutes,
} from "@agent-hub/contracts";
import { createEnvironment } from "@agent-hub/core";
import { createSandbox } from "@agent-hub/testkit";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { readJsonBody } from "./errors.js";

const port = 4519;
const host = `127.0.0.1:${port}`;
const token = "test-token";
const headers = { Host: host, [API_TOKEN_HEADER]: token };
const health = apiRoutes.getHealth.path;

describe("localhost security", () => {
  it.each([undefined, "bad-token", "incorrect"])(
    "rejects token %s",
    async (provided) => {
      const app = createApp({ token, port });
      const response = await app.request(health, {
        headers:
          provided === undefined
            ? { Host: host }
            : { Host: host, [API_TOKEN_HEADER]: provided },
      });
      expect(response.status).toBe(401);
      expect(apiErrorSchema.parse(await response.json()).error.code).toBe(
        "UNAUTHORIZED",
      );
    },
  );

  it.each([health, "/"])("checks Host on %s", async (path) => {
    const app = createApp({ token, port });
    for (const foreignHost of [
      "foreign.example",
      "127.0.0.1:1234",
      "localhost.example:4519",
    ]) {
      const response = await app.request(path, {
        headers: { ...headers, Host: foreignHost },
      });
      expect(response.status).toBe(403);
    }
    expect((await app.request(path)).status).toBe(403);
  });

  it.each([host, `localhost:${port}`])(
    "serves health on %s",
    async (allowedHost) => {
      const app = createApp({ token, port });
      const response = await app.request(health, {
        headers: { ...headers, Host: allowedHost },
      });
      expect(response.status).toBe(200);
      expect(apiRoutes.getHealth.response.parse(await response.json())).toEqual(
        {
          ok: true,
          version: expect.any(String),
          sandbox: false,
        },
      );
    },
  );

  it("reports sandbox off for an environment without a HOME override", async () => {
    const sandbox = await createSandbox();
    try {
      const environment = createEnvironment({ env: sandbox.envVars });
      const app = createApp({ token, port, services: { environment } });
      const response = await app.request(health, { headers });

      expect(response.status).toBe(200);
      expect(
        apiRoutes.getHealth.response.parse(await response.json()).sandbox,
      ).toBe(false);
    } finally {
      await sandbox.cleanup();
    }
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "checks Origin on %s",
    async (method) => {
      const app = createApp({ token, port });
      app.all("/api/write", (c) => c.json({ ok: true }));
      for (const origin of [
        "https://foreign.example",
        `https://${host}`,
        "null",
      ]) {
        const response = await app.request("/api/write", {
          method,
          headers: { ...headers, Origin: origin },
        });
        expect(response.status).toBe(403);
        expect(response.headers.has("access-control-allow-origin")).toBe(false);
      }
      for (const origin of [
        `http://${host}`,
        `http://localhost:${port}`,
        undefined,
      ]) {
        const response = await app.request("/api/write", {
          method,
          headers:
            origin === undefined ? headers : { ...headers, Origin: origin },
        });
        expect(response.status).toBe(200);
        expect(response.headers.has("access-control-allow-origin")).toBe(false);
      }
    },
  );

  it("sends no CORS headers on cross-origin reads or preflight", async () => {
    const app = createApp({ token, port });
    const origin = "https://foreign.example";
    const read = await app.request(health, {
      headers: { ...headers, Origin: origin },
    });
    expect(read.status).toBe(200);
    expect(read.headers.has("access-control-allow-origin")).toBe(false);

    const preflight = await app.request(health, {
      method: "OPTIONS",
      headers: {
        Host: host,
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": API_TOKEN_HEADER,
      },
    });
    expect(preflight.status).toBe(401);
    expect(
      [...preflight.headers.keys()].filter((name) =>
        name.startsWith("access-control-"),
      ),
    ).toEqual([]);
  });
});

describe("API errors and validation", () => {
  it.each([
    ["VALIDATION", 400],
    ["UNAUTHORIZED", 401],
    ["PATH_FORBIDDEN", 403],
    ["NOT_FOUND", 404],
    ["HARNESS_NOT_INSTALLED", 404],
    ["CONFLICT", 409],
    ["PLAN_STALE", 409],
    ["PLAN_EXPIRED", 410],
    ["INTERNAL", 500],
    ["SOURCE_FETCH_FAILED", 502],
  ] as const)("maps %s to %d", async (code, status) => {
    const app = createApp({ token, port });
    const error = new AgentHubError(code, "Public error.", {
      details: { id: "fixture" },
      cause: new Error("Private cause."),
    });
    app.get("/api/error", () => {
      throw error;
    });
    const response = await app.request("/api/error", { headers });
    expect(response.status).toBe(status);
    expect(apiErrorSchema.parse(await response.json())).toEqual(
      error.toApiError(),
    );
  });

  it.each([new Error("Private failure."), "Private failure."])(
    "hides unexpected failures",
    async (error) => {
      const app = createApp({ token, port });
      app.get("/api/error", () => Promise.reject(error));
      const response = await app.request("/api/error", { headers });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: { code: "INTERNAL", message: "An internal error occurred." },
      });
    },
  );

  it("validates request bodies with the contract schema", async () => {
    const app = createApp({ token, port });
    const route = apiRoutes.planSkillUninstall;
    app.post(route.path, async (c) => {
      const input = await readJsonBody(c, route.request);
      return c.json({ name: input.name });
    });
    const post = (body: string) =>
      app.request(route.path, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body,
      });

    for (const invalidBody of ["", "{", "{}", '{"name":5}']) {
      const response = await post(invalidBody);
      expect(response.status).toBe(400);
      expect(apiErrorSchema.parse(await response.json()).error.code).toBe(
        "VALIDATION",
      );
    }
    const response = await post('{"name":"example"}');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: "example" });
  });
});

describe("web assets", () => {
  it("injects the token into index and SPA routes, serves assets and keeps API errors in JSON", async () => {
    const sandbox = await createSandbox({
      name: "built web assets",
      files: {
        "web/index.html":
          "<!doctype html><html><head><title>Agent Hub</title></head><body></body></html>",
        "web/assets/main.js": 'console.log("app");',
        "outside.txt": "Private fixture.",
        "web/link.txt": { symlink: "outside.txt" },
      },
    });
    try {
      const app = createApp({
        token,
        port,
        webRoot: join(sandbox.home, "web"),
      });
      for (const path of ["/", "/index.html", "/skills/example", "/link.txt"]) {
        const response = await app.request(path, { headers: { Host: host } });
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("no-store");
        const body = await response.text();
        expect(body).toContain(
          `<meta name="agent-hub-token" content="${token}"></head>`,
        );
        expect(body).not.toContain("Private fixture.");
      }

      const asset = await app.request("/assets/main.js", {
        headers: { Host: host },
      });
      expect(asset.status).toBe(200);
      expect(asset.headers.get("content-type")).toContain("javascript");
      expect(await asset.text()).toBe('console.log("app");');

      for (const path of ["/api", "/api/", "/api/unknown"]) {
        expect(
          (await app.request(path, { headers: { Host: host } })).status,
        ).toBe(401);
        const response = await app.request(path, { headers });
        expect(response.status).toBe(404);
        expect(apiErrorSchema.parse(await response.json()).error.code).toBe(
          "NOT_FOUND",
        );
      }
    } finally {
      await sandbox.cleanup();
    }
  });

  it("shows a friendly 503 while the web build is missing", async () => {
    const sandbox = await createSandbox();
    try {
      const app = createApp({
        token,
        port,
        webRoot: join(sandbox.home, "missing"),
      });
      const response = await app.request("/", { headers: { Host: host } });
      expect(response.status).toBe(503);
      expect(await response.text()).toContain(
        "Agent Hub interface unavailable",
      );
      expect((await app.request(health, { headers })).status).toBe(200);
    } finally {
      await sandbox.cleanup();
    }
  });
});
