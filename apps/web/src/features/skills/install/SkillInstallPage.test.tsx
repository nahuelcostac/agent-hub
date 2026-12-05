// @vitest-environment jsdom

import {
  type ApiError,
  apiRoutes,
  fixtures,
  type InspectSkillSourceResponse,
  type PlanSkillInstallRequest,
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
  vi,
} from "vitest";
import { createHandlers } from "../../../mocks/handlers.js";
import { server } from "../../../mocks/server.js";
import { AppRoutes } from "../../../routes.js";
import { validateGithubInput, validateLocalPath } from "./validation.js";

let queryClient: QueryClient;

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  server.resetHandlers(...createHandlers());
});

afterEach(async () => {
  server.events.removeAllListeners();
  const toast = screen.queryByRole("button", { name: "Dismiss" });
  if (toast) await userEvent.click(toast);
  cleanup();
  queryClient.clear();
});

afterAll(() => server.close());

function renderWizard() {
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/skills/install"]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

async function expectNoAxeViolations() {
  document.documentElement.lang = "en";
  document.title = "Agent Hub";
  const results = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations).toEqual([]);
}

function getCurrentStepButton() {
  return screen.getByRole("button", { current: "step" });
}

test("completes the full GitHub install flow and navigates to the updated catalog", async () => {
  const user = renderWizard();
  await screen.findByRole("heading", { level: 1, name: "Install skills" });
  expect(getCurrentStepButton().textContent).toContain("Source");

  const planBodies: PlanSkillInstallRequest[] = [];
  server.events.on("request:start", async ({ request }) => {
    if (new URL(request.url).pathname === apiRoutes.planSkillInstall.path) {
      planBodies.push(
        (await request.clone().json()) as PlanSkillInstallRequest,
      );
    }
  });

  await user.type(
    screen.getByRole("textbox", { name: "Repository or URL" }),
    "example-org/agent-skills",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));

  // Step 2: Inspect
  await screen.findByRole("heading", {
    level: 2,
    name: "Select skills to install",
  });
  expect(getCurrentStepButton().textContent).toContain("Inspect");
  expect(
    screen.getByText(
      "Skills can contain scripts. Agent Hub never runs them, but review what you install.",
    ),
  ).toBeTruthy();

  const sqlCheckbox = screen.getByRole("checkbox", { name: "sql-optimizer" });
  const legacyCheckbox = screen.getByRole("checkbox", {
    name: "legacy-helper",
  });
  expect((sqlCheckbox as HTMLInputElement).checked).toBe(true);
  expect((legacyCheckbox as HTMLInputElement).checked).toBe(true);
  expect(screen.getByText("references/explain-checklist.md")).toBeTruthy();
  expect(
    screen.getByText(
      "SKILL.md exceeds the recommended 500 lines and may be truncated by some harnesses.",
    ),
  ).toBeTruthy();

  // Deselect legacy-helper so only sql-optimizer is installed.
  await user.click(legacyCheckbox);
  expect((legacyCheckbox as HTMLInputElement).checked).toBe(false);

  await user.click(screen.getByRole("button", { name: "Continue" }));

  // Step 3: Harnesses
  await screen.findByRole("heading", {
    level: 2,
    name: "Choose coding tools",
  });
  expect(getCurrentStepButton().textContent).toContain("Harnesses");
  const claudeBox = await screen.findByRole("checkbox", {
    name: "Claude Code",
  });
  const codexBox = screen.getByRole("checkbox", { name: "Codex" });
  expect((claudeBox as HTMLInputElement).checked).toBe(true);
  expect((codexBox as HTMLInputElement).checked).toBe(true);

  await user.click(screen.getByRole("button", { name: "Review changes" }));

  // Step 4: Review (<ChangeReview> dialog)
  const reviewDialog = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  expect(
    within(reviewDialog).getByText(/skill\.install sql-optimizer/),
  ).toBeTruthy();
  await waitFor(() => {
    expect(planBodies.at(-1)).toMatchObject({
      skills: ["sql-optimizer"],
      harnesses: ["claude-code", "codex"],
    });
    expect(planBodies.at(-1)?.mode).toBeUndefined();
  });

  await user.click(within(reviewDialog).getByRole("button", { name: "Apply" }));

  // Step 5: Done
  await screen.findByRole("heading", { level: 2, name: "Skills installed" });
  expect(getCurrentStepButton().textContent).toContain("Done");
  const main = within(screen.getByRole("main"));
  expect(
    main.getByRole("link", { name: "sql-optimizer" }).getAttribute("href"),
  ).toBe("/skills/sql-optimizer");
  expect(main.getByText(/mock_backup_/)).toBeTruthy();
  expect(main.getByText("1 file change applied")).toBeTruthy();

  const catalogLink = main.getByRole("link", { name: "View skills catalog" });
  expect(catalogLink.getAttribute("href")).toBe("/skills");
  await user.click(catalogLink);

  // Back in catalog: newly installed skill is present!
  await screen.findByRole("table");
  expect(screen.getByRole("link", { name: "sql-optimizer" })).toBeTruthy();
});

