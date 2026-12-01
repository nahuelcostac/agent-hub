// @vitest-environment jsdom

import {
  apiRoutes,
  type CatalogMcpServer,
  fixtures,
  type HarnessInfo,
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
import McpPage from "./McpPage.js";

let queryClient: QueryClient;
let tokenMeta: HTMLMetaElement;

beforeAll(() => {
  tokenMeta = document.createElement("meta");
  tokenMeta.name = "agent-hub-token";
  tokenMeta.content = "mock-session";
  document.head.append(tokenMeta);
  server.listen({ onUnhandledRequest: "error" });
});

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  server.resetHandlers(...createHandlers());
});

afterEach(async () => {
  const toastDismiss = screen.queryByRole("button", { name: "Dismiss" });
  if (toastDismiss) await userEvent.click(toastDismiss);
  cleanup();
  queryClient.clear();
});

afterAll(() => {
  server.close();
  tokenMeta.remove();
});

function renderMcpPage() {
  const user = userEvent.setup();
  const result = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/mcp"]}>
        <main>
          <McpPage />
        </main>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user, ...result };
}

test("renders fixture servers with one column per harness, badges, summaries, conflicts, and links", async () => {
  renderMcpPage();

  const table = await screen.findByRole("table", {
    name: "MCP servers and per-tool enablement status",
  });

  // Columns generated from HarnessInfo[]
  const columnHeaders = within(table).getAllByRole("columnheader");
  const headerTexts = columnHeaders.map((header) => header.textContent?.trim());
  expect(headerTexts).toContain("Server");
  expect(headerTexts).toContain("Actions");
  expect(headerTexts.some((text) => text?.includes("Claude Code"))).toBe(true);
  expect(headerTexts.some((text) => text?.includes("Codex"))).toBe(true);

  // Add server link → /mcp/new
  const addLink = screen.getByRole("link", { name: "Add server" });
  expect(addLink.getAttribute("href")).toBe("/mcp/new");

  // Verify each fixture server row
  const filesystemRow = screen.getByText("filesystem").closest("tr");
  expect(filesystemRow).not.toBeNull();
  if (filesystemRow) {
    expect(within(filesystemRow).getByText("Managed")).toBeTruthy();
    expect(within(filesystemRow).getByText("stdio")).toBeTruthy();
    expect(
      within(filesystemRow).getByText(
        "npx -y @modelcontextprotocol/server-filesystem /Users/demo/workspace",
      ),
    ).toBeTruthy();
    expect(
      within(filesystemRow).getByRole("switch", {
        name: "Enable filesystem in Claude Code",
        checked: true,
      }),
    ).toBeTruthy();
    expect(
      within(filesystemRow).getByRole("switch", {
        name: "Enable filesystem in Codex",
        checked: true,
      }),
    ).toBeTruthy();
    expect(
      within(filesystemRow)
        .getByRole("link", { name: "Edit filesystem" })
        .getAttribute("href"),
    ).toBe("/mcp/filesystem/edit");
  }

  const linearRow = screen.getByText("linear").closest("tr");
  expect(linearRow).not.toBeNull();
  if (linearRow) {
    expect(within(linearRow).getByText("http")).toBeTruthy();
    expect(
      within(linearRow).getByText("https://mcp.linear.example.com/mcp"),
    ).toBeTruthy();
    expect(
      within(linearRow).getByRole("switch", {
        name: "Enable linear in Claude Code",
        checked: true,
      }),
    ).toBeTruthy();
    expect(
      within(linearRow).getByRole("switch", {
        name: "Enable linear in Codex",
        checked: false,
      }),
    ).toBeTruthy();
  }

  const postgresRow = screen.getByText("postgres-analytics").closest("tr");
  expect(postgresRow).not.toBeNull();
  if (postgresRow) {
    expect(within(postgresRow).getByText("External")).toBeTruthy();
    expect(within(postgresRow).getByText("Conflict")).toBeTruthy();
    expect(
      within(postgresRow).getByText(
        "Server 'postgres-analytics' uses different arguments in Claude Code and Codex.",
      ),
    ).toBeTruthy();
  }
});

