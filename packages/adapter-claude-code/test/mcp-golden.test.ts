import { join } from "node:path";
import { createAdapterContext, createEnvironment } from "@agent-hub/core";
import { createSandbox, fixtures } from "@agent-hub/testkit";
import { describe, expect, test } from "vitest";
import { createClaudeCodeAdapter } from "../src/index.js";

function splitAroundMcpServers(jsonText: string): {
  prefix: string;
  block: string;
  suffix: string;
} {
  const start = jsonText.indexOf('\n  "mcpServers": {');
  if (start === -1) {
    throw new Error("Could not find top-level mcpServers block.");
  }
  const endMarker = '\n  },\n  "projects": {';
  const end = jsonText.indexOf(endMarker, start);
  if (end === -1) {
    throw new Error("Could not find closing boundary of mcpServers block.");
  }
  return {
    prefix: jsonText.slice(0, start),
    block: jsonText.slice(start, end + 4),
    suffix: jsonText.slice(end + 4),
  };
}

describe("Claude Code ~/.claude.json golden preservation", () => {
  test("adding a server to populatedHome changes only the mcpServers block and removing restores byte-for-byte", async () => {
    const sandbox = await createSandbox(fixtures.populatedHome);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);
      const mcpFile = join(sandbox.home, ".claude.json");

      const before = await sandbox.read(".claude.json");
      const beforeParts = splitAroundMcpServers(before);

      const diagnostics = await adapter.mcp.planUpsert(
        ctx,
        {
          name: "github",
          transport: {
            type: "http",
            url: "https://mcp.example.test/github",
            headers: { "X-Org": "agent-hub" },
            bearerTokenEnvVar: "GITHUB_TOKEN",
          },
        },
        { enabled: true },
      );
      expect(diagnostics).toEqual([]);

      const changes = await ctx.fs.changes();
      expect(changes).toHaveLength(1);
      expect(changes[0]?.path).toBe(mcpFile);
      const after = changes[0]?.after;
      expect(typeof after).toBe("string");
      if (typeof after !== "string") throw new Error("Expected updated text.");

      const afterParts = splitAroundMcpServers(after);
      expect(afterParts.prefix).toBe(beforeParts.prefix);
      expect(afterParts.suffix).toBe(beforeParts.suffix);

      const expectedBlock = `${beforeParts.block.slice(0, -4)},
    "github": {
      "type": "http",
      "url": "https://mcp.example.test/github",
      "headers": {
        "Authorization": "Bearer \${GITHUB_TOKEN}",
        "X-Org": "agent-hub"
      }
    }
  }`;
      expect(afterParts.block).toBe(expectedBlock);

      // Removing the added server restores the original file byte-for-byte.
      expect(await adapter.mcp.planRemove(ctx, "github")).toEqual([]);
      expect(await ctx.fs.readText(mcpFile)).toBe(before);
    } finally {
      await sandbox.cleanup();
    }
  });

  test("updating an existing server in withComments preserves nativeExtras and all surrounding keys byte-for-byte", async () => {
    const sandbox = await createSandbox(fixtures.withComments);
    try {
      const env = createEnvironment({
        home: sandbox.home,
        env: sandbox.envVars,
      });
      const adapter = createClaudeCodeAdapter();
      const ctx = createAdapterContext(env, adapter);
      const mcpFile = join(sandbox.home, ".claude.json");

      const before = await sandbox.read(".claude.json");
      const beforeParts = splitAroundMcpServers(before);

      expect(
        await adapter.mcp.planUpsert(
          ctx,
          {
            name: "alpha",
            transport: {
              type: "stdio",
              command: "node",
              args: ["./scripts/mock-mcp.mjs", "--stdio", "--verbose"],
              env: {
                API_TOKEN: { fromEnv: "ALPHA_API_TOKEN" },
                LOG_LEVEL: "info",
              },
            },
          },
          { enabled: true },
        ),
      ).toEqual([]);

      const after = await ctx.fs.readText(mcpFile);
      expect(typeof after).toBe("string");
      if (typeof after !== "string") throw new Error("Expected updated text.");

      const afterParts = splitAroundMcpServers(after);
      expect(afterParts.prefix).toBe(beforeParts.prefix);
      expect(afterParts.suffix).toBe(beforeParts.suffix);

      const parsed = JSON.parse(after) as {
        mcpServers: Record<string, Record<string, unknown>>;
      };
      expect(parsed.mcpServers.alpha).toEqual({
        type: "stdio",
        command: "node",
        args: ["./scripts/mock-mcp.mjs", "--stdio", "--verbose"],
        env: {
          API_TOKEN: `\${ALPHA_API_TOKEN}`,
          LOG_LEVEL: "info",
        },
        alwaysLoad: true,
      });
      // Sibling entry untouched.
      expect(parsed.mcpServers.beta).toEqual(
        (JSON.parse(before) as { mcpServers: Record<string, unknown> })
          .mcpServers.beta,
      );
    } finally {
      await sandbox.cleanup();
    }
  });
});