test("completes the local folder install flow with Copy default and Link mode", async () => {
  const user = renderWizard();
  await screen.findByRole("heading", { level: 1, name: "Install skills" });

  const capturedPlanRequests: PlanSkillInstallRequest[] = [];
  server.events.on("request:start", async ({ request }) => {
    if (new URL(request.url).pathname === apiRoutes.planSkillInstall.path) {
      capturedPlanRequests.push(
        (await request.clone().json()) as PlanSkillInstallRequest,
      );
    }
  });

  await user.click(screen.getByRole("tab", { name: "Local folder" }));

  const copyRadio = screen.getByRole("radio", { name: /^Copy/ });
  const linkRadio = screen.getByRole("radio", {
    name: /Link — for developing your own skill/,
  });
  expect((copyRadio as HTMLInputElement).checked).toBe(true);
  expect((linkRadio as HTMLInputElement).checked).toBe(false);

  // Choose Link mode and inspect local folder.
  await user.click(linkRadio);
  expect((linkRadio as HTMLInputElement).checked).toBe(true);

  await user.type(
    screen.getByRole("textbox", { name: "Folder path" }),
    "/Users/demo/workspace/my-local-skills",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));

  await screen.findByRole("heading", {
    level: 2,
    name: "Select skills to install",
  });
  expect(
    screen.getByText("/Users/demo/workspace/my-local-skills"),
  ).toBeTruthy();
  expect(screen.getByText("Mode: Link")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { level: 2, name: "Choose coding tools" });
  await user.click(screen.getByRole("button", { name: "Review changes" }));

  const dialog = await screen.findByRole("dialog", { name: "Review changes" });
  await waitFor(() => {
    expect(capturedPlanRequests.at(-1)).toMatchObject({
      mode: "link",
      skills: ["sql-optimizer", "legacy-helper"],
    });
  });

  await user.click(within(dialog).getByRole("button", { name: "Apply" }));
  await screen.findByRole("heading", { level: 2, name: "Skills installed" });
  expect(screen.getByText("Mode: Link")).toBeTruthy();

  // Reset and verify default Copy mode sends mode: "copy".
  await user.click(screen.getByRole("button", { name: "Install more skills" }));
  await screen.findByRole("heading", {
    level: 2,
    name: "Choose a skill source",
  });
  await user.click(screen.getByRole("tab", { name: "Local folder" }));
  expect(
    (screen.getByRole("radio", { name: /^Copy/ }) as HTMLInputElement).checked,
  ).toBe(true);

  server.use(
    http.post(apiRoutes.inspectSkillSource.path, () =>
      HttpResponse.json<InspectSkillSourceResponse>({
        sourceId: "src_local_copy",
        resolved: {
          kind: "local",
          path: "/Users/demo/workspace/another-skill",
          mode: "copy",
        },
        skills: [
          {
            name: "copy-demo",
            relPath: ".",
            manifest: {
              name: "copy-demo",
              description: "Demo local copy skill.",
              frontmatter: { name: "copy-demo" },
            },
            files: ["SKILL.md"],
            diagnostics: [],
          },
        ],
      }),
    ),
    http.post(apiRoutes.planSkillInstall.path, async ({ request }) => {
      const body = (await request.json()) as PlanSkillInstallRequest;
      expect(body.mode).toBe("copy");
      return HttpResponse.json({
        ...fixtures.changePlan,
        id: "plan_local_copy",
      });
    }),
  );

  await user.type(
    screen.getByRole("textbox", { name: "Folder path" }),
    "/Users/demo/workspace/another-skill",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  await screen.findByRole("checkbox", { name: "copy-demo" });
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await user.click(screen.getByRole("button", { name: "Review changes" }));
  await screen.findByRole("dialog", { name: "Review changes" });
});

