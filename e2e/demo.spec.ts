import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** Requests the demo must never make: app APIs and the Convex backend. */
function watchBackendTraffic(page: Page): string[] {
  const hits: string[] = [];
  const isBackend = (url: string) =>
    url.includes("/api/") || url.includes("convex") || /:(3210|3211)\b/.test(url);
  page.on("request", (request) => {
    if (isBackend(request.url())) hits.push(request.url());
  });
  page.on("websocket", (socket) => {
    if (isBackend(socket.url())) hits.push(socket.url());
  });
  return hits;
}

test("landing page opens the demo in a new tab", async ({ page, context }) => {
  await page.goto("/");
  const [demoTab] = await Promise.all([
    context.waitForEvent("page"),
    page.getByTestId("try-demo").click(),
  ]);
  await expect(demoTab).toHaveURL(/\/demo$/);
  await expect(demoTab.getByTestId("demo-banner")).toBeVisible();
});

test("the demo runs every role without touching the backend or the session", async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: "sannidhi_session", value: "real-session-token", url: "http://localhost:3000" },
  ]);
  const hits = watchBackendTraffic(page);

  await page.goto("/demo");
  await page.getByTestId("demo-role-student").click();

  // New phone: step-up, then a matching face clears it.
  await page.getByTestId("demo-scenario-new_phone").check();
  await page.getByTestId("demo-scan").click();
  await expect(page.getByTestId("demo-stepup")).toBeVisible();
  await page.getByTestId("demo-face-match").click();
  await expect(page.getByTestId("outcome-verdict")).toHaveText(/accept/i);

  // A forwarded screenshot is rejected as a replay.
  await page.getByTestId("demo-rewind").click();
  await page.getByTestId("demo-scenario-replayed").check();
  await page.getByTestId("demo-scan").click();
  await expect(page.getByTestId("checkin-outcome")).toContainText(/already used/i);

  // Faculty: simulate the class, then close it.
  await page.getByRole("link", { name: "Faculty", exact: true }).first().click();
  await expect(page).toHaveURL(/\/demo\/faculty$/);
  await expect(page.getByTestId("demo-qr")).toBeVisible();
  await page.getByTestId("demo-simulate").click();
  await expect(page.getByTestId("demo-board-row-st-kabir")).toContainText(/verified/i);
  await page.getByTestId("demo-manual-st-aarav").click();
  await page.getByTestId("demo-manual-reason").fill("Seen in the front row, phone flat");
  await page.getByTestId("demo-manual-submit").click();
  await expect(page.getByTestId("demo-board-row-st-aarav")).toContainText(/verified/i);
  await page.getByTestId("demo-close-session").click();
  await expect(page.getByTestId("demo-start-CS301")).toBeVisible();

  // Admin: clear one flagged attempt.
  await page.getByRole("link", { name: "Admin", exact: true }).first().click();
  await expect(page).toHaveURL(/\/demo\/admin$/);
  const reviews = page.getByTestId("demo-review-list").locator("> li");
  await expect(reviews.first()).toBeVisible();
  const before = await reviews.count();
  expect(before).toBeGreaterThan(0);
  await reviews.first().getByTestId("demo-review-present").click();
  await expect(reviews).toHaveCount(before - 1);

  // Auditor: the chain verifies, then an edited event breaks it.
  await page.getByRole("link", { name: "Auditor", exact: true }).first().click();
  await expect(page).toHaveURL(/\/demo\/audit$/);
  await expect(async () => {
    await page.getByTestId("demo-verify").click();
    await expect(page.getByTestId("demo-verdict")).toContainText("Chain intact", {
      timeout: 1_000,
    });
  }).toPass();
  await page.getByTestId("demo-tamper").click();
  await page.getByTestId("demo-verify").click();
  await expect(page.getByTestId("demo-verdict")).toContainText("Chain broken");

  expect(hits).toEqual([]);
  const session = (await context.cookies()).find((cookie) => cookie.name === "sannidhi_session");
  expect(session?.value).toBe("real-session-token");
});

test("a reviewed check-in shows the admin's verdict to the student", async ({ page }) => {
  await page.goto("/demo/student");
  await page.getByTestId("demo-scenario-revoked_phone").check();
  await page.getByTestId("demo-scan").click();
  await expect(page.getByTestId("checkin-outcome")).toBeVisible();
  await expect(page.getByTestId("demo-reviewed")).toHaveCount(0);

  // The live attempt is the newest item in the inbox.
  await page.getByRole("link", { name: "Admin", exact: true }).first().click();
  await expect(page).toHaveURL(/\/demo\/admin$/);
  const mine = page
    .getByTestId("demo-review-list")
    .locator("> li")
    .filter({ hasText: "Aarav Patel" })
    .first();
  await mine.getByTestId("demo-review-present").click();

  await page.getByRole("link", { name: "Student", exact: true }).first().click();
  await expect(page).toHaveURL(/\/demo\/student$/);
  await expect(page.getByTestId("demo-reviewed")).toContainText("marked present");
  // The original decision stays visible as evidence.
  await expect(page.getByTestId("checkin-outcome")).toBeVisible();
});

const DEMO_PATHS = ["/demo", "/demo/student", "/demo/faculty", "/demo/admin", "/demo/audit"];

async function expectNoSeriousAxeViolations(page: Page, path: string): Promise<void> {
  // The ledger seals in the background; scan once the page has settled.
  if (path === "/demo/audit") await expect(page.getByTestId("demo-tamper")).toBeEnabled();
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === "critical" || violation.impact === "serious",
  );
  const summary = serious.map((violation) => `${violation.id}(${violation.impact})`).join(", ");
  expect(serious, `${path} axe violations: ${summary}`).toEqual([]);
}

test("demo screens pass an axe serious/critical scan", async ({ page }) => {
  for (const path of DEMO_PATHS) {
    await page.goto(path);
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await expectNoSeriousAxeViolations(page, path);
  }
});

test.describe("at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("demo screens fit the screen and pass axe", async ({ page }) => {
    for (const path of DEMO_PATHS) {
      await page.goto(path);
      await expect(page.getByTestId("demo-banner")).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(0);
      await expectNoSeriousAxeViolations(page, path);
    }
  });

  test("the menu switches roles", async ({ page }) => {
    await page.goto("/demo/student");
    await page.getByRole("button", { name: "Open navigation menu" }).click();
    await page.getByRole("link", { name: "Faculty", exact: true }).click();
    await expect(page).toHaveURL(/\/demo\/faculty$/);
    await expect(page.getByTestId("demo-qr")).toBeVisible();
  });
});
