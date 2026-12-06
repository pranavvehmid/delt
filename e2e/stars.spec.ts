// #242: mailbox-wide reference mail in the built inbox.
import { expect, test } from "@playwright/test";
import { bigInbox, mockApi, smallInbox } from "./mock";

const row = (id: string) => `li.row[data-mail="${id}"]`;

test("starring and unstarring from the inbox persist across reloads", async ({ page, isMobile }) => {
  await mockApi(page, smallInbox());
  await page.goto("/e2e");
  const star = page.locator(row("hack")).getByRole("button", { name: /^Star email/ });
  for (const state of ["true", "false"]) {
    const saved = page.waitForResponse((r) => r.url().endsWith("/api/emails") && r.request().method() === "PATCH" && r.ok());
    await expect(star).toBeVisible();
    const size = await star.boundingBox();
    expect(size?.height).toBeGreaterThanOrEqual(44);
    expect(size?.width).toBeGreaterThanOrEqual(44);
    if (isMobile) await star.tap();
    else { await star.focus(); await star.press("Space"); }
    await saved;
    if (!isMobile) await expect(star).toBeFocused();
    await expect(star).toHaveAttribute("aria-pressed", state);
    await expect(page).not.toHaveURL(/#\/mail\//);
    await expect(page.locator(row("hack"))).toHaveClass(/unread/);
    await page.reload();
    await expect(star).toHaveAttribute("aria-pressed", state);
  }
});

test("Starred includes older mail and updates when a row is unstarred", async ({ page }) => {
  const mails = bigInbox(250);
  mails.find((m) => m.id === "ancient")!.starred = true;
  const api = await mockApi(page, mails);
  await page.goto("/e2e");
  await expect(page.getByRole("region", { name: "Pinned" }).locator(row("ancient"))).toBeVisible();
  await page.getByRole("button", { name: "Starred", exact: true }).click();
  await expect(page.locator("li.row[data-mail]")).toHaveCount(1);
  await page.locator(row("ancient")).getByRole("button", { name: /^Star email/, pressed: true }).click();
  await expect(page.getByText("No starred mail", { exact: true })).toBeVisible();
  await expect.poll(() => api.patches).toContainEqual({ id: "ancient", starred: false });
});

test("three pins precede Needs you and dates without repeating a message", async ({ page }) => {
  const mails = smallInbox();
  for (const m of mails) m.starred = ["fee", "hack", "notice", "news"].includes(m.id);
  const api = await mockApi(page, mails);
  await page.goto("/e2e");
  const pins = page.getByRole("region", { name: "Pinned" });
  await expect(pins.locator("li")).toHaveCount(3);
  await expect(page.locator("main section.day").first()).toHaveAccessibleName("Pinned");
  await expect(page.getByRole("region", { name: "Needs you" }).locator(row("cat1"))).toBeVisible();
  await expect(page.locator("li.row[data-mail]")).toHaveCount(mails.length);
  await page.screenshot({ path: test.info().outputPath("inbox-pins.png") });
  await pins.locator(row("fee")).locator(".row-main").click();
  await expect(page.getByRole("dialog", { name: /Hostel fee/ })).toBeVisible();
  await expect.poll(() => api.patches).toContainEqual({ id: "fee", read: true });
  await page.getByRole("button", { name: "Back to list" }).click();
  await pins.locator(row("fee")).getByRole("button", { name: "Star email" }).click();
  await expect(pins.locator(row("news"))).toBeVisible();
  await expect(page.getByRole("region", { name: "Needs you" }).locator(row("fee"))).toBeVisible();
  await expect(page.locator(row("fee"))).toHaveCount(1);
});

test("Starred intersects search, unread and pile and restores the selected view", async ({ page }) => {
  const mails = bigInbox(250);
  mails.find((m) => m.id === "ancient")!.starred = true;
  await mockApi(page, mails);
  await page.goto("/e2e");
  const view = page.getByRole("button", { name: "Starred", exact: true });
  await view.click();
  await page.reload();
  await expect(view).toHaveAttribute("aria-pressed", "true");
  const box = page.getByRole("textbox", { name: "Search mail" });
  await box.fill("Scholarship");
  await expect(page.locator(row("ancient"))).toBeVisible();
  await box.fill("Notice");
  await expect(page.getByText(/Nothing matches.*Notice.*starred/)).toBeVisible();
  await box.fill("");
  await page.getByRole("checkbox", { name: /Unread only/ }).press("Space");
  await expect(page.getByText("No unread starred mail")).toBeVisible();
  await page.getByRole("button", { name: "Include read mail" }).click();
  await page.getByRole("button", { name: /^Urgent/ }).click();
  await expect(page.getByText("No starred mail", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show all piles" }).click();
  await expect(page.locator(row("ancient"))).toBeVisible();
});

test("a failed save keeps the star, and a failed Starred load can be retried", async ({ page }) => {
  const mails = smallInbox();
  mails[0].starred = true;
  await mockApi(page, mails);
  let failStars = true;
  await page.route("**/api/emails?focus=starred", (route) => failStars
    ? route.fulfill({ status: 503, json: {} })
    : route.fallback());
  await page.goto("/e2e");
  await expect(page.getByRole("button", { name: "Retry pins" })).toBeVisible();
  await page.getByRole("button", { name: "Starred", exact: true }).click();
  failStars = false;
  await page.getByRole("button", { name: "Try again" }).click();
  const star = page.locator(row("cat1")).getByRole("button", { name: "Star email" });
  await expect(star).toHaveAttribute("aria-pressed", "true");
  let failSave = true;
  await page.route("**/api/emails", (route) => {
    if (!failSave || route.request().method() !== "PATCH") return route.fallback();
    failSave = false;
    return route.fulfill({ status: 503, json: {} });
  });
  await star.click();
  await expect(page.getByText("Couldn't save that star. Try again.")).toBeVisible();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await star.click();
  await expect(page.getByText("No starred mail", { exact: true })).toBeVisible();
});

test("a late star list cannot undo a confirmed change", async ({ page }) => {
  const api = await mockApi(page, smallInbox());
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => { release = resolve; });
  let requested = false;
  await page.route("**/api/emails?focus=starred", async (route) => {
    requested = true;
    await delayed;
    await route.fulfill({ json: { emails: [] } }).catch(() => {});
  }, { times: 1 });
  await page.goto("/e2e");
  await expect.poll(() => requested).toBe(true);
  const star = page.locator(row("hack")).getByRole("button", { name: "Star email" });
  await star.click();
  await expect.poll(() => api.patches).toContainEqual({ id: "hack", starred: true });
  release();
  await expect(page.getByRole("region", { name: "Pinned" }).locator(row("hack"))).toHaveCount(1);
  await expect(star).toHaveAttribute("aria-pressed", "true");
});

test("a deleted pin leaves the list after a stale unstar", async ({ page }) => {
  const mails = smallInbox();
  mails[0].starred = true;
  const api = await mockApi(page, mails);
  await page.goto("/e2e");
  const pins = page.getByRole("region", { name: "Pinned" });
  await expect(pins.locator(row("cat1"))).toBeVisible();
  await page.route("**/api/emails", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    api.mails = api.mails.filter((m) => m.id !== "cat1");
    return route.fulfill({ status: 404, json: {} });
  });
  await pins.getByRole("button", { name: "Star email" }).click();
  await expect(page.getByText("That email is no longer available.")).toBeVisible();
  await expect(page.locator(row("cat1"))).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Needs you" }).locator(row("fee"))).toBeVisible();
});
