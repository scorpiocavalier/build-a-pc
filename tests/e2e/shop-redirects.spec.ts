import { expect, test } from "@playwright/test";

// The parts shop (/shop and /c/<category>) was removed (#34), and /prebuilt
// became Custom PCs at /custom (#40). Old links and search results land on
// the Custom PCs in the same language.

const PREFIXED = [
  ["/en/prebuilt", "/en/custom"],
  ["/fr/prebuilt", "/fr/custom"],
  ["/en/shop", "/en/custom"],
  ["/fr/shop", "/fr/custom"],
  ["/en/c/cpu", "/en/custom"],
  ["/fr/c/gpu", "/fr/custom"],
  ["/en/c/not-a-category", "/en/custom"],
];

for (const [from, to] of PREFIXED) {
  test(`${from} redirects permanently to ${to}`, async ({ request }) => {
    const response = await request.get(from, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers().location).toBe(to);
  });
}

test("unprefixed prebuilt, shop and category links redirect permanently to /custom", async ({
  request,
}) => {
  for (const from of ["/prebuilt", "/shop", "/c/memory"]) {
    const response = await request.get(from, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    expect(response.headers().location).toBe("/custom");
  }
});

test("old shop and prebuilt links open the Custom PCs page in English", async ({ page }) => {
  for (const from of ["/prebuilt", "/en/prebuilt", "/shop", "/c/cpu", "/en/c/gpu?socket=AM5"]) {
    await page.goto(from);
    await expect(page).toHaveURL(/\/en\/custom(\?.*)?$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Custom PCs");
    await expect(page.locator("html")).toHaveAttribute("lang", "en-CA");
  }
});

test("old shop and prebuilt links open the Custom PCs page in French", async ({ browser }) => {
  const context = await browser.newContext({ locale: "fr-CA" });
  const page = await context.newPage();
  for (const from of ["/prebuilt", "/fr/prebuilt", "/shop", "/c/gpu", "/fr/shop", "/fr/c/cpu"]) {
    await page.goto(from);
    await expect(page).toHaveURL(/\/fr\/custom$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("PC personnalisés");
    await expect(page.locator("html")).toHaveAttribute("lang", "fr-CA");
  }
  await context.close();
});
