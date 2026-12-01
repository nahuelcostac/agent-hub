import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createSandbox } from "@agent-hub/testkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SourceInspection } from "../sources/index.js";
import {
  createSourceStaging,
  DEFAULT_SOURCE_STAGING_TTL_MS,
} from "./source-staging.js";

async function existsOnDisk(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

const sandboxes: Array<Awaited<ReturnType<typeof createSandbox>>> = [];

async function makeSandbox() {
  const box = await createSandbox();
  sandboxes.push(box);
  return box;
}

afterEach(async () => {
  while (sandboxes.length > 0) {
    const box = sandboxes.pop();
    if (box) await box.cleanup();
  }
});

describe("createSourceStaging", () => {
  it("stores inspected sources under opaque IDs and clones reads", async () => {
    const box = await makeSandbox();
    const copyDir = join(box.home, "staging-copy");
    await mkdir(copyDir, { recursive: true });

    let clock = Date.parse("2026-12-01T10:00:00.000Z");
    const staging = createSourceStaging({ now: () => clock });

    const inspection: SourceInspection = {
      resolved: {
        kind: "local",
        path: join(box.home, "repo"),
        mode: "copy",
      },
      stagingDir: copyDir,
      skills: [
        {
          name: "pdf",
          relPath: "pdf",
          manifest: {
            name: "pdf",
            description: "PDF helper",
            frontmatter: { name: "pdf", description: "PDF helper" },
          },
          files: ["SKILL.md"],
          diagnostics: [],
        },
      ],
    };

    const stored = staging.put(inspection);
    expect(stored.sourceId).toBeTruthy();
    expect(stored.createdAt).toBe("2026-12-01T10:00:00.000Z");
    expect(Date.parse(stored.expiresAt) - Date.parse(stored.createdAt)).toBe(
      DEFAULT_SOURCE_STAGING_TTL_MS,
    );

    // Mutating caller copies must not affect internal storage.
    stored.skills.push({
      name: "injected",
      relPath: "injected",
      files: [],
      diagnostics: [],
    });

    const fetched = staging.get(stored.sourceId);
    expect(fetched.skills).toHaveLength(1);
    expect(fetched.skills[0]?.name).toBe("pdf");
    expect(fetched.stagingDir).toBe(copyDir);

    clock += DEFAULT_SOURCE_STAGING_TTL_MS - 1;
    expect(staging.get(stored.sourceId).sourceId).toBe(stored.sourceId);

    await staging.dispose();
    expect(await existsOnDisk(copyDir)).toBe(false);
  });

  it("expires entries after TTL and removes copied staging directories on prune", async () => {
    const box = await makeSandbox();
    const localCopyDir = join(box.home, "staged-local-copy");
    const githubCopyDir = join(box.home, "staged-github-copy");
    await mkdir(localCopyDir, { recursive: true });
    await mkdir(githubCopyDir, { recursive: true });
    await writeFile(join(localCopyDir, "SKILL.md"), "copied");
    await writeFile(join(githubCopyDir, "SKILL.md"), "cloned");

    let clock = 1_000;
    const staging = createSourceStaging({
      ttlMs: 60_000,
      now: () => clock,
    });

    const localEntry = staging.put({
      resolved: { kind: "local", path: join(box.home, "source"), mode: "copy" },
      stagingDir: localCopyDir,
      skills: [],
    });
    const githubEntry = staging.put({
      resolved: {
        kind: "github",
        repo: "owner/repo",
        url: "https://github.com/owner/repo",
      },
      stagingDir: githubCopyDir,
      skills: [],
    });

    clock += 60_000;

    expect(() => staging.get(localEntry.sourceId)).toThrowError(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
    expect(() => staging.get("unknown-id")).toThrowError(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );

    // prune() cleans up remaining expired entries and awaits all pending cleanups.
    const prunedCount = await staging.prune();
    expect(prunedCount).toBe(1);
    expect(await existsOnDisk(localCopyDir)).toBe(false);
    expect(await existsOnDisk(githubCopyDir)).toBe(false);

    expect(() => staging.get(githubEntry.sourceId)).toThrowError(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
  });

  it("never deletes original local directories in link mode or when stagingDir matches source path", async () => {
    const box = await makeSandbox();
    const linkedDir = join(box.home, "local-linked");
    const samePathDir = join(box.home, "local-same-path");
    await mkdir(linkedDir, { recursive: true });
    await mkdir(samePathDir, { recursive: true });
    await writeFile(join(linkedDir, "SKILL.md"), "keep me");
    await writeFile(join(samePathDir, "SKILL.md"), "keep me too");

    let clock = 1_000;
    const staging = createSourceStaging({
      ttlMs: 1_000,
      now: () => clock,
    });

    const linked = staging.put({
      resolved: { kind: "local", path: linkedDir, mode: "link" },
      stagingDir: linkedDir,
      skills: [],
    });
    const samePath = staging.put({
      resolved: { kind: "local", path: samePathDir, mode: "copy" },
      stagingDir: samePathDir,
      skills: [],
    });

    expect(await staging.remove(linked.sourceId)).toBe(true);
    expect(await staging.remove(linked.sourceId)).toBe(false);

    clock += 2_000;
    await staging.prune();
    await staging.dispose();

    expect(await existsOnDisk(join(linkedDir, "SKILL.md"))).toBe(true);
    expect(await existsOnDisk(join(samePathDir, "SKILL.md"))).toBe(true);
    expect(() => staging.get(samePath.sourceId)).toThrowError(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
  });

  it("validates ttlMs and ignores cleanup errors gracefully", async () => {
    expect(() => createSourceStaging({ ttlMs: 0 })).toThrowError(
      expect.objectContaining({ code: "VALIDATION" }),
    );
    expect(() => createSourceStaging({ ttlMs: Number.NaN })).toThrowError(
      expect.objectContaining({ code: "VALIDATION" }),
    );

    const cleanupDir = vi.fn(async () => {
      throw new Error("disk busy");
    });
    const staging = createSourceStaging({ cleanupDir });
    const entry = staging.put({
      resolved: { kind: "local", path: "/source", mode: "copy" },
      stagingDir: "/tmp/staged-copy",
      skills: [],
    });

    await expect(staging.remove(entry.sourceId)).resolves.toBe(true);
    expect(cleanupDir).toHaveBeenCalledWith("/tmp/staged-copy");
  });
});
