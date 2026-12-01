// @vitest-environment jsdom

import { apiRoutes, type PlanMcpUpsertRequest } from "@agent-hub/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { http } from "msw";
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
let requests: PlanMcpUpsertRequest[];

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  requests = [];
  server.resetHandlers(...createHandlers());
  server.use(
    http.post<never, PlanMcpUpsertRequest>(
      apiRoutes.planMcpUpsert.path,
      async ({ request }) => {
        requests.push(await request.clone().json());
      },
    ),
  );
});

afterEach(async () => {
  const toastDismiss = screen.queryByRole("button", { name: "Dismiss" });
  if (toastDismiss) await userEvent.click(toastDismiss);
  cleanup();
  queryClient.clear();
});

afterAll(() => server.close());

async function renderForm(path = "/mcp/new", viaLink?: string) {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  if (viaLink) {
    await user.click(await screen.findByRole("link", { name: viaLink }));
  }
  await screen.findByRole("textbox", { name: "Name" });
  return user;
}

async function openReview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Review changes" }));
  return screen.findByRole("dialog", { name: "Review changes" });
}

async function applyReview(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  name: string,
) {
  await user.click(within(dialog).getByRole("button", { name: "Apply" }));
  await screen.findByRole("heading", { name: "MCP servers", level: 1 });
  await screen.findByRole("link", { name: `Edit ${name}` });
}

test("creates stdio with editable arguments, cwd, and an environment reference", async () => {
  const user = await renderForm("/mcp", "Add server");
  await user.type(
    screen.getByLabelText("Name", { exact: true }),
    "local-tools",
  );
  await user.type(screen.getByLabelText("Description"), "Local tools");
  await user.type(screen.getByLabelText("Command"), "node");
  await user.click(screen.getByRole("button", { name: "Add argument" }));
  await user.click(screen.getByRole("button", { name: "Add argument" }));
  await user.type(
    screen.getAllByLabelText("Argument", { exact: true })[1],
    "tools.js",
  );
  await user.click(
    screen.getAllByRole("button", { name: "Remove argument" })[0],
  );
  await user.type(screen.getByLabelText("Working directory"), "/workspace");
  await user.click(screen.getByRole("button", { name: "Add variable" }));
  await user.type(
    screen.getByLabelText("Variable name", { exact: true }),
    "TOOL_TOKEN",
  );
  expect(screen.getByLabelText<HTMLSelectElement>("Value source").value).toBe(
    "env",
  );
  await user.type(
    screen.getByLabelText("Source environment variable"),
    "DIFFERENT_TOKEN",
  );
  await user.click(screen.getByRole("checkbox", { name: "Claude Code" }));
  expect(
    screen
      .getByRole("checkbox", { name: "Claude Code" })
      .getAttribute("aria-describedby"),
  ).toBeTruthy();
  expect(
    screen.getByText("Claude Code does not support a working directory."),
  ).toBeTruthy();
  await user.click(screen.getByRole("checkbox", { name: "Codex" }));
  expect(
    screen.getByText(
      "Codex requires the source environment variable to match the variable name.",
    ),
  ).toBeTruthy();
  const reference = screen.getByLabelText("Source environment variable");
  await user.clear(reference);
  await user.type(reference, "TOOL_TOKEN");

  const dialog = await openReview(user);
  expect(requests).toEqual([
    {
      server: {
        name: "local-tools",
        description: "Local tools",
        transport: {
          type: "stdio",
          command: "node",
          args: ["tools.js"],
          cwd: "/workspace",
          env: { TOOL_TOKEN: { fromEnv: "TOOL_TOKEN" } },
        },
      },
      targets: { "claude-code": { enabled: true }, codex: { enabled: true } },
    },
  ]);
  await applyReview(user, dialog, "local-tools");
});

