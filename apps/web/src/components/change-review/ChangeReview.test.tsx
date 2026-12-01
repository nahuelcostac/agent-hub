// @vitest-environment jsdom

import { apiRoutes, type ChangePlan, fixtures } from "@agent-hub/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { HttpResponse, http } from "msw";
import { useState } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import { createHandlers } from "../../mocks/handlers.js";
import { server } from "../../mocks/server.js";
import { ChangeReview, type ChangeReviewProps } from "./index.js";

let queryClient: QueryClient;
let token: HTMLMetaElement;

beforeAll(() => {
  token = document.createElement("meta");
  token.name = "agent-hub-token";
  token.content = "mock-session";
  document.head.append(token);
  server.listen({ onUnhandledRequest: "error" });
});

beforeEach(() => {
  queryClient = new QueryClient();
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
  token.remove();
});

function renderReview(props: Partial<ChangeReviewProps> = {}) {
  const user = userEvent.setup();
  const onApplied = vi.fn<ChangeReviewProps["onApplied"]>();
  const onCancel = vi.fn<ChangeReviewProps["onCancel"]>();
  const reviewProps = {
    plan: fixtures.changePlan,
    onApplied,
    onCancel,
    ...props,
  };
  render(
    <QueryClientProvider client={queryClient}>
      <ChangeReview {...reviewProps} />
    </QueryClientProvider>,
  );
  return { user, onApplied, onCancel };
}

