import { randomUUID } from "node:crypto";
import { readFile, readlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  expect,
  skillMarkdown,
  skillName,
  skillReference,
  test,
} from "./fixtures.js";

const reviewDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Review changes" });
const backupLink = (page: Page) =>
  page.getByRole("link", { name: /^View backup / });

async function applyReview(review: Locator) {
  await review.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(review).toBeHidden();
}

function skillToggle(page: Page, name: string, harness: string) {
  return page.getByRole("switch", { name: `Enable ${name} in ${harness}` });
}

async function reviewInstall(page: Page, repo: string) {
  await page.goto("/skills/install");
  await page.getByRole("tab", { name: "Local folder" }).click();
  await page.getByLabel("Folder path").fill(repo);
  await page.getByRole("button", { name: "Inspect source" }).click();
  await page.getByRole("checkbox", { name: skillName, exact: true }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page
    .getByRole("checkbox", { name: "Claude Code", exact: true })
    .check();
  await page.getByRole("checkbox", { name: "Codex", exact: true }).check();
  await page.getByRole("button", { name: "Review changes" }).click();
  const review = reviewDialog(page);
  await expect(review).toBeVisible();
  return review;
}

test("H1 shows harness cards with skill and MCP counters", async ({ page }) => {
  await page.goto("/");

  for (const harness of ["Claude Code", "Codex"]) {
    const card = page.getByRole("region", { name: harness, exact: true });
    await expect(card.getByText("Detected", { exact: true })).toBeVisible();
    for (const [label, count] of [
      ["Enabled skills", 2],
      ["Disabled skills", 0],
      ["MCP servers", 2],
    ] as const) {
      await expect(
        card.locator("dt", { hasText: label }).locator("+ dd"),
      ).toHaveText(String(count));
    }
  }
});

test("H2 installs a skill from a local Git repository into both harnesses", async ({
  home,
  page,
  skillRepo,
}) => {
  const review = await reviewInstall(page, skillRepo);
  const store = join(home, ".agent-hub", "skills", skillName);
  const links = [
    join(home, ".claude", "skills", skillName),
    join(home, ".agents", "skills", skillName),
  ];
  for (const link of links) {
    const change = review.getByRole("button", {
      name: `Create symbolic link ${link}`,
    });
    await change.click();
    const row = change.locator("..");
    await expect(row.getByText(store, { exact: true })).toBeVisible();
    await expect(readlink(link)).rejects.toMatchObject({ code: "ENOENT" });
  }
  await expect(readFile(join(store, "SKILL.md"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  await applyReview(review);
  await expect(
    page.getByRole("heading", { name: "Skills installed" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "View backups" })).toBeVisible();

  expect(await readFile(join(store, "SKILL.md"), "utf8")).toBe(skillMarkdown);
  expect(await readFile(join(store, "references", "checks.md"), "utf8")).toBe(
    skillReference,
  );
  for (const link of links) {
    expect(resolve(dirname(link), await readlink(link))).toBe(store);
    expect(await readFile(join(link, "SKILL.md"), "utf8")).toBe(skillMarkdown);
  }

  await page.getByRole("link", { name: "View skills catalog" }).click();
  await expect(skillToggle(page, skillName, "Claude Code")).toBeChecked();
  await expect(skillToggle(page, skillName, "Codex")).toBeChecked();
});

test("H3 disables the installed skill only in Codex and preserves its TOML", async ({
  home,
  page,
  skillRepo,
}) => {
  await applyReview(await reviewInstall(page, skillRepo));
  await page.getByRole("link", { name: "View skills catalog" }).click();

  const config = join(home, ".codex", "config.toml");
  const before = await readFile(config, "utf8");
  const codex = skillToggle(page, skillName, "Codex");
  await expect(codex).toBeChecked();
  await codex.click();

  const review = reviewDialog(page);
  await review.getByRole("button", { name: `Modify file ${config}` }).click();
  await expect(
    review.getByText("+[[skills.config]]", { exact: true }),
  ).toBeVisible();
  expect(await readFile(config, "utf8")).toBe(before);
  await applyReview(review);
  await expect(codex).not.toBeChecked();
  await expect(skillToggle(page, skillName, "Claude Code")).toBeChecked();

  const skillPath = join(home, ".agents", "skills", skillName, "SKILL.md");
  const appendedRule = `[[skills.config]]\npath = ${JSON.stringify(skillPath)}\nenabled = false\n`;
  expect(await readFile(config, "utf8")).toBe(before + appendedRule);

  await codex.click();
  await applyReview(review);
  await expect(codex).toBeChecked();
  expect(await readFile(config, "utf8")).toBe(before);
});

// #108 tracks the literal that remains in the form's HTML during review.
test("H4 masks a literal MCP secret in the DOM and writes it to both configs", async ({
  home,
  page,
}) => {
  const name = "e2e-tools";
  const secret = `e2e-fake-${randomUUID()}`;
  const claudeConfig = join(home, ".claude.json");
  const codexConfig = join(home, ".codex", "config.toml");
  await page.goto("/mcp/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Command", { exact: true }).fill("node");
  await page.getByRole("button", { name: "Add variable" }).click();
  await page.getByLabel("Variable name").fill("E2E_API_KEY");
  await expect(page.getByLabel("Value source")).toHaveValue("env");
  await page.getByLabel("Value source").selectOption("literal");
  const field = page.getByLabel("Value", { exact: true });
  await expect(field).toHaveAttribute("type", "password");
  await field.fill(secret);
  await page
    .getByRole("checkbox", { name: "Claude Code", exact: true })
    .check();
  await page.getByRole("checkbox", { name: "Codex", exact: true }).check();
  await page.getByRole("button", { name: "Review changes" }).click();

  const review = reviewDialog(page);
  await expect(review).toBeVisible();
  for (const fileLabel of [
    `Modify file ${claudeConfig}`,
    `Modify file ${codexConfig}`,
    `Create file ${join(home, ".agent-hub", "registry.json")}`,
  ]) {
    const change = review.getByRole("button", { name: fileLabel, exact: true });
    await change.click();
    const row = change.locator("..");
    const showMore = row.getByRole("button", {
      name: "Show more",
      exact: true,
    });
    if (await showMore.isVisible()) await showMore.click();
    await expect(row.getByText(/E2E_API_KEY.*••••/)).toBeVisible();
  }
  // The masked input the user is typing into keeps the value in its `value`
  // attribute (React syncs it for controlled inputs); hardening tracked in #108.
  // Everything else in the DOM must be free of the literal.
  expect(
    await page.evaluate((literal) => {
      const clone = document.documentElement.cloneNode(true) as HTMLElement;
      for (const input of clone.querySelectorAll('input[type="password"]')) {
        input.removeAttribute("value");
      }
      return clone.outerHTML.includes(literal);
    }, secret),
    "Literal secret in the DOM before apply (outside the masked input)",
  ).toBe(false);
  await applyReview(review);
  await expect(page.getByRole("link", { name: `Edit ${name}` })).toBeVisible();
  expect(
    (await page.content()).includes(secret),
    "Literal secret in the DOM after apply",
  ).toBe(false);

  const claude = JSON.parse(await readFile(claudeConfig, "utf8"));
  expect(
    claude.mcpServers[name].env.E2E_API_KEY === secret,
    "Claude Code saved the literal",
  ).toBe(true);
  const codex = await readFile(codexConfig, "utf8");
  expect(
    codex.includes(`[mcp_servers.${name}.env]\nE2E_API_KEY = "${secret}"`),
    "Codex saved the literal",
  ).toBe(true);
});

// #39 adds the backup list, detail, and Restore action.
test.fixme("H5 restores the previous Codex TOML from Changes & backups", async ({
  home,
  page,
}) => {
  const config = join(home, ".codex", "config.toml");
  const original = await readFile(config, "utf8");
  await page.goto("/skills");
  const codex = skillToggle(page, "code-review", "Codex");
  await expect(codex).toBeChecked();
  await codex.click();
  await applyReview(reviewDialog(page));
  await expect(codex).not.toBeChecked();
  const changed = await readFile(config, "utf8");
  expect(changed).not.toBe(original);

  await backupLink(page).click();
  await expect(page).toHaveURL(/\/changes\?backup=/);
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  const review = reviewDialog(page);
  await expect(
    review.getByRole("button", { name: `Modify file ${config}` }),
  ).toBeVisible();
  expect(await readFile(config, "utf8")).toBe(changed);
  await applyReview(review);
  expect(await readFile(config, "utf8")).toBe(original);
});
