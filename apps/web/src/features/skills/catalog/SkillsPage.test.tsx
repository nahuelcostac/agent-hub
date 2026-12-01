// @vitest-environment jsdom

import { apiRoutes, fixtures } from "@agent-hub/contracts";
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

function renderCatalog() {
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/skills"]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

function skillRow(name: string) {
  const row = screen
    .getByRole("rowheader", { name: new RegExp(name) })
    .closest("tr");
  if (!row) throw new Error(`Missing row for ${name}`);
  return within(row);
}

test("renders fixture skills, status badges and links with a column for each harness", async () => {
  renderCatalog();
  await screen.findByRole("table");
  for (const harness of fixtures.harnesses) {
    expect(
      screen.getByRole("columnheader", { name: harness.displayName }),
    ).toBeTruthy();
  }
  for (const skill of fixtures.skills) {
    expect(
      skillRow(skill.name)
        .getByRole("link", { name: skill.name })
        .getAttribute("href"),
    ).toBe(`/skills/${skill.name}`);
  }

  expect(
    screen.getByRole("link", { name: "Install skill" }).getAttribute("href"),
  ).toBe("/skills/install");
  expect(skillRow("commit-helper").getByText("GitHub")).toBeTruthy();
  expect(skillRow("commit-helper").getByText("Managed")).toBeTruthy();
  expect(skillRow("commit-helper").getByText("Update available")).toBeTruthy();
  expect(skillRow("test-writer").getByText("Local")).toBeTruthy();
  expect(skillRow("release-notes").getByText("npx skills")).toBeTruthy();
  expect(skillRow("pdf-tools").getByText("Unknown")).toBeTruthy();
  expect(skillRow("pdf-tools").getByText("External")).toBeTruthy();
  expect(skillRow("pdf-tools").getByText("Conflict")).toBeTruthy();
  const readOnly = skillRow("skill-creator");
  expect(readOnly.getByText("Read only")).toBeTruthy();
  expect(readOnly.queryByRole("switch")).toBeNull();
  expect(readOnly.queryByRole("button")).toBeNull();
});

test("reviews a toggle and refreshes the matrix only after applying", async () => {
  const user = renderCatalog();
  const name = "Enable commit-helper in Codex";
  const toggle = await screen.findByRole("switch", { name, checked: true });
  toggle.focus();
  await user.keyboard("[Space]");

  const review = await screen.findByRole("dialog", { name: "Review changes" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await user.click(within(review).getByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("switch", { name, checked: true })).toBe(
    toggle,
  );

  await user.click(toggle);
  await applyReview();
  await screen.findByRole("switch", { name, checked: false });
  expect(
    screen.getByRole("switch", {
      name: "Enable commit-helper in Claude Code",
      checked: true,
    }),
  ).toBeTruthy();
});

async function applyReview() {
  const dialog = await screen.findByRole("dialog", { name: "Review changes" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
}

test("reviews adding and removing a skill and confirms uninstall before review", async () => {
  const user = renderCatalog();
  await user.click(
    await screen.findByRole("button", { name: "Add test-writer to Codex" }),
  );
  await applyReview();
  await screen.findByRole("switch", {
    name: "Enable test-writer in Codex",
    checked: true,
  });

  await user.click(
    screen.getByRole("button", { name: "Remove test-writer from Codex" }),
  );
  await applyReview();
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
  await applyReview();
  await waitFor(() => {
    expect(screen.queryByRole("dialog", { name: "Review changes" })).toBeNull();
    expect(screen.queryByRole("link", { name: "test-writer" })).toBeNull();
  });
});

test("combines harness, state, source and case-insensitive text filters", async () => {
  const user = renderCatalog();
  await screen.findByRole("table");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Harness" }),
    "codex",
  );
  expect(screen.queryByRole("link", { name: "test-writer" })).toBeNull();
  await user.selectOptions(
    screen.getByRole("combobox", { name: "State" }),
    "disabled",
  );
  expect(screen.getAllByRole("rowheader")).toHaveLength(1);
  expect(screen.getByRole("link", { name: "code-review" })).toBeTruthy();
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Source" }),
    "local",
  );
  expect(
    screen.getByRole("heading", { name: "No skills match your filters" }),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getAllByRole("rowheader")).toHaveLength(fixtures.skills.length);
  const search = screen.getByRole("searchbox", { name: "Search skills" });
  await user.type(search, "  VITEST ");
  expect(screen.getAllByRole("rowheader")).toHaveLength(1);
  expect(screen.getByRole("link", { name: "test-writer" })).toBeTruthy();
});

test("adds a column from a third harness and respects its capabilities", async () => {
  const thirdHarness = {
    ...fixtures.harnesses[0],
    id: "third-harness",
    displayName: "Third harness",
    capabilities: {
      ...fixtures.harnesses[0].capabilities,
      skills: { install: false, toggle: false },
    },
  };
  server.use(
    http.get(apiRoutes.listHarnesses.path, () =>
      HttpResponse.json([...fixtures.harnesses, thirdHarness]),
    ),
  );

  renderCatalog();
  await screen.findByRole("columnheader", { name: "Third harness" });
  const matrix = within(screen.getByRole("table"));
  expect(matrix.getAllByRole("columnheader")).toHaveLength(
    fixtures.harnesses.length + 4,
  );
  expect(skillRow("commit-helper").getByText("Not installed")).toBeTruthy();
  expect(
    matrix.queryByRole("button", {
      name: "Add commit-helper to Third harness",
    }),
  ).toBeNull();
});

test("reports a load failure and retries to an empty catalog", async () => {
  server.use(
    http.get(apiRoutes.listSkills.path, () => HttpResponse.error(), {
      once: true,
    }),
  );
  const user = renderCatalog();
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Could not load skills",
  );
  server.use(http.get(apiRoutes.listSkills.path, () => HttpResponse.json([])));
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("heading", { name: "No skills to show" });
});

test("has no axe violations in the catalog", async () => {
  document.documentElement.lang = "en";
  document.title = "Agent Hub";
  renderCatalog();
  await screen.findByRole("table");
  const results = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations).toEqual([]);
});
