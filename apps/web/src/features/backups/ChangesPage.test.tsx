// @vitest-environment jsdom

import { apiRoutes, type BackupSummary, fixtures } from "@agent-hub/contracts";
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
import { createHandlers } from "../../mocks/handlers.js";
import { server } from "../../mocks/server.js";
import ChangesPage from "./ChangesPage.js";
import {
  formatAbsoluteDate,
  formatRelativeDate,
  sortBackupsNewestFirst,
} from "./format.js";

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
  vi.restoreAllMocks();
  cleanup();
  queryClient.clear();
});

afterAll(() => {
  server.close();
  tokenMeta.remove();
});

function renderChangesPage(initialEntry = "/changes") {
  const user = userEvent.setup();
  const result = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <main>
          <ChangesPage />
        </main>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user, ...result };
}

test("renders fixture backups newest first with relative and absolute dates, reasons, and affected files", async () => {
  // Return fixtures in reverse order to verify chronological newest-first sorting
  const reversed: BackupSummary[] = [...fixtures.backups].reverse();
  server.use(
    http.get(apiRoutes.listBackups.path, () => HttpResponse.json(reversed)),
  );

  renderChangesPage();

  const list = await screen.findByRole("list", { name: "Backup history" });
  const items = within(list).getAllByRole("button");
  expect(items).toHaveLength(fixtures.backups.length);

  const [newest, older] = sortBackupsNewestFirst(fixtures.backups);

  // First item is newest
  expect(items[0].textContent).toContain(newest.reason);
  expect(items[0].textContent).toContain(formatRelativeDate(newest.createdAt));
  expect(items[0].textContent).toContain(formatAbsoluteDate(newest.createdAt));
  expect(items[0].textContent).toContain("3 files");
  for (const file of newest.files) {
    expect(items[0].textContent).toContain(file.path);
  }
  expect(items[0].getAttribute("aria-current")).toBe("true");
  expect(items[0].getAttribute("data-selected")).toBe("true");

  // Second item is older
  expect(items[1].textContent).toContain(older.reason);
  expect(items[1].textContent).toContain(formatRelativeDate(older.createdAt));
  expect(items[1].textContent).toContain(formatAbsoluteDate(older.createdAt));
  expect(items[1].textContent).toContain("3 files");
  for (const file of older.files) {
    expect(items[1].textContent).toContain(file.path);
  }

  // Detail panel shows the preselected newest backup by default
  const detailRegion = screen
    .getByRole("heading", { level: 2, name: "Backup details" })
    .closest("section");
  expect(detailRegion).not.toBeNull();
  if (detailRegion) {
    expect(within(detailRegion).getByText(newest.id)).toBeTruthy();
    expect(within(detailRegion).getByText(newest.reason)).toBeTruthy();
    expect(within(detailRegion).getAllByText("File")).toHaveLength(2);
    expect(within(detailRegion).getByText("Symbolic link")).toBeTruthy();
    expect(within(detailRegion).getAllByText("Saved snapshot")).toHaveLength(2);
    expect(within(detailRegion).getByText("Created by change")).toBeTruthy();
  }
});

test("honours ?backup=<id> by preselecting, scrolling to, and highlighting that backup", async () => {
  const scrollIntoView = vi.fn();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scrollIntoView,
  });

  const target = fixtures.backups[1];
  renderChangesPage(`/changes?backup=${encodeURIComponent(target.id)}`);

  const list = await screen.findByRole("list", { name: "Backup history" });
  const items = within(list).getAllByRole("button");

  expect(items[0].getAttribute("aria-current")).toBeNull();
  expect(items[1].getAttribute("aria-current")).toBe("true");
  expect(items[1].getAttribute("data-selected")).toBe("true");
  expect(items[1].getAttribute("data-highlighted")).toBe("true");

  await waitFor(() => {
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
  });

  const detailRegion = screen
    .getByRole("heading", { level: 2, name: "Backup details" })
    .closest("section");
  expect(detailRegion).not.toBeNull();
  if (detailRegion) {
    expect(within(detailRegion).getByText(target.id)).toBeTruthy();
    expect(within(detailRegion).getByText("Directory")).toBeTruthy();
    expect(
      within(detailRegion).getByText("/Users/demo/.agents/skills/api-docs"),
    ).toBeTruthy();
  }
});