test("generates harness columns dynamically from HarnessInfo[] and shows disableInPlace tooltip only where false", async () => {
  const customHarness: HarnessInfo = {
    ...fixtures.harnesses[0],
    id: "opencode",
    displayName: "OpenCode",
    capabilities: {
      skills: { install: true, toggle: true },
      mcp: { transports: ["stdio", "http"], disableInPlace: false },
    },
  };
  server.use(
    http.get(apiRoutes.listHarnesses.path, () =>
      HttpResponse.json([...fixtures.harnesses, customHarness]),
    ),
  );

  const { user } = renderMcpPage();
  await screen.findByRole("table");

  expect(
    screen.getByRole("switch", {
      name: "Enable filesystem in OpenCode",
      checked: false,
    }),
  ).toBeTruthy();

  // Claude Code & OpenCode have disableInPlace: false → info trigger present
  const claudeInfo = screen.getByRole("button", {
    name: "How disabling works in Claude Code",
  });
  expect(
    screen.getByRole("button", { name: "How disabling works in OpenCode" }),
  ).toBeTruthy();
  // Codex has disableInPlace: true → no info trigger
  expect(
    screen.queryByRole("button", { name: "How disabling works in Codex" }),
  ).toBeNull();

  // Focusing the trigger reveals the tooltip explaining entry removal vs Agent Hub retention
  await user.hover(claudeInfo);
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip.textContent).toContain("removes its entry");
  expect(tooltip.textContent).toContain("Agent Hub keeps the definition");
});

test("toggles a server via ChangeReview and updates the view after apply", async () => {
  const { user } = renderMcpPage();

  const githubCodexSwitch = await screen.findByRole("switch", {
    name: "Enable github in Codex",
    checked: false,
  });

  // Cancel leaves switch unchanged
  await user.click(githubCodexSwitch);
  const reviewCancel = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  await user.click(
    within(reviewCancel).getByRole("button", { name: "Cancel" }),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(
    screen.getByRole("switch", {
      name: "Enable github in Codex",
      checked: false,
    }),
  ).toBeTruthy();

  // Apply updates the switch to checked
  await user.click(githubCodexSwitch);
  const reviewApply = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  expect(within(reviewApply).getByText("mcp.toggle github")).toBeTruthy();
  await user.click(within(reviewApply).getByRole("button", { name: "Apply" }));

  await waitFor(() => {
    expect(
      screen.getByRole("switch", {
        name: "Enable github in Codex",
        checked: true,
      }),
    ).toBeTruthy();
  });

  // Disabling in a disableInPlace: false harness (Claude Code) updates to unchecked
  const filesystemClaudeSwitch = screen.getByRole("switch", {
    name: "Enable filesystem in Claude Code",
    checked: true,
  });
  await user.click(filesystemClaudeSwitch);
  const reviewDisable = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  await user.click(
    within(reviewDisable).getByRole("button", { name: "Apply" }),
  );

  await waitFor(() => {
    expect(
      screen.getByRole("switch", {
        name: "Enable filesystem in Claude Code",
        checked: false,
      }),
    ).toBeTruthy();
  });
});

test("supports select-all for external servers, plan error alerts, and stale plan recalculation", async () => {
  const { user } = renderMcpPage();

  // Select all external servers via header checkbox, then deselect
  const selectAll = await screen.findByRole<HTMLInputElement>("checkbox", {
    name: "Select all external servers for import",
  });
  await user.click(selectAll);
  expect(screen.getByRole("button", { name: "Import (1)" })).toBeTruthy();
  await user.click(selectAll);
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Import" }).disabled,
  ).toBe(true);

  // Plan error alert appears and can be dismissed
  server.use(
    http.post(
      apiRoutes.planMcpToggle.path,
      () =>
        HttpResponse.json(
          { error: { code: "INTERNAL", message: "Planner unavailable" } },
          { status: 500 },
        ),
      { once: true },
    ),
  );
  await user.click(
    screen.getByRole("switch", { name: "Enable github in Codex" }),
  );
  const errorAlert = await screen.findByRole("alert");
  expect(errorAlert.textContent).toContain("Planner unavailable");
  await user.click(screen.getByRole("button", { name: "Dismiss error" }));
  expect(screen.queryByRole("alert")).toBeNull();

  // Stale plan triggers Recalculate and then applies cleanly
  server.use(
    http.post(
      apiRoutes.applyPlan.path,
      () =>
        HttpResponse.json(
          { error: { code: "PLAN_STALE", message: "Changed on disk" } },
          { status: 409 },
        ),
      { once: true },
    ),
  );
  await user.click(
    screen.getByRole("switch", { name: "Enable github in Codex" }),
  );
  const staleDialog = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  await user.click(within(staleDialog).getByRole("button", { name: "Apply" }));
  await user.click(
    await within(staleDialog).findByRole("button", { name: "Recalculate" }),
  );
  const refreshedDialog = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  await user.click(
    within(refreshedDialog).getByRole("button", { name: "Apply" }),
  );
  await waitFor(() => {
    expect(
      screen.getByRole("switch", {
        name: "Enable github in Codex",
        checked: true,
      }),
    ).toBeTruthy();
  });
});

