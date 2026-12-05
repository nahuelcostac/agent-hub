import { resolve } from "node:path";
import {
  AgentHubError,
  type Diagnostic,
  type FileChange,
  type ManagedSkill,
  type PlannedOperation,
  type SkillSource,
  type SkillUpdateEntry,
} from "@agent-hub/contracts";
import type { PlanStore } from "../apply/index.js";
import type { Environment } from "../environment/index.js";
import type { PlanningFs } from "../planning/index.js";
import {
  computeTreeHash,
  planRemoveStoredSkill,
  planStoreSkill,
  type Registry,
  storeDirFor,
} from "../registry/index.js";
import { isWithinSource } from "../sources/discover.js";
import {
  parseGithubSource,
  readSkillsLock,
  type SkillSourceResolver,
  type SkillsLockEntry,
} from "../sources/index.js";
import type { SkillService } from "./skills.js";
import type { SourceStaging } from "./source-staging.js";

type GithubSource = Extract<SkillSource, { kind: "github" }>;
type UpdatableSource =
  | GithubSource
  | (Extract<SkillSource, { kind: "local" }> & { mode: "copy" });

const CACHE_TTL_MS = 10 * 60_000;
const GIT_SHA = /^[a-f0-9]{40}$/i;
const CLI_DIAGNOSTIC: Diagnostic = {
  code: "SKILLS_CLI_REPORT_ONLY",
  severity: "info",
  message: "Use the Skills CLI to update this skill.",
};

function sourceFailure(message: string, code = "SOURCE_FETCH_FAILED") {
  return new AgentHubError("SOURCE_FETCH_FAILED", message, {
    diagnostics: [{ severity: "warning", code, message }],
  });
}

function createGithubTrees(
  env: Environment,
  fetchGithub: typeof fetch,
  now: () => number,
) {
  const token = env.env.GH_TOKEN?.trim() || env.env.GITHUB_TOKEN?.trim();
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "Agent-Hub",
    ...(token && { Authorization: `Bearer ${token}` }),
  };
  const cache = new Map<
    string,
    { expiresAt: number; response: Promise<unknown> }
  >();

  function request(url: string): Promise<unknown> {
    const cached = cache.get(url);
    if (cached && now() < cached.expiresAt) return cached.response;

    const entry = {
      expiresAt: Infinity,
      response: (async () => {
        let response: Response;
        try {
          response = await fetchGithub(url, {
            headers,
            redirect: "error",
            signal: AbortSignal.timeout(10_000),
          });
        } catch {
          throw sourceFailure(
            "Could not reach the GitHub API.",
            "GITHUB_NETWORK",
          );
        }
        if (
          response.status === 429 ||
          (response.status === 403 &&
            (response.headers.get("x-ratelimit-remaining") === "0" ||
              response.headers.has("retry-after")))
        ) {
          throw sourceFailure(
            "GitHub API rate limit reached. Try again later.",
            "GITHUB_RATE_LIMIT",
          );
        }
        if (!response.ok) {
          throw sourceFailure(
            `GitHub API request failed (HTTP ${response.status}).`,
          );
        }
        return response.json().catch(() => {
          throw sourceFailure("GitHub returned an invalid response.");
        });
      })(),
    };
    cache.set(url, entry);
    void entry.response.then(
      () => {
        entry.expiresAt = now() + CACHE_TTL_MS;
      },
      () => {
        entry.expiresAt = now() + CACHE_TTL_MS;
      },
    );
    return entry.response;
  }

  type TreeEntry = { path: string; type: string; sha: string };
  type Tree = { truncated: boolean; tree: TreeEntry[] };

  async function treeSha(
    source: GithubSource,
    ref = source.ref ?? "HEAD",
  ): Promise<string> {
    const { repo } = parseGithubSource(`${source.repo}@${ref}`);
    const base = `https://api.github.com/repos/${repo}`;
    const encodedRef = encodeURIComponent(ref);

    if (!source.subpath) {
      // The Trees API can echo the commit SHA when the input is a ref.
      const commit = (await request(`${base}/commits/${encodedRef}`)) as {
        commit?: { tree?: { sha?: string } };
      } | null;
      const sha = commit?.commit?.tree?.sha;
      if (typeof sha === "string" && GIT_SHA.test(sha)) return sha;
      throw sourceFailure("GitHub did not return the root tree SHA.");
    }

    async function readTree(id: string, recursive = false): Promise<Tree> {
      const result = (await request(
        `${base}/git/trees/${id}${recursive ? "?recursive=1" : ""}`,
      )) as Partial<Tree> | null;
      if (!Array.isArray(result?.tree)) {
        throw sourceFailure("GitHub did not return a valid tree.");
      }
      return { tree: result.tree, truncated: result.truncated === true };
    }

    function findDirectory(tree: Tree, path: string): string | undefined {
      const sha = tree.tree.find(
        (entry) => entry?.type === "tree" && entry.path === path,
      )?.sha;
      return typeof sha === "string" && GIT_SHA.test(sha) ? sha : undefined;
    }

    const fullTree = await readTree(encodedRef, true);
    const found = findDirectory(fullTree, source.subpath);
    if (found) return found;

    if (fullTree.truncated) {
      let id = encodedRef;
      for (const segment of source.subpath.split("/")) {
        const child = findDirectory(await readTree(id), segment);
        if (!child) {
          throw sourceFailure(
            "The skill directory was not found in the GitHub tree.",
          );
        }
        id = child;
      }
      return id;
    }
    throw sourceFailure(
      "The skill directory was not found in the GitHub tree.",
    );
  }

  return {
    treeSha,
    invalidate(source: GithubSource) {
      const base = `https://api.github.com/repos/${source.repo}`;
      const ref = encodeURIComponent(source.ref ?? "HEAD");
      cache.delete(`${base}/commits/${ref}`);
      cache.delete(`${base}/git/trees/${ref}?recursive=1`);
      cache.delete(`${base}/git/trees/${ref}`);
    },
    prune() {
      const time = now();
      for (const [url, entry] of cache) {
        if (time >= entry.expiresAt) cache.delete(url);
      }
    },
  };
}