test("creates HTTP with a header reference and a bearer token variable", async () => {
  const user = await renderForm();
  await user.type(
    screen.getByLabelText("Name", { exact: true }),
    "remote-tools",
  );
  await user.selectOptions(screen.getByLabelText("Transport"), "http");
  await user.type(
    screen.getByLabelText("URL"),
    "https://tools.example.test/mcp",
  );
  await user.type(
    screen.getByLabelText("Bearer token environment variable"),
    "TOOLS_TOKEN",
  );
  await user.click(screen.getByRole("button", { name: "Add header" }));
  await user.type(screen.getByLabelText("Header name"), "X-Api-Key");
  await user.type(
    screen.getByLabelText("Source environment variable"),
    "TOOLS_KEY",
  );
  await user.click(screen.getByRole("checkbox", { name: "Codex" }));

  const dialog = await openReview(user);
  expect(requests).toEqual([
    {
      server: {
        name: "remote-tools",
        transport: {
          type: "http",
          url: "https://tools.example.test/mcp",
          headers: { "X-Api-Key": { fromEnv: "TOOLS_KEY" } },
          bearerTokenEnvVar: "TOOLS_TOKEN",
        },
      },
      targets: { codex: { enabled: true } },
    },
  ]);
  await applyReview(user, dialog, "remote-tools");
});

test("keeps an existing secret and the disabled Codex assignment on edit", async () => {
  const user = await renderForm("/mcp", "Edit github");
  expect(
    screen.getByLabelText<HTMLInputElement>("Name", { exact: true }).readOnly,
  ).toBe(true);
  expect(
    screen.getByRole("option", { name: "•••• (keep current)", selected: true }),
  ).toBeTruthy();
  expect(screen.queryByText("••••7f3a")).toBeNull();
  expect(document.body.innerHTML).not.toContain("••••7f3a");

  const dialog = await openReview(user);
  expect(requests[0]?.server.transport).toMatchObject({
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: { keep: true } },
  });
  expect(requests[0]?.targets).toEqual({
    "claude-code": { enabled: true },
    codex: { enabled: false },
  });
  await applyReview(user, dialog, "github");
});

test("replaces a secret, masks the input by default, and keeps the value out of review and storage", async () => {
  const user = await renderForm("/mcp/github/edit");
  const marker = "synthetic input";
  await user.selectOptions(screen.getByLabelText("Value source"), "literal");
  const field = screen.getByLabelText<HTMLInputElement>("Value", {
    exact: true,
  });
  expect(field.value).toBe("");
  expect(field.type).toBe("password");
  await user.type(field, marker);
  await user.click(screen.getByRole("button", { name: "Show value" }));
  expect(field.type).toBe("text");
  await user.click(screen.getByRole("button", { name: "Hide value" }));
  expect(field.type).toBe("password");
  expect(document.body.textContent).not.toContain(marker);

  const dialog = await openReview(user);
  expect(requests[0]?.server.transport).toMatchObject({
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: marker },
  });
  expect(dialog.outerHTML).not.toContain(marker);
  expect(JSON.stringify(window.localStorage)).not.toContain(marker);
  expect(JSON.stringify(window.sessionStorage)).not.toContain(marker);
  await applyReview(user, dialog, "github");
  expect(document.body.innerHTML).not.toContain(marker);
});

test("associates validation text with fields, announces errors, and passes axe", async () => {
  document.documentElement.lang = "en";
  document.title = "Agent Hub";
  const user = await renderForm();
  await user.type(screen.getByLabelText("Name", { exact: true }), "not valid");
  await user.click(screen.getByRole("button", { name: "Add variable" }));
  await user.type(
    screen.getByLabelText("Variable name", { exact: true }),
    "API_KEY",
  );
  await user.click(screen.getByRole("button", { name: "Review changes" }));

  expect(screen.getByRole("alert").textContent).toBe(
    "Check the highlighted fields.",
  );
  for (const [label, message] of [
    ["Name", "Use 1 to 64 letters, numbers, hyphens, or underscores."],
    ["Command", "Enter a command."],
    [
      "Source environment variable",
      "Enter the source environment variable name.",
    ],
  ]) {
    const field = screen.getByLabelText(label, { exact: true });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(
      document.getElementById(field.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toBe(message);
  }
  expect(
    screen
      .getByRole("group", { name: "Harnesses" })
      .getAttribute("aria-describedby"),
  ).toBe("mcp-form-target-error");
  expect(requests).toHaveLength(0);

  const results = await axe.run(document, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations).toEqual([]);
});
