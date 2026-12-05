// @vitest-environment jsdom

import { apiRoutes, fixtures } from "@agent-hub/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { delay, HttpResponse, http } from "msw";
import { MemoryRouter } from "react-router";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { server } from "../../mocks/server.js";
import { AppRoutes } from "../../routes.js";

let queryClient: QueryClient;

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));

afterEach(() => {
  cleanup();
  queryClient.clear();
  server.resetHandlers();
});

afterAll(() => server.close());

function renderDashboard() {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

test("shows fixture harness details, counts and shortcuts", async () => {
  renderDashboard();

  for (const [harness, enabled, disabled, servers] of [
    [fixtures.harnesses[0], 6, 1, 4],
    [fixtures.harnesses[1], 5, 1, 3],
  ] as const) {
    const card = within(
      await screen.findByRole("region", { name: harness.displayName }),
    );

    expect(card.getByText("Detected")).toBeDefined();
    expect(card.getByText(harness.version ?? "")).toBeDefined();
    expect(card.getByText(harness.configRoot)).toBeDefined();
    for (const [label, count] of [
      ["Enabled skills", enabled],
      ["Disabled skills", disabled],
      ["MCP servers", servers],
    ] as const) {
      expect(
        card.getByText(label, { selector: "dt" }).nextElementSibling
          ?.textContent,
      ).toBe(String(count));
    }

    expect(
      card.getByRole("link", { name: "Skills" }).getAttribute("href"),
    ).toBe("/skills");
    expect(
      card.getByRole("link", { name: "MCP servers" }).getAttribute("href"),
    ).toBe("/mcp");
  }

  expect(screen.getAllByRole("region")).toHaveLength(2);
});

test("shows an undetected harness with its documentation link", async () => {
  const [claude, codex] = fixtures.harnesses;
  server.use(
    http.get(apiRoutes.listHarnesses.path, () =>
      HttpResponse.json([
        claude,
        { ...codex, installed: false, version: undefined },
      ]),
    ),
  );
  renderDashboard();

  const card = within(await screen.findByRole("region", { name: "Codex" }));
  expect(card.getByText("Not detected")).toBeDefined();
  expect(card.getByText("Unknown")).toBeDefined();
  expect(
    card
      .getByRole("link", { name: "Codex documentation" })
      .getAttribute("href"),
  ).toBe(codex.docsUrl);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("shows harness diagnostics as warnings", async () => {
  renderDashboard();

  const card = within(await screen.findByRole("region", { name: "Codex" }));
  expect(card.getByRole("heading", { name: "Warnings" })).toBeDefined();
  expect(card.getByRole("listitem").textContent).toBe(
    fixtures.harnesses[1].diagnostics[0].message,
  );
});

test("shows loading before the harness list arrives and then shows the empty state", async () => {
  server.use(
    http.get(apiRoutes.listHarnesses.path, async () => {
      await delay(500);
      return HttpResponse.json([]);
    }),
  );
  renderDashboard();

  expect(await screen.findByText("Loading harnesses…")).toBeDefined();
  expect(
    await screen.findByRole("heading", { name: "No coding tools to show" }),
  ).toBeDefined();
});

test("shows a catalog error and retries without showing false zero counts", async () => {
  server.use(
    http.get(apiRoutes.listMcpServers.path, () =>
      HttpResponse.json(
        {
          error: {
            code: "INTERNAL",
            message: "Could not read the MCP catalog",
          },
        },
        { status: 500 },
      ),
    ),
  );
  renderDashboard();

  expect((await screen.findByRole("alert")).textContent).toContain(
    "Could not load the dashboard",
  );
  expect(screen.queryByRole("region", { name: "Codex" })).toBeNull();

  server.resetHandlers();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("region", { name: "Codex" })).toBeDefined();
});

test("has no axe violations on the dashboard", async () => {
  document.documentElement.lang = "en";
  document.title = "Agent Hub";
  renderDashboard();
  await screen.findByRole("region", { name: "Codex" });

  const results = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations).toEqual([]);
});