function isUpdatable(source: SkillSource): source is UpdatableSource {
  return (
    source.kind === "github" ||
    (source.kind === "local" && source.mode === "copy")
  );
}

function updateEntry(
  name: string,
  current?: string,
  latest?: string,
  diagnostics: Diagnostic[] = [],
): SkillUpdateEntry {
  return {
    name,
    ...(current !== undefined && { current }),
    ...(latest !== undefined && { latest }),
    updateAvailable:
      current !== undefined && latest !== undefined && current !== latest,
    diagnostics,
  };
}

function sourceDiagnostic(
  name: string,
  error: unknown,
  severity: Diagnostic["severity"],
): Diagnostic {
  const diagnostic =
    error instanceof AgentHubError ? error.diagnostics?.[0] : undefined;
  return {
    code:
      diagnostic?.code ??
      (error instanceof AgentHubError ? error.code : "SOURCE_FETCH_FAILED"),
    severity,
    field: `skills.${name}`,
    message:
      diagnostic?.message ??
      `Could not read the update source or store for skill "${name}".`,
  };
}

function githubInspectionInput(source: GithubSource): {
  input: string;
  relPath: string;
} {
  const { repo } = parseGithubSource(source.repo);
  if (source.ref) {
    const path = source.subpath?.split("/").map(encodeURIComponent).join("/");
    return {
      input: `https://github.com/${repo}/tree/${encodeURIComponent(source.ref)}${path ? `/${path}` : ""}`,
      relPath: "",
    };
  }
  return {
    input: source.url.startsWith("git@github.com:")
      ? `git@github.com:${repo}.git`
      : repo,
    relPath: source.subpath ?? "",
  };
}

