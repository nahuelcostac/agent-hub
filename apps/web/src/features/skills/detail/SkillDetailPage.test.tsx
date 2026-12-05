// @vitest-environment jsdom

import {
  apiRoutes,
  fixtures,
  type SkillDetailResponse,
} from "@agent-hub/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { HttpResponse, http } from "msw";
import { MemoryRouter } from "react-router";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { createHandlers } from "../../../mocks/handlers.js";
import { server } from "../../../mocks/server.js";
import { AppRoutes } from "../../../routes.js";

let queryClient: QueryClient;

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  server.resetHandlers(...createHandlers());
});

afterEach(async () => {
  const toast = screen.queryByRole("button", { name: "Dismiss" });
  if (toast) await userEvent.click(toast);
  cleanup();
  queryClient.clear();
});

afterAll(() => server.close());

function renderDetail(path: string) {
  const result = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), ...result };
}

async function applyReview(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await screen.findByRole("dialog", { name: "Review changes" });
  await user.click(within(dialog).getByRole("button", { name: "Apply" }));
}

test("renders full fixture skill with markdown, frontmatter table, files, source and per-harness status", async () => {
  renderDetail("/skills/commit-helper");

  await screen.findByRole("heading", { level: 2, name: "Coding tools" });
  expect(
    screen.getByRole("heading", { level: 1, name: "commit-helper" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Back to skills" }).getAttribute("href"),
  ).toBe("/skills");
  expect(screen.getByText("Managed")).toBeTruthy();
  expect(screen.getByText("Update available")).toBeTruthy();

  // Per-harness status and on-disk paths
  const harnessesSection = screen
    .getByRole("heading", { level: 2, name: "Coding tools" })
    .closest("section");
  if (!harnessesSection) throw new Error("Missing harnesses section");
  const harnessesScope = within(harnessesSection);
  expect(
    harnessesScope.getByText("/Users/demo/.claude/skills/commit-helper"),
  ).toBeTruthy();
  expect(
    harnessesScope.getByText("/Users/demo/.agents/skills/commit-helper"),
  ).toBeTruthy();
  expect(
    harnessesScope.getByRole("switch", {
      name: "Enable commit-helper in Claude Code",
      checked: true,
    }),
  ).toBeTruthy();
  expect(
    harnessesScope.getByRole("switch", {
      name: "Enable commit-helper in Codex",
      checked: true,
    }),
  ).toBeTruthy();

  // Source metadata
  const sourceSection = screen
    .getByRole("heading", { level: 2, name: "Source" })
    .closest("section");
  if (!sourceSection) throw new Error("Missing source section");
  const sourceScope = within(sourceSection);
  expect(sourceScope.getByText("example-org/agent-skills")).toBeTruthy();
  expect(sourceScope.getByText("main")).toBeTruthy();
  expect(sourceScope.getByText("skills/commit-helper")).toBeTruthy();
  expect(
    sourceScope.getByText("a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2"),
  ).toBeTruthy();
  const sourceLink = sourceScope.getByRole("link", {
    name: "https://github.com/example-org/agent-skills/tree/main/skills/commit-helper",
  });
  expect(sourceLink.getAttribute("rel")).toBe("noopener noreferrer");

  // File list
  const filesSection = screen
    .getByRole("heading", { level: 2, name: "Files" })
    .closest("section");
  if (!filesSection) throw new Error("Missing files section");
  const filesScope = within(filesSection);
  expect(filesScope.getByText("SKILL.md")).toBeTruthy();
  expect(filesScope.getByText("references/conventional-types.md")).toBeTruthy();

  // Frontmatter table
  const frontmatterSection = screen
    .getByRole("heading", { level: 2, name: "Frontmatter" })
    .closest("section");
  if (!frontmatterSection) throw new Error("Missing frontmatter section");
  const frontmatterScope = within(frontmatterSection);
  expect(
    frontmatterScope.getByRole("rowheader", { name: "argument-hint" }),
  ).toBeTruthy();
  expect(frontmatterScope.getByText("[scope]")).toBeTruthy();
  expect(
    frontmatterScope.getByRole("rowheader", { name: "allowed-tools" }),
  ).toBeTruthy();
  expect(frontmatterScope.getByText("Bash(git diff:*)")).toBeTruthy();
  expect(frontmatterScope.getByText("Bash(git status)")).toBeTruthy();

  // Rendered SKILL.md markdown (headings mapped cleanly below section h2)
  const markdownSection = screen
    .getByRole("heading", { level: 2, name: "SKILL.md" })
    .closest("section");
  if (!markdownSection) throw new Error("Missing markdown section");
  const markdownScope = within(markdownSection);
  expect(
    markdownScope.getByRole("heading", { level: 3, name: "Commit Helper" }),
  ).toBeTruthy();
  expect(
    markdownScope.getByRole("heading", { level: 4, name: "Steps" }),
  ).toBeTruthy();
  expect(
    markdownScope.getByText(/Keep the subject line under 72 characters/),
  ).toBeTruthy();
  expect(markdownScope.queryByText(/argument-hint/)).toBeNull();
});

test("renders local, skills-cli, diagnostics, and read-only skills accurately", async () => {
  renderDetail("/skills/test-writer");
  await screen.findByRole("heading", { level: 2, name: "Source" });
  expect(
    screen.getByText("/Users/demo/workspace/local-skills/test-writer"),
  ).toBeTruthy();
  expect(screen.getByText("Symbolic link")).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Add test-writer to Codex" }),
  ).toBeTruthy();
  cleanup();

  renderDetail("/skills/refactor-guard");
  await screen.findByRole("heading", { level: 2, name: "Source" });
  expect(screen.getByText("example-org/refactor-guard")).toBeTruthy();
  expect(screen.getByText("2.1.0")).toBeTruthy();
  cleanup();

  renderDetail("/skills/pdf-tools");
  const diagnosticsHeading = await screen.findByRole("heading", {
    level: 2,
    name: "Diagnostics",
  });
  const diagnosticsSection = diagnosticsHeading.closest("section");
  if (!diagnosticsSection) throw new Error("Missing diagnostics section");
  expect(
    within(diagnosticsSection).getByText("SKILL_CONTENT_CONFLICT"),
  ).toBeTruthy();
  expect(
    within(diagnosticsSection).getByText(
      "Skill 'pdf-tools' has different contents in Claude Code and Codex.",
    ),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Uninstall/ })).toBeNull();
  cleanup();

  renderDetail("/skills/skill-creator");
  await screen.findByText("Read only");
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.queryByRole("button", { name: /Uninstall/ })).toBeNull();
});