function Caller({
  initiallyOpen = false,
  onApplied,
  onCancel,
}: Pick<ChangeReviewProps, "onApplied" | "onCancel"> & {
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open review
      </button>
      {open && (
        <ChangeReview
          plan={fixtures.changePlan}
          onCancel={() => {
            onCancel();
            setOpen(false);
          }}
          onApplied={(result) => {
            onApplied(result);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

test("groups the operations and shows the fixture files, diagnostics and backup note", async () => {
  const { user } = renderReview();
  const [config, link, registry] = fixtures.changePlan.changes;

  expect(screen.getByRole("dialog", { name: "Review changes" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Codex" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Claude Code" })).toBeTruthy();
  for (const operation of fixtures.changePlan.operations) {
    expect(screen.getByText(operation.summary)).toBeTruthy();
  }
  expect(
    screen.getByText(fixtures.changePlan.diagnostics[0].message),
  ).toBeTruthy();
  expect(
    screen.getByText("A backup will be created before applying."),
  ).toBeTruthy();

  const configToggle = screen.getByRole("button", {
    name: `Modify file ${config.path}`,
  });
  expect(configToggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText("+enabled = true")).toBeNull();
  await user.click(configToggle);
  expect(configToggle.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("+enabled = true").getAttribute("data-line")).toBe(
    "addition",
  );
  expect(screen.getByText("-enabled = false").getAttribute("data-line")).toBe(
    "removal",
  );
  expect(
    screen
      .getByText("+++ b/Users/demo/.codex/config.toml")
      .getAttribute("data-line"),
  ).toBe("context");
  expect(screen.getByText(/••••7f3a/)).toBeTruthy();
  await user.click(configToggle);
  expect(screen.queryByText("+enabled = true")).toBeNull();

  await user.click(
    screen.getByRole("button", { name: `Create symbolic link ${link.path}` }),
  );
  expect(screen.getByText(link.linkTarget as string)).toBeTruthy();
  expect(
    screen.getByRole("button", { name: `Modify file ${registry.path}` }),
  ).toBeTruthy();
});

test("lets the user expand and shorten a long diff", async () => {
  const plan = {
    ...fixtures.changePlan,
    changes: [
      {
        ...fixtures.changePlan.changes[0],
        diff:
          "@@ -0,0 +1,70 @@\n" +
          Array.from({ length: 70 }, (_, index) => `+line ${index + 1}\n`).join(
            "",
          ),
      },
    ],
  };
  const { user } = renderReview({ plan });
  await user.click(screen.getByRole("button", { name: /^Modify file/ }));
  expect(screen.queryByText("+line 70")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Show more" }));
  expect(screen.getByText("+line 70")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Show less" }));
  expect(screen.queryByText("+line 70")).toBeNull();
});

test.each([
  { blocking: true, diagnostics: [] },
  {
    blocking: false,
    diagnostics: [
      {
        code: "CONFIG_INVALID",
        severity: "error",
        message: "Invalid configuration",
      },
    ],
  },
] satisfies Array<Pick<ChangePlan, "blocking" | "diagnostics">>)(
  "disables Apply and explains why for blocked plans (%o)",
  async (override) => {
    const { user, onApplied } = renderReview({
      plan: { ...fixtures.changePlan, ...override },
    });
    const apply = screen.getByRole<HTMLButtonElement>("button", {
      name: "Apply",
    });
    expect(apply.disabled).toBe(true);
    expect(screen.getByText(/This plan cannot be applied/)).toBeTruthy();
    await user.click(apply);
    expect(onApplied).not.toHaveBeenCalled();
    for (const diagnostic of override.diagnostics) {
      expect(screen.getByText(diagnostic.message)).toBeTruthy();
    }
  },
);

test("applies through the API and leaves the backup toast available when the caller unmounts the dialog", async () => {
  const user = userEvent.setup();
  const onApplied = vi.fn<ChangeReviewProps["onApplied"]>();
  const expectedId = `mock_backup_${fixtures.changePlan.id}`;

  render(
    <QueryClientProvider client={queryClient}>
      <Caller initiallyOpen onApplied={onApplied} onCancel={vi.fn()} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Apply" }));
  const link = await screen.findByRole("link", {
    name: `View backup ${expectedId}`,
  });
  expect(link.getAttribute("href")).toBe(`/changes?backup=${expectedId}`);
  expect(onApplied).toHaveBeenCalledExactlyOnceWith({
    planId: fixtures.changePlan.id,
    backupId: expectedId,
    appliedAt: expect.any(String),
    changed: fixtures.changePlan.changes.map(({ path }) => path),
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe(
      "Changes applied. A backup was created.",
    ),
  );
  await user.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("status")).toBeNull();
});

test.each([
  [
    409,
    "PLAN_STALE",
    "Your configuration changed since this plan was prepared",
  ],
  [410, "PLAN_EXPIRED", "This change plan has expired"],
])(
  "shows recovery after HTTP %s (%s) and requires a new plan",
  async (status, code, message) => {
    const onRecalculate = vi.fn();
    const calls = vi.fn();
    server.use(
      http.post(apiRoutes.applyPlan.path, () => {
        calls();
        return HttpResponse.json(
          { error: { code, message: "Mock failure" } },
          { status },
        );
      }),
    );
    const { user, onApplied } = renderReview({ onRecalculate });
    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect((await screen.findByRole("alert")).textContent).toContain(message);
    const apply = screen.getByRole<HTMLButtonElement>("button", {
      name: "Apply",
    });
    expect(apply.disabled).toBe(true);
    await user.click(apply);
    expect(calls).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Recalculate" }));
    expect(onRecalculate).toHaveBeenCalledTimes(1);
    expect(onApplied).not.toHaveBeenCalled();
  },
);

test("traps focus, reaches Apply by Tab and restores focus on Escape", async () => {
  const user = userEvent.setup();
  const onCancel = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <Caller onApplied={vi.fn()} onCancel={onCancel} />
    </QueryClientProvider>,
  );

  const opener = screen.getByRole("button", { name: "Open review" });
  await user.click(opener);
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Review changes" }),
  );

  const files = screen.getAllByRole("button", {
    name: /^(Modify file|Create symbolic link)/,
  });
  for (const file of files) {
    await user.tab();
    expect(document.activeElement).toBe(file);
  }
  await user.tab();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Cancel" }),
  );
  await user.tab();
  const apply = screen.getByRole("button", { name: "Apply" });
  expect(document.activeElement).toBe(apply);
  await user.tab();
  expect(document.activeElement).toBe(files[0]);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(apply);

  await user.keyboard("{Escape}");
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(opener));
});

test("has no axe violations with an expanded diff", async () => {
  const { user } = renderReview();
  await user.click(screen.getAllByRole("button", { name: /^Modify file/ })[0]);
  const results = await axe.run(screen.getByRole("dialog"), {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations).toEqual([]);
});