export function createSkillUpdates({
  env,
  registry,
  resolver,
  planStore,
  staging,
  createFs,
  now = Date.now,
  githubFetch = fetch,
}: {
  env: Environment;
  registry: Registry;
  resolver: SkillSourceResolver;
  planStore: PlanStore;
  staging: SourceStaging;
  createFs: () => PlanningFs;
  now?: () => number;
  githubFetch?: typeof fetch;
}): Pick<SkillService, "checkUpdates" | "planUpdate"> {
  const github = createGithubTrees(env, githubFetch, now);

  async function withSource<T>(
    name: string,
    source: UpdatableSource,
    evaluate: (content: {
      dir: string;
      manifest: ManagedSkill["manifest"];
      diagnostics: Diagnostic[];
      source: UpdatableSource;
    }) => Promise<{ result: T; keep?: boolean }>,
  ): Promise<T> {
    const request =
      source.kind === "github"
        ? { kind: "github" as const, ...githubInspectionInput(source) }
        : source;
    const inspection = await resolver.inspect(request);
    const staged = staging.put(inspection);
    let keep = false;
    try {
      const matches = staged.skills.filter(
        (skill) =>
          skill.name === name &&
          (request.kind === "local" || skill.relPath === request.relPath),
      );
      const [skill] = matches;
      if (
        !skill ||
        matches.length > 1 ||
        !skill.manifest ||
        skill.diagnostics.some(({ severity }) => severity === "error")
      ) {
        throw sourceFailure(
          `The source does not contain a unique, valid copy of "${name}".`,
          "SKILL_SOURCE_INVALID",
        );
      }

      const dir = resolve(staged.stagingDir, skill.relPath);
      if (!isWithinSource(staged.stagingDir, dir)) {
        throw new AgentHubError(
          "PATH_FORBIDDEN",
          "The skill directory escapes its source.",
        );
      }
      const result = await evaluate({
        dir,
        manifest: skill.manifest,
        diagnostics: skill.diagnostics,
        source:
          source.kind === "github" && staged.resolved.kind === "github"
            ? {
                ...source,
                commit: staged.resolved.commit,
                treeSha: staged.treeShas?.get(skill.relPath),
              }
            : source,
      });
      keep = result.keep === true;
      return result.result;
    } finally {
      if (!keep) await staging.remove(staged.sourceId);
    }
  }

  async function checkManaged({
    name,
    source,
    contentHash,
  }: ManagedSkill): Promise<SkillUpdateEntry> {
    if (source.kind === "skills-cli")
      return checkExternal(name, source.lockEntry);
    if (!isUpdatable(source)) return updateEntry(name);

    let current = source.kind === "github" ? source.treeSha : contentHash;
    try {
      if (source.kind === "github" && (current || source.commit)) {
        current ??= await github.treeSha(source, source.commit);
        return updateEntry(name, current, await github.treeSha(source));
      }

      // Local copies and early GitHub entries without Git metadata use the staged content hash.
      current = contentHash;
      return await withSource(name, source, async ({ dir }) => ({
        result: updateEntry(name, current, await computeTreeHash(dir)),
      }));
    } catch (error) {
      return updateEntry(name, current, undefined, [
        sourceDiagnostic(name, error, "warning"),
      ]);
    }
  }

  async function checkExternal(
    name: string,
    entry: SkillsLockEntry,
  ): Promise<SkillUpdateEntry> {
    const current =
      typeof entry.skillFolderHash === "string" &&
      GIT_SHA.test(entry.skillFolderHash)
        ? entry.skillFolderHash
        : undefined;
    if (
      entry.sourceType !== "github" ||
      !current ||
      typeof entry.source !== "string" ||
      typeof entry.skillPath !== "string"
    ) {
      return updateEntry(name, current, undefined, [CLI_DIAGNOSTIC]);
    }
    try {
      const source = parseGithubSource(entry.source);
      if (typeof entry.ref === "string") source.ref = entry.ref;
      source.subpath = entry.skillPath.replace(/(^|\/)SKILL\.md$/, "");
      return updateEntry(name, current, await github.treeSha(source), [
        CLI_DIAGNOSTIC,
      ]);
    } catch (error) {
      return updateEntry(name, current, undefined, [
        CLI_DIAGNOSTIC,
        sourceDiagnostic(name, error, "warning"),
      ]);
    }
  }

  return {
    async checkUpdates() {
      github.prune();
      const fs = createFs();
      const [{ skills }, lock] = await Promise.all([
        registry.read(fs),
        readSkillsLock(env, fs),
      ]);
      const names = [
        ...new Set([...Object.keys(skills), ...Object.keys(lock.entries)]),
      ].sort();
      return Promise.all(
        names.map((name) =>
          Object.hasOwn(skills, name)
            ? checkManaged(skills[name])
            : checkExternal(name, lock.entries[name]),
        ),
      );
    },

    async planUpdate({ names }) {
      if (!names.length)
        throw new AgentHubError(
          "VALIDATION",
          "Specify at least one skill to update.",
        );

      const fs = createFs();
      const data = await registry.read(fs);
      const operations: PlannedOperation[] = [];
      const changes: FileChange[] = [];
      const diagnostics: Diagnostic[] = [];

      for (const name of new Set(names)) {
        const skill = Object.hasOwn(data.skills, name)
          ? data.skills[name]
          : undefined;
        if (!skill || !isUpdatable(skill.source)) {
          diagnostics.push({
            code: "SKILL_UPDATE_UNSUPPORTED",
            severity: "error",
            field: `skills.${name}`,
            message: `Skill "${name}" is not managed as a GitHub or local copy.`,
          });
          continue;
        }

        try {
          const source = skill.source;
          await withSource(name, source, async (content) => {
            if (source.kind === "github") github.invalidate(source);
            const contentHash = await computeTreeHash(content.dir);
            const treeSha =
              content.source.kind === "github"
                ? content.source.treeSha
                : undefined;
            const previousTreeSha =
              source.kind === "github" ? source.treeSha : undefined;
            const treeChanged =
              treeSha !== undefined && treeSha !== previousTreeSha;
            const replaceContent =
              contentHash !== skill.contentHash ||
              (treeChanged && previousTreeSha !== undefined);
            if (!replaceContent && !treeChanged) {
              return { result: undefined };
            }
            if (skill.storePath !== storeDirFor(env, name)) {
              throw new AgentHubError(
                "PATH_FORBIDDEN",
                "The skill is outside the managed store.",
              );
            }
            // Keep each directory replacement together if source or path validation fails.
            const skillFs = createFs();
            if (replaceContent) {
              planRemoveStoredSkill(skillFs, env, name);
              planStoreSkill(skillFs, env, { name, fromDir: content.dir });
              changes.push(...(await skillFs.changes()));
            }
            data.skills[name] = {
              ...skill,
              manifest: content.manifest,
              source: content.source,
              contentHash,
              updatedAt: new Date(now()).toISOString(),
            };
            operations.push({
              kind: "skill.update",
              summary: `Update '${name}'`,
              subject: name,
            });
            diagnostics.push(...content.diagnostics);
            return { result: undefined, keep: replaceContent };
          });
        } catch (error) {
          diagnostics.push(sourceDiagnostic(name, error, "error"));
        }
      }

      if (operations.length) {
        registry.write(fs, data);
        changes.push(...(await fs.changes()));
      }
      return planStore.create({ operations, changes, diagnostics });
    },
  };
}