test("disables switches for uninstalled harnesses and unsupported transports", async () => {
  const customHarnesses: HarnessInfo[] = [
    {
      ...fixtures.harnesses[0],
      installed: false,
    },
    {
      ...fixtures.harnesses[1],
      capabilities: {
        skills: { install: true, toggle: true },
        mcp: { transports: ["stdio"], disableInPlace: true },
      },
    },
  ];
  server.use(
    http.get(apiRoutes.listHarnesses.path, () =>
      HttpResponse.json(customHarnesses),
    ),
  );

  renderMcpPage();
  const claudeSwitch = await screen.findByRole<HTMLButtonElement>("switch", {
    name: "Enable linear in Claude Code",
  });
  const codexLinearSwitch = screen.getByRole<HTMLButtonElement>("switch", {
    name: "Enable linear in Codex",
  });
  const codexFsSwitch = screen.getByRole<HTMLButtonElement>("switch", {
    name: "Enable filesystem in Codex",
  });

  expect(claudeSwitch.disabled).toBe(true);
  expect(codexLinearSwitch.disabled).toBe(true);
  expect(codexFsSwitch.disabled).toBe(false);
});

test("multi-select imports unmanaged servers through ChangeReview and updates them to Managed", async () => {
  const extraExternal: CatalogMcpServer = {
    name: "local-sqlite",
    managed: false,
    server: {
      name: "local-sqlite",
      description: "Query a local SQLite database.",
      transport: {
        type: "stdio",
        command: "uvx",
        args: ["mcp-server-sqlite", "--db", "/Users/demo/app.db"],
        env: {},
      },
    },
    harnesses: {
      "claude-code": { state: "enabled" },
      codex: { state: "absent" },
    },
    conflicts: [],
  };

  let servers = [...structuredClone(fixtures.mcpServers), extraExternal];
  let planCounter = 0;
  const pendingImports = new Map<string, string[]>();

  server.use(
    http.get(apiRoutes.listMcpServers.path, () => HttpResponse.json(servers)),
    http.post(apiRoutes.planMcpImport.path, async ({ request }) => {
      const body = (await request.json()) as { names: string[] };
      const planId = `import_plan_${++planCounter}`;
      pendingImports.set(planId, body.names);
      return HttpResponse.json({
        ...fixtures.changePlan,
        id: planId,
        operations: [
          {
            kind: "mcp.import",
            subject: body.names.join(", "),
            summary: `Import ${body.names.join(", ")} into Agent Hub`,
          },
        ],
        diagnostics: [],
        blocking: false,
      });
    }),
    http.post(apiRoutes.applyPlan.path, ({ params }) => {
      const id = String(params.id);
      const importedNames = pendingImports.get(id) ?? [];
      servers = servers.map((entry) =>
        importedNames.includes(entry.name)
          ? { ...entry, managed: true }
          : entry,
      );
      return HttpResponse.json({
        planId: id,
        backupId: `backup_${id}`,
        appliedAt: new Date().toISOString(),
        changed: ["/Users/demo/.agent-hub/registry.json"],
      });
    }),
  );

  const { user } = renderMcpPage();

  const importButton = await screen.findByRole<HTMLButtonElement>("button", {
    name: "Import",
  });
  expect(importButton.disabled).toBe(true);

  // Select both external servers via multi-select
  await user.click(
    screen.getByRole("checkbox", {
      name: "Select postgres-analytics for import",
    }),
  );
  await user.click(
    screen.getByRole("checkbox", {
      name: "Select local-sqlite for import",
    }),
  );

  const importSelectedButton = screen.getByRole<HTMLButtonElement>("button", {
    name: "Import (2)",
  });
  expect(importSelectedButton.disabled).toBe(false);

  await user.click(importSelectedButton);

  const dialog = await screen.findByRole("dialog", { name: "Review changes" });
  expect(
    within(dialog).getByText(
      "Import postgres-analytics, local-sqlite into Agent Hub",
    ),
  ).toBeTruthy();
  await user.click(within(dialog).getByRole("button", { name: "Apply" }));

  await waitFor(() => {
    expect(screen.queryByText("External")).toBeNull();
  });
  const postgresRow = screen.getByText("postgres-analytics").closest("tr");
  const sqliteRow = screen.getByText("local-sqlite").closest("tr");
  expect(postgresRow && within(postgresRow).getByText("Managed")).toBeTruthy();
  expect(sqliteRow && within(sqliteRow).getByText("Managed")).toBeTruthy();
});