test("sanitizes malicious SKILL.md without executing scripts, event handlers, or javascript links", async () => {
  const maliciousSkill: SkillDetailResponse = {
    ...fixtures.skillDetail,
    name: "xss-skill",
    description: "Security test skill",
    files: ["SKILL.md"],
    skillMd: `---
name: xss-skill
description: Security test skill
---

# Security Test

<script>window.__skillXss = true;</script>
<img src="x" onerror="window.__skillXss = true" />
<svg onload="window.__skillXss = true"></svg>
<a href="javascript:alert(1)">Raw html link</a>

[Bad link](javascript:alert(1))
[Obfuscated link](java\tscript:alert(1))
[Data link](data:text/html,<script>alert(1)</script>)
[Safe docs](https://example.com/docs)
`,
  };

  server.use(
    http.get(apiRoutes.getSkill.path, ({ params }) =>
      params.name === "xss-skill"
        ? HttpResponse.json(maliciousSkill)
        : HttpResponse.json(
            { error: { code: "NOT_FOUND", message: "Skill not found" } },
            { status: 404 },
          ),
    ),
  );

  const { container } = renderDetail("/skills/xss-skill");
  await screen.findByRole("heading", { level: 3, name: "Security Test" });

  expect(document.querySelectorAll("script")).toHaveLength(0);
  for (const element of container.querySelectorAll("*")) {
    for (const attr of Array.from(element.attributes)) {
      expect(attr.name.toLowerCase().startsWith("on")).toBe(false);
    }
  }

  for (const anchor of container.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href") ?? "";
    expect(href.toLowerCase()).not.toMatch(/^\s*(javascript|data|vbscript):/);
  }

  expect(screen.queryByRole("link", { name: "Bad link" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Obfuscated link" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Data link" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Raw html link" })).toBeNull();
  expect(screen.getByText("Bad link")).toBeTruthy();

  const safeLink = screen.getByRole("link", { name: "Safe docs" });
  expect(safeLink.getAttribute("href")).toBe("https://example.com/docs");
  expect(safeLink.getAttribute("rel")).toBe("noopener noreferrer");
  expect(
    (window as Window & { __skillXss?: boolean }).__skillXss,
  ).toBeUndefined();
});

test("opens change review for toggle and refreshes state only after applying", async () => {
  const { user } = renderDetail("/skills/commit-helper");
  const switchName = "Enable commit-helper in Codex";
  const toggle = await screen.findByRole("switch", {
    name: switchName,
    checked: true,
  });

  await user.click(toggle);
  const review = await screen.findByRole("dialog", { name: "Review changes" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await user.click(within(review).getByRole("button", { name: "Cancel" }));
  expect(
    await screen.findByRole("switch", { name: switchName, checked: true }),
  ).toBe(toggle);

  await user.click(toggle);
  await applyReview(user);
  await screen.findByRole("switch", { name: switchName, checked: false });
  expect(
    screen.getByRole("switch", {
      name: "Enable commit-helper in Claude Code",
      checked: true,
    }),
  ).toBeTruthy();
});

test("supports assign and uninstall actions through change review", async () => {
  const { user } = renderDetail("/skills/test-writer");
  await user.click(
    await screen.findByRole("button", { name: "Add test-writer to Codex" }),
  );
  await applyReview(user);
  await screen.findByRole("switch", {
    name: "Enable test-writer in Codex",
    checked: true,
  });

  await user.click(
    screen.getByRole("button", { name: "Remove test-writer from Codex" }),
  );
  await applyReview(user);
  await screen.findByRole("button", { name: "Add test-writer to Codex" });

  await user.click(
    screen.getByRole("button", { name: "Uninstall test-writer" }),
  );
  const confirm = screen.getByRole("dialog", { name: "Uninstall test-writer" });
  await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog", { name: "Review changes" })).toBeNull();

  await user.click(
    screen.getByRole("button", { name: "Uninstall test-writer" }),
  );
  await user.click(
    within(
      screen.getByRole("dialog", { name: "Uninstall test-writer" }),
    ).getByRole("button", { name: "Review uninstall" }),
  );
  await applyReview(user);

  await waitFor(() => {
    expect(screen.queryByRole("dialog", { name: "Review changes" })).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "Skills" }),
    ).toBeTruthy();
  });
  expect(screen.queryByRole("link", { name: "test-writer" })).toBeNull();
});

test("shows not-found state for an unknown skill and links back to catalog", async () => {
  const { user } = renderDetail("/skills/does-not-exist");

  expect(
    await screen.findByRole("heading", { level: 2, name: "Skill not found" }),
  ).toBeTruthy();
  expect(
    screen.getByText(
      'The skill "does-not-exist" could not be found in your catalog.',
    ),
  ).toBeTruthy();

  await user.click(screen.getByRole("link", { name: "Back to skills" }));
  expect(
    await screen.findByRole("heading", { level: 1, name: "Skills" }),
  ).toBeTruthy();
});

test("shows load error state and recovers on retry", async () => {
  server.use(
    http.get(apiRoutes.getSkill.path, () => HttpResponse.error(), {
      once: true,
    }),
  );

  const { user } = renderDetail("/skills/commit-helper");
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Could not load skill",
  );

  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(
    await screen.findByRole("heading", { level: 3, name: "Commit Helper" }),
  ).toBeTruthy();
});

test("handles malformed YAML frontmatter gracefully and still renders markdown", async () => {
  const brokenSkill: SkillDetailResponse = {
    ...fixtures.skillDetail,
    name: "broken-frontmatter",
    skillMd: `---
name: [unclosed
---

# Still Readable

Body content still renders safely.
`,
  };
  server.use(
    http.get(apiRoutes.getSkill.path, () => HttpResponse.json(brokenSkill)),
  );

  renderDetail("/skills/broken-frontmatter");
  expect(
    await screen.findByRole("heading", { level: 3, name: "Still Readable" }),
  ).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain(
    "Could not parse YAML frontmatter",
  );
  expect(screen.getByText("Body content still renders safely.")).toBeTruthy();
});

test("has no axe violations on skill detail, diagnostics, and not-found views", async () => {
  document.documentElement.lang = "en";
  document.title = "Agent Hub";

  renderDetail("/skills/commit-helper");
  await screen.findByRole("heading", { level: 3, name: "Commit Helper" });
  const detailResults = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(detailResults.violations).toEqual([]);
  cleanup();

  renderDetail("/skills/pdf-tools");
  await screen.findByRole("heading", { level: 2, name: "Diagnostics" });
  const diagnosticsResults = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(diagnosticsResults.violations).toEqual([]);
  cleanup();

  renderDetail("/skills/does-not-exist");
  await screen.findByRole("heading", { level: 2, name: "Skill not found" });
  const notFoundResults = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(notFoundResults.violations).toEqual([]);
});
