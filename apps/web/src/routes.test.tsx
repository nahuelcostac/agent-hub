// @vitest-environment jsdom
/// <reference types="node" />

import { readFileSync } from "node:fs";
import { join } from "node:path";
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
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { queryKeys } from "./api/hooks/index.js";
import {
  type SandboxStatus,
  SandboxStatusContext,
} from "./components/AppShell.js";
import { t } from "./i18n/index.js";
import { server } from "./mocks/server.js";
import { AppRoutes } from "./routes.js";

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => server.close());

function renderShell(
  path = "/",
  options: {
    sandboxMode?: SandboxStatus;
    contextSandboxMode?: SandboxStatus;
  } = {},
) {
  const onRefresh = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const routes = (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes sandboxMode={options.sandboxMode} onRefresh={onRefresh} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  render(
    options.contextSandboxMode ? (
      <SandboxStatusContext.Provider value={options.contextSandboxMode}>
        {routes}
      </SandboxStatusContext.Provider>
    ) : (
      routes
    ),
  );
  return { onRefresh, queryClient };
}

test("navigates between all four sections and marks the current page", async () => {
  const user = userEvent.setup();
  renderShell();
  const nav = within(
    screen.getByRole("navigation", { name: "Main navigation" }),
  );
  const main = within(screen.getByRole("main"));
  const dashboard = nav.getByRole("link", { name: "Dashboard" });

  await main.findByRole("heading", { level: 1, name: "Dashboard" });
  expect(dashboard.getAttribute("aria-current")).toBe("page");
  await user.tab();
  expect(document.activeElement).toBe(
    screen.getByRole("link", { name: "Skip to content" }),
  );

  for (const [page, emptyTitle] of [
    ["Skills", null],
    ["MCP servers", null],
    ["Changes & backups", "No changes or backups to show"],
    ["Dashboard", null],
  ] as const) {
    const link = nav.getByRole("link", { name: page });
    await user.click(link);
    await main.findByRole("heading", { level: 1, name: page });
    if (emptyTitle) {
      expect(
        main.getByRole("heading", { level: 2, name: emptyTitle }),
      ).toBeDefined();
    }
    if (page === "Dashboard") {
      expect(
        await main.findByRole("region", { name: "Claude Code" }),
      ).toBeDefined();
    }
    expect(nav.getByRole("link", { current: "page" })).toBe(link);
    expect(document.activeElement).toBe(screen.getByRole("main"));
  }
});

test("renders not-found route with link back to dashboard", async () => {
  const user = userEvent.setup();
  renderShell("/does-not-exist");
  const main = within(screen.getByRole("main"));

  expect(
    main.getByRole("heading", { level: 1, name: "Page not found" }),
  ).toBeDefined();
  await user.click(main.getByRole("link", { name: "Go to dashboard" }));
  await main.findByRole("heading", { level: 1, name: "Dashboard" });
});

test("shows Unknown while loading and On when mock health reports sandbox mode", async () => {
  const { onRefresh } = renderShell("/skills");
  const header = within(screen.getByRole("banner"));
  const indicator = header.getByText("Sandbox mode");

  expect(indicator.textContent).toContain("Unknown");
  expect(indicator.getAttribute("data-status")).toBe("unknown");
  await header.findByText("On");
  expect(indicator.getAttribute("data-status")).toBe("on");
  await userEvent.click(header.getByRole("button", { name: "Refresh" }));
  expect(onRefresh).toHaveBeenCalledOnce();
});

test("shows Off when health reports sandbox mode is disabled", async () => {
  server.use(
    http.get(apiRoutes.getHealth.path, () =>
      HttpResponse.json({ ...fixtures.health, sandbox: false }),
    ),
  );
  renderShell("/skills");
  const header = within(screen.getByRole("banner"));

  await header.findByText("Off");
  expect(header.getByText("Sandbox mode").getAttribute("data-status")).toBe(
    "off",
  );
});

test("shows Unknown after a health request fails", async () => {
  server.use(
    http.get(
      apiRoutes.getHealth.path,
      () => new HttpResponse(null, { status: 500 }),
    ),
  );
  const { queryClient } = renderShell("/skills");
  const header = within(screen.getByRole("banner"));

  await waitFor(() => {
    expect(queryClient.getQueryState(queryKeys.health)?.status).toBe("error");
  });
  expect(header.getByText("Unknown")).toBeDefined();
  expect(header.getByText("Sandbox mode").getAttribute("data-status")).toBe(
    "unknown",
  );
});

test("exposes sandbox status from prop or context (on, off, override)", async () => {
  renderShell("/", { sandboxMode: "on" });
  await screen.findByRole("heading", { level: 1, name: "Dashboard" });
  const onIndicator = within(screen.getByRole("banner")).getByText(
    "Sandbox mode",
  );
  expect(onIndicator.textContent).toContain("On");
  expect(onIndicator.getAttribute("data-status")).toBe("on");
  cleanup();

  renderShell("/", { sandboxMode: "off" });
  await screen.findByRole("heading", { level: 1, name: "Dashboard" });
  const offIndicator = within(screen.getByRole("banner")).getByText(
    "Sandbox mode",
  );
  expect(offIndicator.textContent).toContain("Off");
  expect(offIndicator.getAttribute("data-status")).toBe("off");
  cleanup();

  renderShell("/", { contextSandboxMode: "on" });
  await screen.findByRole("heading", { level: 1, name: "Dashboard" });
  const ctxIndicator = within(screen.getByRole("banner")).getByText(
    "Sandbox mode",
  );
  expect(ctxIndicator.textContent).toContain("On");
  expect(ctxIndicator.getAttribute("data-status")).toBe("on");
  cleanup();

  renderShell("/", { contextSandboxMode: "on", sandboxMode: "off" });
  await screen.findByRole("heading", { level: 1, name: "Dashboard" });
  const overrideIndicator = within(screen.getByRole("banner")).getByText(
    "Sandbox mode",
  );
  expect(overrideIndicator.textContent).toContain("Off");
  expect(overrideIndicator.getAttribute("data-status")).toBe("off");
});

test("has no axe violations in the shell and playground", async () => {
  document.documentElement.lang = "en";
  document.title = "Agent Hub";
  renderShell();
  await screen.findByRole("heading", { level: 1, name: "Dashboard" });

  const shellResults = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(shellResults.violations).toEqual([]);
  cleanup();

  const user = userEvent.setup();
  renderShell("/__playground", { sandboxMode: "on" });
  await screen.findByRole("heading", {
    level: 1,
    name: "Component playground",
  });

  const controlsResults = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(controlsResults.violations).toEqual([]);

  await user.click(screen.getByRole("tab", { name: "Feedback" }));
  const feedbackResults = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(feedbackResults.violations).toEqual([]);
});

test("defines both system themes and uses tokens on the shell surfaces", () => {
  const styles = readFileSync(join(import.meta.dirname, "styles.css"), "utf8");
  const element = document.createElement("style");
  // Tailwind resolves this import at build time.
  element.textContent = styles.replace('@import "tailwindcss";', "");
  document.head.append(element);

  try {
    const sheet = element.sheet;
    if (!sheet) throw new Error("Missing app stylesheet");
    const computed = getComputedStyle(document.documentElement);
    expect(computed.getPropertyValue("--canvas")).toBe("#f4f7f6");
    expect(computed.getPropertyValue("--font-ui")).toContain("system-ui");
    expect(computed.getPropertyValue("--space")).toBe("0.25rem");

    const rules = Array.from(sheet.cssRules);
    const dark = rules.find(
      (rule): rule is CSSMediaRule =>
        rule instanceof CSSMediaRule &&
        rule.conditionText === "(prefers-color-scheme: dark)",
    );
    const darkTokens = dark?.cssRules[0] as CSSStyleRule | undefined;
    expect(darkTokens?.style.getPropertyValue("color-scheme")).toBe("dark");
    expect(darkTokens?.style.getPropertyValue("--canvas")).toBe("#131d1a");
    expect(
      rules
        .find(
          (rule): rule is CSSStyleRule =>
            rule instanceof CSSStyleRule &&
            rule.selectorText === ".app-sidebar",
        )
        ?.style.getPropertyValue("background"),
    ).toBe("var(--surface)");
  } finally {
    element.remove();
  }
});

test("shows the base components and supports keyboard interaction in the playground", async () => {
  const user = userEvent.setup();
  renderShell("/__playground");
  await screen.findByRole("heading", { name: "Component playground" });
  for (const label of [
    "Enabled",
    "Disabled",
    "Not installed",
    "Managed",
    "External",
    "Conflict",
  ]) {
    expect(screen.getByText(label)).toBeDefined();
  }

  expect(
    screen.getByRole("button", { name: "Secondary action" }),
  ).toBeDefined();
  expect(
    screen
      .getByRole("button", { name: "Disabled action" })
      .hasAttribute("disabled"),
  ).toBe(true);

  const toggle = screen.getByRole("switch", {
    name: "Example switch",
    checked: false,
  });
  toggle.focus();
  await user.keyboard("[Space]");
  expect(
    screen.getByRole("switch", { name: "Example switch", checked: true }),
  ).toBe(toggle);

  const dialogButton = screen.getByRole("button", {
    name: "Open example dialog",
  });
  await user.click(dialogButton);
  expect(screen.getByRole("dialog", { name: "Example dialog" })).toBeDefined();
  await user.keyboard("[Escape]");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(dialogButton);

  screen.getByRole("tab", { name: "Controls" }).focus();
  await user.keyboard("[ArrowRight]");
  expect(
    screen.getByRole("tab", { name: "Feedback", selected: true }),
  ).toBeDefined();
  expect(
    screen.getByRole("heading", { level: 2, name: "Nothing configured yet" }),
  ).toBeDefined();
  expect(screen.getByRole("button", { name: "Add item" })).toBeDefined();
  expect(screen.getByRole("alert").textContent).toContain(
    "Could not load the example",
  );
  expect(screen.getByRole("status").textContent).toBe("Loading…");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("Example reset")).toBeDefined();
});

test("defaults i18n strings to English and falls back when a locale is partial", () => {
  expect(t("dashboard")).toBe("Dashboard");
  expect(t("sandboxUnknown")).toBe("Unknown");
  expect(t("dashboard", "es")).toBe("Panel de control");
  expect(t("sandboxUnknown", "es")).toBe("Desconocido");
  expect(t("statusConflict", "es")).toBe("Conflict");
});