test("shows a gentle dismissible notice for an unknown ?backup=<id> without crashing", async () => {
  const { user } = renderChangesPage("/changes?backup=missing_backup_999");

  const list = await screen.findByRole("list", { name: "Backup history" });
  expect(within(list).getAllByRole("button")).toHaveLength(
    fixtures.backups.length,
  );

  const notice = screen.getByRole("status");
  expect(notice.textContent).toContain("Backup not found");
  expect(notice.textContent).toContain("missing_backup_999");

  // Dismiss clears the notice
  await user.click(screen.getByRole("button", { name: "Dismiss notice" }));
  expect(screen.queryByText("Backup not found")).toBeNull();
});

test("restores a fixture backup through ChangeReview, shows the toast, and refreshes the list", async () => {
  const target = fixtures.backups[0];
  const { user } = renderChangesPage();

  await screen.findByRole("list", { name: "Backup history" });

  // Cancel closes the review dialog without applying
  await user.click(screen.getByRole("button", { name: "Restore" }));
  const cancelDialog = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  expect(
    within(cancelDialog).getByText(`backup.restore ${target.id}`),
  ).toBeTruthy();
  await user.click(
    within(cancelDialog).getByRole("button", { name: "Cancel" }),
  );
  expect(screen.queryByRole("dialog")).toBeNull();

  // Apply executes restore, displays toast, and refreshes backup list
  await user.click(screen.getByRole("button", { name: "Restore" }));
  const applyDialog = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  expect(
    within(applyDialog).getByText(`backup.restore ${target.id}`),
  ).toBeTruthy();
  await user.click(within(applyDialog).getByRole("button", { name: "Apply" }));

  // Toast appears with backup link
  const backupLink = await screen.findByRole("link", {
    name: /View backup mock_backup_/,
  });
  expect(backupLink.getAttribute("href")).toMatch(
    /^\/changes\?backup=mock_backup_/,
  );
  await waitFor(() => {
    expect(screen.getByRole("status").textContent).toBe(
      "Changes applied. A backup was created.",
    );
  });

  // Backup list refreshes with the newly created backup at the top
  await waitFor(() => {
    const list = screen.getByRole("list", { name: "Backup history" });
    const items = within(list).getAllByRole("button");
    expect(items).toHaveLength(fixtures.backups.length + 1);
    expect(items[0].textContent).toContain(`backup.restore ${target.id}`);
  });
});