test("validates GitHub and local inputs on the client before calling the API", async () => {
  const inspectSpy = vi.fn();
  server.use(
    http.post(apiRoutes.inspectSkillSource.path, () => {
      inspectSpy();
      return HttpResponse.json(fixtures.inspectSkillSource);
    }),
  );

  // Unit-level validation matrix
  expect(validateGithubInput("owner/repo")).toEqual({
    ok: true,
    value: "owner/repo",
  });
  expect(validateGithubInput("owner/repo@v1.2.3")).toEqual({
    ok: true,
    value: "owner/repo@v1.2.3",
  });
  expect(validateGithubInput("https://github.com/owner/repo/")).toEqual({
    ok: true,
    value: "https://github.com/owner/repo",
  });
  expect(
    validateGithubInput("https://github.com/owner/repo/tree/main/skills/foo"),
  ).toEqual({
    ok: true,
    value: "https://github.com/owner/repo/tree/main/skills/foo",
  });
  expect(validateGithubInput("git@github.com:owner/repo.git")).toEqual({
    ok: true,
    value: "git@github.com:owner/repo.git",
  });
  expect(validateGithubInput("https://gitlab.com/owner/repo").ok).toBe(false);
  expect(
    validateGithubInput("https://github.com/owner/repo/blob/main/SKILL.md").ok,
  ).toBe(false);
  expect(validateGithubInput("owner/repo@bad..ref").ok).toBe(false);
  expect(validateLocalPath("~/skills/my-skill")).toEqual({
    ok: true,
    value: "~/skills/my-skill",
  });
  expect(validateLocalPath("relative/path").ok).toBe(false);

  const user = renderWizard();
  await screen.findByRole("heading", { level: 1, name: "Install skills" });

  // Empty GitHub input
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  expect(screen.getByRole("alert").textContent).toContain(
    "Enter a GitHub repository",
  );
  expect(inspectSpy).not.toHaveBeenCalled();

  // Invalid GitHub URL
  const githubInput = screen.getByRole("textbox", {
    name: "Repository or URL",
  });
  await user.type(githubInput, "https://gitlab.com/org/skills");
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  expect(screen.getByRole("alert").textContent).toContain(
    "Enter a valid GitHub repository",
  );
  expect(githubInput.getAttribute("aria-invalid")).toBe("true");
  expect(inspectSpy).not.toHaveBeenCalled();

  // Switch to Local tab -> empty and relative path rejected
  await user.click(screen.getByRole("tab", { name: "Local folder" }));
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  expect(screen.getByRole("alert").textContent).toContain(
    "Enter a local folder path",
  );

  const localInput = screen.getByRole("textbox", { name: "Folder path" });
  await user.type(localInput, "relative/skills");
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  expect(screen.getByRole("alert").textContent).toContain(
    "Enter an absolute folder path",
  );
  expect(inspectSpy).not.toHaveBeenCalled();
});

