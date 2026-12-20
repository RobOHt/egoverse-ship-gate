import { expect, type Page, test } from "@playwright/test";

function attachErrorWatchers(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`);
  });

  return {
    assertClean() {
      expect(consoleErrors, `console errors:\n${consoleErrors.join("\n")}`).toEqual([]);
      expect(pageErrors, `page errors:\n${pageErrors.join("\n")}`).toEqual([]);
      expect(badResponses, `HTTP >=400 responses:\n${badResponses.join("\n")}`).toEqual([]);
    },
  };
}

async function assertAllImagesLoaded(page: Page) {
  const images = page.locator("img");
  const count = await images.count();
  for (let i = 0; i < count; i++) {
    const img = images.nth(i);
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(
        async () =>
          img.evaluate((el) => {
            const node = el as HTMLImageElement;
            return node.complete && node.naturalWidth > 0;
          }),
        { timeout: 10_000, message: `image #${i} failed to load` },
      )
      .toBe(true);
  }
}

test.describe("EgoVerse Ship Gate routes and integrity", () => {
  const routes: { hash: string; heading: RegExp; expectImages?: boolean }[] = [
    { hash: "#/", heading: /EgoVerse Ship Gate/i },
    { hash: "#/checks", heading: /^Checks$/i },
    { hash: "#/checks/hand_out_of_view", heading: /Hand outside the camera image/i },
    { hash: "#/checks/slam_jump", heading: /SLAM jump confirmed in the camera frame/i },
    { hash: "#/episodes", heading: /^Episodes$/i },
    { hash: "#/episodes/692ee089952b26f4cc71a4c4", heading: /692ee089952b26f4cc71a4c4/i, expectImages: true },
    { hash: "#/audit?check=slam_jump", heading: /Audit workspace/i, expectImages: true },
    { hash: "#/benchmark", heading: /Planted-defect benchmark/i },
    { hash: "#/hours", heading: /Recorded hours funnel/i },
    { hash: "#/spec", heading: /Ship spec and sensitivity/i },
    { hash: "#/method", heading: /^Method$/i },
    { hash: "#/unknown-route-check", heading: /Page not found/i },
  ];

  for (const r of routes) {
    test(`renders ${r.hash} cleanly with zero errors or broken images`, async ({ page }) => {
      const watch = attachErrorWatchers(page);
      await page.goto(`./${r.hash}`, { waitUntil: "networkidle" });
      await expect(page.locator("[data-page-title]")).toHaveText(r.heading);
      if (r.expectImages) {
        expect(await page.locator("img").count()).toBeGreaterThan(0);
      }
      await assertAllImagesLoaded(page);
      watch.assertClean();
    });
  }
});

test.describe("Interactive flows", () => {
  test("chart and table toggle switches cleanly", async ({ page }) => {
    const watch = attachErrorWatchers(page);
    await page.goto("./#/", { waitUntil: "networkidle" });
    const toggle = page.locator("button.chart__toggle").first();
    await expect(toggle).toHaveText("Show table");
    await toggle.click();
    await expect(toggle).toHaveText("Show chart");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await toggle.click();
    await expect(toggle).toHaveText("Show table");
    watch.assertClean();
  });

  test("episode filters update URL and table rows", async ({ page }) => {
    const watch = attachErrorWatchers(page);
    await page.goto("./#/episodes", { waitUntil: "networkidle" });
    await expect(page.locator("[data-page-title]")).toHaveText("Episodes");

    await page.selectOption("#ep-gen", "mono");
    await expect(page).toHaveURL(/gen=mono/);

    await page.fill("#ep-search", "6a180e9a890cb02a3e1a6db6");
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator("tbody tr").first()).toContainText("6a180e9a890cb02a3e1a6db6");

    await page.getByRole("button", { name: "Reset filters" }).click();
    await expect(page.locator("tbody tr").first()).toBeVisible();
    watch.assertClean();
  });

  test("audit blinded toggle, live relabeling, precision update, and reload persistence", async ({ page }) => {
    const watch = attachErrorWatchers(page);
    await page.goto("./#/audit?check=slam_jump", { waitUntil: "networkidle" });
    await expect(page.locator("[data-page-title]")).toHaveText("Audit workspace");

    // Start clean if prior run left anything
    await page.evaluate(() => window.localStorage.removeItem("shipgate.audit.v1"));
    await page.reload({ waitUntil: "networkidle" });

    // Unblinded shows badges and model labels
    await expect(page.getByTestId("item-kind-badge").first()).toBeVisible();
    await expect(page.getByTestId("model-labels").first()).toBeVisible();

    // Blinded toggle hides status badges and model labels
    await page.getByTestId("blinded-toggle").check();
    await expect(page.getByTestId("item-kind-badge")).toHaveCount(0);
    await expect(page.getByTestId("model-labels")).toHaveCount(0);
    await page.getByTestId("blinded-toggle").uncheck();
    await expect(page.getByTestId("item-kind-badge").first()).toBeVisible();

    // Label the flagged slam_jump item and check live visitor precision updates
    const flaggedCard = page.locator(".audit-card", { has: page.locator('[data-testid="item-kind-badge"]', { hasText: "Flagged" }) }).first();
    await expect(flaggedCard).toBeVisible();
    const firstOption = flaggedCard.locator(".audit-options button").first();
    const chosenText = (await firstOption.textContent())?.trim() ?? "";
    await firstOption.click();
    await expect(firstOption).toHaveAttribute("aria-pressed", "true");

    const precisionCell = page.locator('[data-visitor-precision="slam_jump"]');
    await expect(precisionCell).not.toContainText("Not labelled");
    await expect(precisionCell).toContainText("of 1");

    // Reload and verify persistence in localStorage
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator('[data-visitor-precision="slam_jump"]')).toContainText("of 1");
    const reloadedCard = page.locator(".audit-card", { has: page.locator('[data-testid="item-kind-badge"]', { hasText: "Flagged" }) }).first();
    await expect(reloadedCard.locator(".audit-options button", { hasText: chosenText }).first()).toHaveAttribute("aria-pressed", "true");

    // Clear labels resets back to unlabelled
    await page.getByRole("button", { name: "Clear labels" }).click();
    await expect(page.locator('[data-visitor-precision="slam_jump"]')).toContainText("Not labelled");

    watch.assertClean();
  });

  test("spec sensitivity slider updates live decision", async ({ page }) => {
    const watch = attachErrorWatchers(page);
    await page.goto("./#/spec", { waitUntil: "networkidle" });
    await expect(page.locator("[data-page-title]")).toHaveText("Ship spec and sensitivity");

    const verdict = page.getByTestId("spec-live-decision");
    await expect(verdict).toContainText(/No ship/i);

    // Move hypothetical flagged slider down to 0 so the batch clears the 5% spec
    const flaggedSlider = page.locator("#spec-flagged");
    await flaggedSlider.fill("0");
    await expect(verdict).toContainText(/^Ship$/i);

    // Reset restores the published No ship decision
    await page.getByRole("button", { name: "Reset to published spec" }).click();
    await expect(verdict).toContainText(/No ship/i);

    watch.assertClean();
  });
});