test("handles restore plan errors and stale plan recalculation", async () => {
  const { user } = renderChangesPage();
  await screen.findByRole("list", { name: "Backup history" });

  // Plan-restore error displays dismissible alert
  server.use(
    http.post(
      apiRoutes.planBackupRestore.path,
      () =>
        HttpResponse.json(
          {
            error: { code: "INTERNAL", message: "Backup snapshot unreadable" },
          },
          { status: 500 },
        ),
      { once: true },
    ),
  );

  await user.click(screen.getByRole("button", { name: "Restore" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not prepare restore plan");
  expect(alert.textContent).toContain("Backup snapshot unreadable");

  await user.click(screen.getByRole("button", { name: "Dismiss error" }));
  expect(screen.queryByRole("alert")).toBeNull();

  // Stale plan triggers Recalculate and applies cleanly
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

  await user.click(screen.getByRole("button", { name: "Restore" }));
  const staleDialog = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  await user.click(within(staleDialog).getByRole("button", { name: "Apply" }));
  await user.click(
    await within(staleDialog).findByRole("button", { name: "Recalculate" }),
  );
  const recalculatedDialog = await screen.findByRole("dialog", {
    name: "Review changes",
  });
  await user.click(
    within(recalculatedDialog).getByRole("button", { name: "Apply" }),
  );

  await screen.findByRole("link", { name: /View backup mock_backup_/ });
});

test("supports keyboard navigation between backup entries", async () => {
  const { user } = renderChangesPage();
  const list = await screen.findByRole("list", { name: "Backup history" });
  const items = within(list).getAllByRole("button");

  items[0].focus();
  await user.keyboard("{ArrowDown}");
  expect(document.activeElement).toBe(items[1]);

  await user.keyboard("{Enter}");
  expect(items[1].getAttribute("aria-current")).toBe("true");
  expect(
    screen
      .getByRole("heading", { level: 2, name: "Backup details" })
      .closest("section")?.textContent,
  ).toContain(fixtures.backups[1].id);

  await user.keyboard("{ArrowUp}");
  expect(document.activeElement).toBe(items[0]);
});

test("renders loading and explanatory empty state when there are no backups", async () => {
  server.use(http.get(apiRoutes.listBackups.path, () => HttpResponse.json([])));

  renderChangesPage();

  // Loading indicator while request is in flight
  expect(screen.getByRole("status")).toBeTruthy();

  expect(
    await screen.findByRole("heading", { level: 2, name: "No backups yet" }),
  ).toBeTruthy();
  expect(
    screen.getByText(/created before every change is applied/i),
  ).toBeTruthy();
});

test("shows a gentle notice and empty state when ?backup=<id> is requested with no backups", async () => {
  server.use(http.get(apiRoutes.listBackups.path, () => HttpResponse.json([])));

  renderChangesPage("/changes?backup=unknown_empty_1");

  expect(
    await screen.findByRole("heading", { level: 2, name: "No backups yet" }),
  ).toBeTruthy();
  const notice = screen.getByRole("status");
  expect(notice.textContent).toContain("Backup not found");
  expect(notice.textContent).toContain("unknown_empty_1");
});

test("renders error state and recovers on retry", async () => {
  let failFirst = true;
  server.use(
    http.get(apiRoutes.listBackups.path, () => {
      if (failFirst) {
        failFirst = false;
        return HttpResponse.json(
          { error: { code: "INTERNAL", message: "Simulated backups error" } },
          { status: 500 },
        );
      }
      return HttpResponse.json(fixtures.backups);
    }),
  );

  const { user } = renderChangesPage();

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not load backups");
  expect(alert.textContent).toContain("Simulated backups error");

  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(
    await screen.findByRole("list", { name: "Backup history" }),
  ).toBeTruthy();
});

test("formats relative dates across units and falls back on invalid timestamps", () => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  expect(formatRelativeDate("2026-12-05T12:00:00Z", now)).toBe("now");
  expect(formatRelativeDate("2026-12-05T11:55:00Z", now)).toBe("5 minutes ago");
  expect(formatRelativeDate("2026-12-05T09:00:00Z", now)).toBe("3 hours ago");
  expect(formatRelativeDate("2026-12-04T12:00:00Z", now)).toBe("yesterday");
  expect(formatRelativeDate("2026-11-30T12:00:00Z", now)).toBe("5 days ago");
  expect(formatRelativeDate("2026-10-05T12:00:00Z", now)).toBe("2 months ago");
  expect(formatRelativeDate("2025-12-05T12:00:00Z", now)).toBe("last year");
  expect(formatRelativeDate("not-a-date", now)).toBe("not-a-date");
  expect(formatAbsoluteDate("not-a-date")).toBe("not-a-date");
});

test("has no axe violations in populated, unknown-backup, empty, and error states", async () => {
  // 1. Populated view
  const populated = renderChangesPage();
  await screen.findByRole("list", { name: "Backup history" });
  const populatedResults = await axe.run(populated.container, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(populatedResults.violations).toEqual([]);
  populated.unmount();
  queryClient.clear();

  // 2. Unknown ?backup=<id> notice
  const unknown = renderChangesPage("/changes?backup=unknown-id");
  await screen.findByRole("list", { name: "Backup history" });
  const unknownResults = await axe.run(unknown.container, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(unknownResults.violations).toEqual([]);
  unknown.unmount();
  queryClient.clear();

  // 3. Empty state
  server.use(http.get(apiRoutes.listBackups.path, () => HttpResponse.json([])));
  const empty = renderChangesPage();
  await screen.findByRole("heading", { level: 2, name: "No backups yet" });
  const emptyResults = await axe.run(empty.container, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(emptyResults.violations).toEqual([]);
  empty.unmount();
  queryClient.clear();

  // 4. Error state
  server.use(
    http.get(apiRoutes.listBackups.path, () =>
      HttpResponse.json(
        { error: { code: "INTERNAL", message: "Failure" } },
        { status: 500 },
      ),
    ),
  );
  const errored = renderChangesPage();
  await screen.findByRole("alert");
  const errorResults = await axe.run(errored.container, {
    rules: { "color-contrast": { enabled: false } },
  });
  expect(errorResults.violations).toEqual([]);
});