test("shows invalid and conflicting skills with reasons and disables their checkboxes", async () => {
  server.use(
    http.post(apiRoutes.inspectSkillSource.path, () =>
      HttpResponse.json<InspectSkillSourceResponse>({
        sourceId: "src_mixed",
        resolved: {
          kind: "github",
          repo: "example-org/mixed-skills",
          ref: "main",
          commit: "1234567890abcdef1234567890abcdef12345678",
          url: "https://github.com/example-org/mixed-skills",
        },
        skills: [
          {
            name: "fresh-skill",
            relPath: "skills/fresh-skill",
            manifest: {
              name: "fresh-skill",
              description: "A brand new valid skill.",
              frontmatter: { name: "fresh-skill" },
            },
            files: ["SKILL.md", "scripts/check.sh"],
            diagnostics: [],
          },
          {
            name: "broken-skill",
            relPath: "skills/broken-skill",
            files: ["SKILL.md"],
            diagnostics: [
              {
                code: "SKILL_MD_INVALID",
                severity: "error",
                message: "Frontmatter is missing required field 'description'.",
                path: "skills/broken-skill/SKILL.md",
              },
            ],
          },
          {
            name: "commit-helper",
            relPath: "skills/commit-helper",
            manifest: {
              name: "commit-helper",
              description: "Conflicts with existing managed skill.",
              frontmatter: { name: "commit-helper" },
            },
            files: ["SKILL.md"],
            diagnostics: [],
          },
          {
            name: "pdf-tools",
            relPath: "skills/pdf-tools",
            manifest: {
              name: "pdf-tools",
              description: "Conflicts with existing external skill.",
              frontmatter: { name: "pdf-tools" },
            },
            files: ["SKILL.md"],
            diagnostics: [],
          },
          {
            name: "dup-skill",
            relPath: "a/dup-skill",
            manifest: {
              name: "dup-skill",
              description: "First duplicate.",
              frontmatter: { name: "dup-skill" },
            },
            files: ["SKILL.md"],
            diagnostics: [],
          },
          {
            name: "dup-skill",
            relPath: "b/dup-skill",
            manifest: {
              name: "dup-skill",
              description: "Second duplicate.",
              frontmatter: { name: "dup-skill" },
            },
            files: ["SKILL.md"],
            diagnostics: [],
          },
        ],
      }),
    ),
  );

  const user = renderWizard();
  await user.type(
    await screen.findByRole("textbox", { name: "Repository or URL" }),
    "example-org/mixed-skills",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));

  await screen.findByRole("heading", {
    level: 2,
    name: "Select skills to install",
  });

  const freshBox = screen.getByRole("checkbox", {
    name: "fresh-skill",
  }) as HTMLInputElement;
  const brokenBox = screen.getByRole("checkbox", {
    name: "broken-skill",
  }) as HTMLInputElement;
  const managedConflictBox = screen.getByRole("checkbox", {
    name: "commit-helper",
  }) as HTMLInputElement;
  const externalConflictBox = screen.getByRole("checkbox", {
    name: "pdf-tools",
  }) as HTMLInputElement;
  const duplicateBoxes = screen.getAllByRole("checkbox", {
    name: "dup-skill",
  }) as HTMLInputElement[];

  expect(freshBox.disabled).toBe(false);
  expect(freshBox.checked).toBe(true);

  expect(brokenBox.disabled).toBe(true);
  expect(brokenBox.checked).toBe(false);
  expect(
    screen.getByText("Frontmatter is missing required field 'description'."),
  ).toBeTruthy();

  expect(managedConflictBox.disabled).toBe(true);
  expect(managedConflictBox.checked).toBe(false);
  expect(
    screen.getByText(/Already installed and managed by Agent Hub/),
  ).toBeTruthy();

  expect(externalConflictBox.disabled).toBe(true);
  expect(externalConflictBox.checked).toBe(false);
  expect(screen.getByText(/already exists in Claude Code, Codex/)).toBeTruthy();

  expect(duplicateBoxes).toHaveLength(2);
  for (const box of duplicateBoxes) {
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(false);
  }
  expect(
    screen.getAllByText(
      "Multiple skills with this name were found in the same source.",
    ),
  ).toHaveLength(2);

  // Unchecking the only valid skill disables Continue.
  await user.click(freshBox);
  expect(
    (screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});

test("preselects detected harnesses and disables not-installed or unsupported ones", async () => {
  server.use(
    http.get(apiRoutes.listHarnesses.path, () =>
      HttpResponse.json([
        fixtures.harnesses[0],
        {
          ...fixtures.harnesses[1],
          installed: false,
          version: undefined,
          binaryPath: undefined,
        },
        {
          ...fixtures.harnesses[0],
          id: "readonly-tool",
          displayName: "Read-only Tool",
          capabilities: {
            ...fixtures.harnesses[0].capabilities,
            skills: { install: false, toggle: false },
          },
        },
      ]),
    ),
  );

  const user = renderWizard();
  await user.type(
    await screen.findByRole("textbox", { name: "Repository or URL" }),
    "example-org/agent-skills",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  await screen.findByRole("heading", {
    level: 2,
    name: "Select skills to install",
  });
  await user.click(screen.getByRole("button", { name: "Continue" }));

  const claudeBox = (await screen.findByRole("checkbox", {
    name: "Claude Code",
  })) as HTMLInputElement;
  const codexBox = screen.getByRole("checkbox", {
    name: "Codex",
  }) as HTMLInputElement;
  const readonlyBox = screen.getByRole("checkbox", {
    name: "Read-only Tool",
  }) as HTMLInputElement;

  expect(claudeBox.checked).toBe(true);
  expect(claudeBox.disabled).toBe(false);

  expect(codexBox.checked).toBe(false);
  expect(codexBox.disabled).toBe(true);
  expect(screen.getByText("Not installed")).toBeTruthy();
  expect(
    screen.getByText(
      "Not detected on this machine. Install it first to enable skills here.",
    ),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: "Installation docs for Codex" })
      .getAttribute("href"),
  ).toBe(fixtures.harnesses[1].docsUrl);

  expect(readonlyBox.checked).toBe(false);
  expect(readonlyBox.disabled).toBe(true);
  expect(
    screen.getByText("This coding tool does not support skill installation."),
  ).toBeTruthy();

  // Unchecking the only enabled harness disables Review changes.
  await user.click(claudeBox);
  expect(
    (
      screen.getByRole("button", {
        name: "Review changes",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(
    screen.getByText("Select at least one coding tool to continue."),
  ).toBeTruthy();
});

test("displays clear error states for missing git, repo not found, invalid local path, and expired source", async () => {
  const user = renderWizard();
  await screen.findByRole("heading", { level: 1, name: "Install skills" });

  // 1. Missing git error
  server.use(
    http.post(
      apiRoutes.inspectSkillSource.path,
      () =>
        HttpResponse.json<ApiError>(
          {
            error: {
              code: "SOURCE_FETCH_FAILED",
              message:
                "Git is required to fetch GitHub skills. Install Git and make it available on PATH.",
            },
          },
          { status: 502 },
        ),
      { once: true },
    ),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Repository or URL" }),
    "example-org/agent-skills",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Git is required",
  );

  // 2. Repo not found error on retry
  server.use(
    http.post(
      apiRoutes.inspectSkillSource.path,
      () =>
        HttpResponse.json<ApiError>(
          {
            error: {
              code: "NOT_FOUND",
              message: "Repository example-org/missing not found.",
            },
          },
          { status: 404 },
        ),
      { once: true },
    ),
  );
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Repository not found",
  );

  // 3. Local folder validation error
  await user.click(screen.getByRole("tab", { name: "Local folder" }));
  server.use(
    http.post(
      apiRoutes.inspectSkillSource.path,
      () =>
        HttpResponse.json<ApiError>(
          {
            error: {
              code: "VALIDATION",
              message: "The local skill source directory does not exist.",
            },
          },
          { status: 400 },
        ),
      { once: true },
    ),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Folder path" }),
    "/Users/demo/does-not-exist",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Invalid folder path",
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "The local skill source directory does not exist.",
  );

  // 4. Retry succeeds, then planSkillInstall returns expired source (NOT_FOUND)
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("heading", {
    level: 2,
    name: "Select skills to install",
  });
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { level: 2, name: "Choose coding tools" });

  server.use(
    http.post(
      apiRoutes.planSkillInstall.path,
      () =>
        HttpResponse.json<ApiError>(
          { error: { code: "NOT_FOUND", message: "Skill source not found" } },
          { status: 404 },
        ),
      { once: true },
    ),
  );
  await user.click(screen.getByRole("button", { name: "Review changes" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Inspected source expired",
  );
  await user.click(screen.getByRole("button", { name: "Back to source" }));
  await screen.findByRole("heading", {
    level: 2,
    name: "Choose a skill source",
  });
});

test("supports stepper keyboard navigation, Back/Next, and cancelling ChangeReview", async () => {
  const user = renderWizard();
  await user.type(
    await screen.findByRole("textbox", { name: "Repository or URL" }),
    "example-org/agent-skills",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  await screen.findByRole("heading", {
    level: 2,
    name: "Select skills to install",
  });
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { level: 2, name: "Choose coding tools" });

  // Open review dialog and cancel -> returns to Harnesses step
  await user.click(screen.getByRole("button", { name: "Review changes" }));
  const dialog = await screen.findByRole("dialog", { name: "Review changes" });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  const harnessesHeading = await screen.findByRole("heading", {
    level: 2,
    name: "Choose coding tools",
  });
  expect(getCurrentStepButton().textContent).toContain("Harnesses");
  // The wizard moves focus to the step heading on the next animation frame;
  // wait for it so it cannot steal focus from the stepper below.
  await waitFor(() => expect(document.activeElement).toBe(harnessesHeading));

  // Keyboard navigation in stepper: ArrowLeft from Harnesses focuses Inspect, Enter navigates there
  const currentStep = getCurrentStepButton();
  currentStep.focus();
  await user.keyboard("[ArrowLeft]");
  expect(document.activeElement?.textContent).toContain("Inspect");
  await user.keyboard("[Enter]");
  await screen.findByRole("heading", {
    level: 2,
    name: "Select skills to install",
  });
  expect(getCurrentStepButton().textContent).toContain("Inspect");

  // Back button returns to Source and preserves input
  await user.click(screen.getByRole("button", { name: "Back" }));
  await screen.findByRole("heading", {
    level: 2,
    name: "Choose a skill source",
  });
  expect(
    (
      screen.getByRole("textbox", {
        name: "Repository or URL",
      }) as HTMLInputElement
    ).value,
  ).toBe("example-org/agent-skills");
});

test("has no axe accessibility violations on any wizard step", async () => {
  server.use(
    http.post(apiRoutes.inspectSkillSource.path, () =>
      HttpResponse.json<InspectSkillSourceResponse>({
        sourceId: "src_a11y",
        resolved: fixtures.inspectSkillSource.resolved,
        skills: [
          ...fixtures.inspectSkillSource.skills,
          {
            name: "commit-helper",
            relPath: "skills/commit-helper",
            manifest: {
              name: "commit-helper",
              description: "Already installed skill.",
              frontmatter: { name: "commit-helper" },
            },
            files: ["SKILL.md"],
            diagnostics: [],
          },
          {
            name: "invalid-skill",
            relPath: "skills/invalid-skill",
            files: ["SKILL.md"],
            diagnostics: [
              {
                code: "SKILL_MD_INVALID",
                severity: "error",
                message: "Missing description.",
              },
            ],
          },
        ],
      }),
    ),
    http.get(apiRoutes.listHarnesses.path, () =>
      HttpResponse.json([
        fixtures.harnesses[0],
        { ...fixtures.harnesses[1], installed: false },
      ]),
    ),
    http.post(apiRoutes.planSkillInstall.path, () =>
      HttpResponse.json(fixtures.changePlan),
    ),
  );

  const user = renderWizard();
  await screen.findByRole("heading", { level: 1, name: "Install skills" });

  // Step 1: GitHub tab
  await expectNoAxeViolations();

  // Step 1: Local tab
  await user.click(screen.getByRole("tab", { name: "Local folder" }));
  await expectNoAxeViolations();

  // Switch back to GitHub and inspect
  await user.click(screen.getByRole("tab", { name: "GitHub" }));
  await user.type(
    screen.getByRole("textbox", { name: "Repository or URL" }),
    "example-org/agent-skills",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));

  // Step 2: Inspect
  await screen.findByRole("heading", {
    level: 2,
    name: "Select skills to install",
  });
  await expectNoAxeViolations();

  // Step 3: Harnesses
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { level: 2, name: "Choose coding tools" });
  await expectNoAxeViolations();

  // Step 4: Review dialog open
  await user.click(screen.getByRole("button", { name: "Review changes" }));
  const dialog = await screen.findByRole("dialog", { name: "Review changes" });
  await expectNoAxeViolations();

  // Step 5: Done
  await user.click(within(dialog).getByRole("button", { name: "Apply" }));
  await screen.findByRole("heading", { level: 2, name: "Skills installed" });
  await expectNoAxeViolations();
});

test("shows loading spinner during inspection, empty discovery state, and file list toggle", async () => {
  let resolveInspect!: () => void;
  server.use(
    http.post(apiRoutes.inspectSkillSource.path, async () => {
      await new Promise<void>((resolve) => {
        resolveInspect = resolve;
      });
      return HttpResponse.json<InspectSkillSourceResponse>({
        sourceId: "src_empty",
        resolved: {
          kind: "github",
          repo: "example-org/empty-repo",
          url: "https://github.com/example-org/empty-repo",
        },
        skills: [],
      });
    }),
  );

  const user = renderWizard();
  await user.type(
    await screen.findByRole("textbox", { name: "Repository or URL" }),
    "example-org/empty-repo",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));

  // Loading state while request is pending
  expect(await screen.findByRole("status")).toBeTruthy();
  expect(screen.getByText("Inspecting GitHub repository…")).toBeTruthy();
  expect(
    (
      screen.getByRole("button", {
        name: "Inspect source",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);

  resolveInspect();
  await screen.findByRole("heading", {
    level: 2,
    name: "No skills found in this source",
  });
  await user.click(screen.getByRole("button", { name: "Back" }));

  // Skill with > 6 files shows expand/collapse toggle
  server.use(
    http.post(apiRoutes.inspectSkillSource.path, () =>
      HttpResponse.json<InspectSkillSourceResponse>({
        sourceId: "src_many_files",
        resolved: fixtures.inspectSkillSource.resolved,
        skills: [
          {
            name: "multi-file-skill",
            relPath: "skills/multi-file-skill",
            manifest: {
              name: "multi-file-skill",
              description: "Skill with many files.",
              frontmatter: { name: "multi-file-skill" },
            },
            files: [
              "SKILL.md",
              "scripts/a.sh",
              "scripts/b.sh",
              "references/one.md",
              "references/two.md",
              "references/three.md",
              "references/four.md",
            ],
            diagnostics: [],
          },
        ],
      }),
    ),
  );

  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  await screen.findByRole("checkbox", { name: "multi-file-skill" });
  expect(screen.queryByText("references/four.md")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Show all 7 files" }));
  expect(screen.getByText("references/four.md")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Show fewer files" }));
  expect(screen.queryByText("references/four.md")).toBeNull();
});

test("recalculates a stale install plan inside ChangeReview and completes installation", async () => {
  const user = renderWizard();
  await user.type(
    await screen.findByRole("textbox", { name: "Repository or URL" }),
    "example-org/agent-skills",
  );
  await user.click(screen.getByRole("button", { name: "Inspect source" }));
  await screen.findByRole("heading", {
    level: 2,
    name: "Select skills to install",
  });
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { level: 2, name: "Choose coding tools" });

  await user.click(screen.getByRole("button", { name: "Review changes" }));
  const firstDialog = await screen.findByRole("dialog", {
    name: "Review changes",
  });

  // First apply fails with PLAN_STALE
  server.use(
    http.post(
      apiRoutes.applyPlan.path,
      () =>
        HttpResponse.json<ApiError>(
          { error: { code: "PLAN_STALE", message: "Config changed" } },
          { status: 409 },
        ),
      { once: true },
    ),
  );

  await user.click(within(firstDialog).getByRole("button", { name: "Apply" }));
  const recalcButton = await within(firstDialog).findByRole("button", {
    name: "Recalculate",
  });
  await user.click(recalcButton);

  // Recalculated plan applies cleanly
  const refreshedDialog = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  await waitFor(() => {
    expect(
      (
        within(refreshedDialog).getByRole("button", {
          name: "Apply",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });
  await user.click(
    within(refreshedDialog).getByRole("button", { name: "Apply" }),
  );
  await screen.findByRole("heading", { level: 2, name: "Skills installed" });
});