test("removes a server from a single harness or from all harnesses with confirmation", async () => {
  const { user } = renderMcpPage();

  // 1. Remove filesystem from Claude Code only
  await user.click(
    await screen.findByRole("button", { name: "Remove filesystem" }),
  );
  const removeDialog = await screen.findByRole("dialog", {
    name: "Remove filesystem",
  });
  await user.click(
    within(removeDialog).getByRole("radio", {
      name: /Remove from selected tools only/,
    }),
  );
  // First present harness (Claude Code) is pre-checked; verify Codex is unchecked
  const claudeCheckbox = within(removeDialog).getByRole<HTMLInputElement>(
    "checkbox",
    { name: "Claude Code" },
  );
  const codexCheckbox = within(removeDialog).getByRole<HTMLInputElement>(
    "checkbox",
    { name: "Codex" },
  );
  expect(claudeCheckbox.checked).toBe(true);
  expect(codexCheckbox.checked).toBe(false);

  await user.click(
    within(removeDialog).getByRole("button", { name: "Review removal" }),
  );

  const reviewSingle = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  await user.click(within(reviewSingle).getByRole("button", { name: "Apply" }));

  await waitFor(() => {
    expect(
      screen.getByRole("switch", {
        name: "Enable filesystem in Claude Code",
        checked: false,
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("switch", {
        name: "Enable filesystem in Codex",
        checked: true,
      }),
    ).toBeTruthy();
  });

  // 2. Remove linear from all tools
  await user.click(screen.getByRole("button", { name: "Remove linear" }));
  const removeAllDialog = await screen.findByRole("dialog", {
    name: "Remove linear",
  });
  await user.click(
    within(removeAllDialog).getByRole("button", { name: "Review removal" }),
  );
  const reviewAll = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  await user.click(within(reviewAll).getByRole("button", { name: "Apply" }));

  await waitFor(() => {
    expect(screen.queryByText("linear")).toBeNull();
  });
});

test("never exposes secret values in the DOM", async () => {
  const rawEnvSecret = "ghp_mockSecretTokenShouldNeverRender1234";
  const rawHeaderSecret = "Bearer_mockHeaderSecretShouldNeverRender5678";
  const rawUrlSecret = "urlSecretPass9999";

  const withSecrets: CatalogMcpServer[] = [
    ...structuredClone(fixtures.mcpServers),
    {
      name: "secret-check",
      managed: true,
      server: {
        name: "secret-check",
        transport: {
          type: "http",
          url: `https://demo:${rawUrlSecret}@mcp.secret.example.com/mcp`,
          headers: {
            Authorization: rawHeaderSecret,
          },
          bearerTokenEnvVar: "SECRET_BEARER_VAR",
        },
      },
      harnesses: {
        "claude-code": { state: "enabled" },
        codex: { state: "absent" },
      },
      conflicts: [],
    },
    {
      name: "env-secret-check",
      managed: true,
      server: {
        name: "env-secret-check",
        transport: {
          type: "stdio",
          command: "npx",
          args: ["-y", "example-mcp"],
          env: {
            API_TOKEN: rawEnvSecret,
          },
        },
      },
      harnesses: {
        "claude-code": { state: "enabled" },
        codex: { state: "enabled" },
      },
      conflicts: [],
    },
  ];

  server.use(
    http.get(apiRoutes.listMcpServers.path, () =>
      HttpResponse.json(withSecrets),
    ),
  );

  const { container } = renderMcpPage();
  await screen.findByText("secret-check");

  const domText = container.textContent ?? "";
  const domHtml = container.innerHTML;

  // Fixture's redacted secret value and synthetic raw secrets must not appear
  expect(domText).not.toContain("••••7f3a");
  expect(domHtml).not.toContain("••••7f3a");
  expect(domText).not.toContain(rawEnvSecret);
  expect(domHtml).not.toContain(rawEnvSecret);
  expect(domText).not.toContain(rawHeaderSecret);
  expect(domHtml).not.toContain(rawHeaderSecret);
  expect(domText).not.toContain(rawUrlSecret);
  expect(domHtml).not.toContain(rawUrlSecret);
  // Sanitized URL host/path is still displayed
  expect(domText).toContain("https://mcp.secret.example.com/mcp");
});

test("renders loading, empty, and error states with retry recovery", async () => {
  // 1. Empty state
  server.use(
    http.get(apiRoutes.listMcpServers.path, () => HttpResponse.json([])),
  );
  const { unmount } = renderMcpPage();
  expect(screen.getByRole("status")).toBeTruthy();
  expect(
    await screen.findByRole("heading", {
      level: 2,
      name: "No MCP servers to show",
    }),
  ).toBeTruthy();
  unmount();
  queryClient.clear();

  // 2. Error state + retry recovery
  let failFirst = true;
  server.use(
    http.get(apiRoutes.listMcpServers.path, () => {
      if (failFirst) {
        failFirst = false;
        return HttpResponse.json(
          { error: { code: "INTERNAL", message: "Simulated read failure" } },
          { status: 500 },
        );
      }
      return HttpResponse.json(fixtures.mcpServers);
    }),
  );

  const { user } = renderMcpPage();
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not load MCP servers");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("filesystem")).toBeTruthy();
});

test("has no axe violations on the populated matrix and remove confirmation dialog", async () => {
  const { user, container } = renderMcpPage();
  await screen.findByRole("table");

  const listResults = await axe.run(container, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(listResults.violations).toEqual([]);

  await user.click(screen.getByRole("button", { name: "Remove filesystem" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Remove filesystem",
  });
  const dialogResults = await axe.run(dialog, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(dialogResults.violations).toEqual([]);
});
