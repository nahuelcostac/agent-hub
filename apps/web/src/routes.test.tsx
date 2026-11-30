// @vitest-environment jsdom
/// <reference types="node" />

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { AppRoutes } from "./routes.js";

afterEach(cleanup);

function renderShell(path = "/") {
  const onRefresh = vi.fn();
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes sandboxMode onRefresh={onRefresh} />
    </MemoryRouter>,
  );
  return onRefresh;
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
    ["Skills", "No skills to show"],
    ["MCP servers", "No MCP servers to show"],
    ["Changes & backups", "No changes or backups to show"],
    ["Dashboard", "No coding tools to show"],
  ]) {
    const link = nav.getByRole("link", { name: page });
    await user.click(link);
    await main.findByRole("heading", { level: 1, name: page });
    expect(
      main.getByRole("heading", { level: 2, name: emptyTitle }),
    ).toBeDefined();
    expect(nav.getByRole("link", { current: "page" })).toBe(link);
    expect(document.activeElement).toBe(screen.getByRole("main"));
  }
});

test("exposes the sandbox status and invokes refresh", async () => {
  const onRefresh = renderShell("/skills");
  await screen.findByRole("heading", { level: 1, name: "Skills" });
  const header = within(screen.getByRole("banner"));

  expect(header.getByText("Sandbox mode").textContent).toContain("On");
  await userEvent.click(header.getByRole("button", { name: "Refresh" }));
  expect(onRefresh).toHaveBeenCalledOnce();
});

test("has no axe violations in the shell", async () => {
  document.documentElement.lang = "en";
  document.title = "Agent Hub";
  renderShell();
  await screen.findByRole("heading", { level: 1, name: "Dashboard" });

  const results = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations).toEqual([]);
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
  expect(screen.getByRole("alert").textContent).toContain(
    "Could not load the example",
  );
  expect(screen.getByRole("status").textContent).toBe("Loading…");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(screen.getByText("Example reset")).toBeDefined();
});
