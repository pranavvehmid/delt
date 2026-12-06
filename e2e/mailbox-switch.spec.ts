import { expect, test } from "@playwright/test";
import { FILES, PNG, smallInbox } from "./mock";

test("two tabs keep mail, search, attachments and pending changes in their own mailbox", async ({ context, page }) => {
  const campusEmail = "test.student2026@vitstudent.ac.in";
  const clubEmail = "club@community.example";
  await context.addInitScript(({ clubEmail }) => {
    localStorage.setItem("delt-welcomed", "1");
    localStorage.setItem("delt-app-build", "1");
    localStorage.setItem("delt-inbox:" + clubEmail, JSON.stringify({
      v: 1, at: Date.now(), due: [], mails: [{ id: "cat1", subject: "Stale cached preview", priority: "later" }],
    }));
    sessionStorage.setItem("delt-query:test-club", "Club");
    sessionStorage.setItem("delt-query:test-campus", "");
  }, { clubEmail });

  const subjects = { "test-campus": "Campus notice", "test-club": "Club notice" };
  const calls: { route: string; box: string; method: string }[] = [];
  let settlePatch!: () => void;
  const pendingPatch = new Promise<void>((resolve) => { settlePatch = resolve; });
  await context.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (path === "/api/app-version") return route.fulfill({ json: { build: 1 } });
    const box = url.searchParams.get("mailbox") as keyof typeof subjects;
    calls.push({ route: path, box, method: req.method() });
    if (!(box in subjects)) return route.fulfill({ status: 403, json: { error: "Mailbox unavailable" } });
    const subject = subjects[box];
    if (path.includes("/attachments/")) return route.fulfill({ contentType: "image/png", body: Buffer.from(PNG, "base64") });
    if (path === "/api/emails/cat1") return route.fulfill({
      json: { id: "cat1", subject, from: "Sender", html: '<p>Body</p><img src="cid:poster@vit">', attachments: FILES },
    });
    if (path === "/api/emails" && req.method() === "PATCH") {
      await pendingPatch;
      return route.fulfill({ json: { ok: true } }).catch(() => {});
    }
    if (path === "/api/emails") {
      const row = { ...smallInbox()[0], starred: box === "test-club", user_email: box === "test-club" ? clubEmail : campusEmail, subject };
      return route.fulfill({ json: { emails: url.searchParams.has("due") || (url.searchParams.has("focus") && !row.starred) ? [] : [row], aiConsent: false, more: false } });
    }
    return route.fulfill({ json: {} });
  });

  const other = await context.newPage();
  await Promise.all([page.goto("/e2e?pilot=1"), other.goto("/e2e?pilot=1&mailbox=test-club")]);
  await expect(page.getByRole("button", { name: /Campus notice/ }).first()).toBeVisible();
  await expect(other.getByRole("button", { name: /Club notice/ }).first()).toBeVisible();
  await expect(other.getByText("Stale cached preview")).toHaveCount(0);
  await expect(other.getByText("Campus notice")).toHaveCount(0);

  await other.getByRole("button", { name: "Starred", exact: true }).click();
  await expect(other.getByRole("button", { name: "Star email" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Star email" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Starred", exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: /Campus notice/ }).first().click();
  await expect.poll(() => calls.some((call) => call.box === "test-campus" && call.method === "PATCH")).toBe(true);
  await expect.poll(() => calls.some((call) => call.box === "test-campus" && call.route.includes("/attachments/0.1"))).toBe(true);
  await expect(other.getByRole("button", { name: /Club notice/ }).first()).toBeVisible();

  const close = page.getByRole("button", { name: "Back to list" });
  await close.click();
  await page.getByRole("button", { name: "Account", exact: true }).click();
  const menu = page.getByRole("group", { name: "Switch mailbox" });
  await expect(menu.getByRole("link", { name: campusEmail })).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: test.info().outputPath("mailbox-menu.png") });
  await menu.getByRole("link", { name: clubEmail }).click();
  await expect(page.getByRole("button", { name: /Club notice/ }).first()).toBeVisible();
  settlePatch();
  await expect(page.getByText("Campus notice")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(other.getByText("Campus notice")).toHaveCount(0);
  expect(calls.filter((call) => call.method === "PATCH").map((call) => call.box)).toEqual(["test-campus"]);
  expect(calls.some((call) => call.box === "test-club" && call.route === "/api/emails")).toBe(true);

  await page.getByRole("button", { name: /Club notice/ }).first().click();
  await expect(page.getByRole("dialog", { name: "Club notice" })).toBeVisible();
  await page.route("**/api/**", (route) => route.fulfill({ status: 403, json: { error: "Mailbox unavailable" } }));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("alert").filter({ hasText: "This mailbox is unavailable." })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Club notice" })).toHaveCount(0);
  await expect(page.getByText("Club notice")).toHaveCount(0);
  await expect(other.getByRole("button", { name: /Club notice/ }).first()).toBeVisible();
});
