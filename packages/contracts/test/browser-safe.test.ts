import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));
const srcDir = join(packageDir, "src");
const distDir = join(packageDir, "dist");

const nodeBuiltins = new Set(
  builtinModules.flatMap((mod) => [mod, mod.replace(/^node:/, "")]),
);

const importSpecifierRe =
  /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g;

function collectFiles(dir: string, extensionRe: RegExp): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(fullPath, extensionRe));
    } else if (
      entry.isFile() &&
      extensionRe.test(entry.name) &&
      !/\.(?:test|spec)\.(?:[cm]?[jt]sx?|d\.ts)$/.test(entry.name)
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

function findNodeImports(filePath: string): string[] {
  const content = readFileSync(filePath, "utf8");
  const offenders: string[] = [];
  for (const match of content.matchAll(importSpecifierRe)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (!specifier || specifier.startsWith(".") || specifier.startsWith("/")) {
      continue;
    }
    const base = specifier.startsWith("node:")
      ? specifier
      : specifier.split("/")[0];
    if (
      specifier.startsWith("node:") ||
      (base !== undefined && nodeBuiltins.has(base))
    ) {
      offenders.push(specifier);
    }
  }
  return offenders;
}

describe("@agent-hub/contracts browser safety", () => {
  it("declares ESM and only runtime-depends on zod", () => {
    const pkg = JSON.parse(
      readFileSync(join(packageDir, "package.json"), "utf8"),
    ) as {
      type?: string;
      dependencies?: Record<string, string>;
    };
    expect(pkg.type).toBe("module");
    expect(Object.keys(pkg.dependencies ?? {})).toEqual(["zod"]);
  });

  it("contains no Node built-in imports in src/", () => {
    const sourceFiles = collectFiles(srcDir, /\.ts$/);
    expect(sourceFiles.length).toBeGreaterThan(0);

    for (const file of sourceFiles) {
      const offenders = findNodeImports(file);
      expect(
        offenders,
        `Unexpected Node imports in ${relative(packageDir, file)}`,
      ).toEqual([]);
    }
  });

  it("contains no Node built-in imports in built dist/ ESM output when built", () => {
    if (!existsSync(distDir)) {
      return;
    }
    const builtFiles = collectFiles(distDir, /\.(?:js|d\.ts)$/);
    expect(builtFiles.length).toBeGreaterThan(0);

    for (const file of builtFiles) {
      const offenders = findNodeImports(file);
      expect(
        offenders,
        `Unexpected Node imports in ${relative(packageDir, file)}`,
      ).toEqual([]);
    }
  });
});
