import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type HarnessCapabilities,
  type HarnessInfo,
  harnessCapabilitiesSchema,
  harnessInfoSchema,
} from "./harness.js";

const validCapabilities: HarnessCapabilities = {
  skills: { install: true, toggle: true },
  mcp: { transports: ["stdio", "http"], disableInPlace: true },
};

describe("harnessCapabilitiesSchema", () => {
  it.each([
    ["codex-like capabilities", validCapabilities],
    [
      "claude-like capabilities with sse",
      {
        skills: { install: true, toggle: true },
        mcp: { transports: ["stdio", "http", "sse"], disableInPlace: false },
      },
    ],
    [
      "empty mcp transports",
      {
        skills: { install: false, toggle: false },
        mcp: { transports: [], disableInPlace: false },
      },
    ],
  ])("accepts valid HarnessCapabilities (%s)", (_label, input) => {
    const result = harnessCapabilitiesSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<HarnessCapabilities>();
    }
  });

  it.each([
    [
      "unknown transport",
      {
        skills: { install: true, toggle: true },
        mcp: { transports: ["ws"], disableInPlace: false },
      },
    ],
    [
      "missing skills.toggle",
      {
        skills: { install: true },
        mcp: { transports: ["stdio"], disableInPlace: true },
      },
    ],
    [
      "non-boolean disableInPlace",
      {
        skills: { install: true, toggle: true },
        mcp: { transports: ["stdio"], disableInPlace: "yes" },
      },
    ],
  ])("rejects invalid HarnessCapabilities (%s)", (_label, input) => {
    expect(harnessCapabilitiesSchema.safeParse(input).success).toBe(false);
  });
});

describe("harnessInfoSchema", () => {
  it.each([
    [
      "minimal uninstalled harness",
      {
        id: "claude-code",
        displayName: "Claude Code",
        installed: false,
        configRoot: "/home/user/.claude",
        files: {},
        capabilities: validCapabilities,
        docsUrl: "https://code.claude.com/docs/en/skills",
        diagnostics: [],
      },
    ],
    [
      "installed harness with version, binaryPath, files, and diagnostics",
      {
        id: "codex",
        displayName: "Codex",
        installed: true,
        version: "0.166.0",
        binaryPath: "/usr/local/bin/codex",
        configRoot: "/home/user/.codex",
        files: {
          config: "/home/user/.codex/config.toml",
          skillsDir: "/home/user/.agents/skills",
        },
        capabilities: validCapabilities,
        docsUrl: "https://developers.openai.com/codex/mcp",
        diagnostics: [
          {
            code: "LEGACY_SKILLS_DIR",
            severity: "info",
            message: "Legacy ~/.codex/skills directory is read-only",
            harnessId: "codex",
          },
        ],
      },
    ],
    [
      "extension harness id",
      {
        id: "opencode",
        displayName: "OpenCode",
        installed: true,
        configRoot: "/home/user/.config/opencode",
        files: {},
        capabilities: validCapabilities,
        docsUrl: "https://opencode.ai/docs",
        diagnostics: [],
      },
    ],
  ])("accepts valid HarnessInfo (%s)", (_label, input) => {
    const result = harnessInfoSchema.safeParse(input);
    expect(result.success).toBe(true);
    if (result.success) {
      expectTypeOf(result.data).toEqualTypeOf<HarnessInfo>();
    }
  });

  it.each([
    [
      "empty id",
      {
        id: "",
        displayName: "Codex",
        installed: true,
        configRoot: "/home/user/.codex",
        files: {},
        capabilities: validCapabilities,
        docsUrl: "https://developers.openai.com/codex/mcp",
        diagnostics: [],
      },
    ],
    [
      "invalid docsUrl",
      {
        id: "codex",
        displayName: "Codex",
        installed: true,
        configRoot: "/home/user/.codex",
        files: {},
        capabilities: validCapabilities,
        docsUrl: "not-a-url",
        diagnostics: [],
      },
    ],
    [
      "empty configRoot",
      {
        id: "codex",
        displayName: "Codex",
        installed: true,
        configRoot: "",
        files: {},
        capabilities: validCapabilities,
        docsUrl: "https://developers.openai.com/codex/mcp",
        diagnostics: [],
      },
    ],
    [
      "non-string file value",
      {
        id: "codex",
        displayName: "Codex",
        installed: true,
        configRoot: "/home/user/.codex",
        files: { config: 123 },
        capabilities: validCapabilities,
        docsUrl: "https://developers.openai.com/codex/mcp",
        diagnostics: [],
      },
    ],
  ])("rejects invalid HarnessInfo (%s)", (_label, input) => {
    expect(harnessInfoSchema.safeParse(input).success).toBe(false);
  });
});
