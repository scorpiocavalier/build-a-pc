import { randomUUID } from "node:crypto";

import type pg from "pg";

import { expect, test } from "./fixtures";
import {
  fillContactAndWindow,
  latestEmailTo,
  orderFor,
  stock,
  testSkuSuffix,
  uniqueEmail,
} from "./shop-helpers";

// Pre-built PCs (#40): assembled machines, one of each, at /in-stock; and
// Custom PCs (the presets customers change in the builder) at /custom.

// The parts of a compatible PC, copied from the seeded catalog so each test
// has its own stock to count.
const PARTS = {
  CPU: "CPU-AMD-9600X",
  MOTHERBOARD: "MB-MSI-B650M-A",
  MEMORY: "RAM-TF-D5-32-6000W",
  STORAGE: "SSD-WD-SN850X-1T",
  GPU: "GPU-MSI-5070-VENTUS",
  CASE: "CASE-TT-VIEW270-W",
  PSU: "PSU-CORS-RM850X",
  COOLER: "AIR-TR-PA120SE",
} as const;

type Part = { id: string; sku: string; priceCents: number };

async function copyPart(sql: pg.Client, sourceSku: string, onHand = 5): Promise<Part> {
  const id = randomUUID();
  const sku = `E2E-PB-${testSkuSuffix()}`;
  const { rows } = await sql.query<{ priceCents: number }>(
    `INSERT INTO "Product" (id, slug, sku, name, description, "brandId", "categoryId", specs, "priceCents", status, "updatedAt")
     SELECT $1, lower($2), $2, jsonb_build_object('en', 'Test part ' || $2, 'fr', 'Pièce test ' || $2),
            '{"en":"","fr":""}', "brandId", "categoryId", specs, "priceCents", 'ACTIVE', now()
     FROM "Product" WHERE sku = $3
     RETURNING "priceCents"`,
    [id, sku, sourceSku],
  );
  await sql.query(
    `INSERT INTO "Inventory" ("productId", "locationId", "onHand") SELECT $1, id, $2 FROM "Location" WHERE code = 'TOR'`,
    [id, onHand],
  );
  return { id, sku, priceCents: rows[0].priceCents };
}

async function copyParts(sql: pg.Client) {
  const entries = await Promise.all(
    Object.entries(PARTS).map(async ([slot, sku]) => [slot, await copyPart(sql, sku)] as const),
  );
  return Object.fromEntries(entries) as Record<keyof typeof PARTS, Part>;
}

// A draft pre-built PC made directly in the database.
async function draftPrebuilt(sql: pg.Client, title: string, parts: Record<string, Part>) {
  const id = randomUUID();
  await sql.query(
    `INSERT INTO "PrebuiltPc" (id, title, description, "updatedAt")
     VALUES ($1, $2, '{"en":"","fr":""}', now())`,
    [id, JSON.stringify({ en: title, fr: title })],
  );
  for (const [slot, part] of Object.entries(parts)) {
    await sql.query(
      `INSERT INTO "PrebuiltItem" ("prebuiltId", slot, "productId") VALUES ($1, $2::"BuildSlot", $3)`,
      [id, slot, part.id],
    );
  }
  return id;
}

async function prebuiltRow(sql: pg.Client, id: string) {
  const { rows } = await sql.query<{ status: string; orderId: string | null }>(
    `SELECT status::text, "orderId" FROM "PrebuiltPc" WHERE id = $1`,
    [id],
  );
  return rows[0];
}

const money = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-CA", { minimumFractionDigits: 2 })}`;

test("the header links to Pre-built PCs and Custom PCs, in English and French", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the header links are in the menu on phones");
  await page.goto("/en");
  const header = page.getByRole("banner");
  await header.getByRole("link", { name: "Pre-built PCs" }).click();
  await expect(page).toHaveURL(/\/en\/in-stock$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pre-built PCs");
  const nova = page.getByRole("link", { name: /Astral Nova/ });
  await expect(nova.getByText("Ready now")).toBeVisible();
  await expect(nova.getByText("Windows 11 Pro included")).toBeVisible();

  await header.getByRole("link", { name: "Custom PCs" }).click();
  await expect(page).toHaveURL(/\/en\/custom$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Custom PCs");
  await expect(page.getByRole("link", { name: /Astral Midnight/ })).toBeVisible();

  await page.goto("/fr");
  await page.getByRole("banner").getByRole("link", { name: "PC préassemblés" }).click();
  await expect(page).toHaveURL(/\/fr\/in-stock$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("PC préassemblés");
  await expect(page.getByText("Prêt maintenant").first()).toBeVisible();
  await expect(page.getByText("Windows 11 Pro inclus").first()).toBeVisible();

  await page.getByRole("banner").getByRole("link", { name: "PC personnalisés" }).click();
  await expect(page).toHaveURL(/\/fr\/custom$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("PC personnalisés");
});

test("a pre-built PC page shows its parts and price, in French too", async ({ page }) => {
  await page.goto("/fr/in-stock/seed-astral-nova");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Astral Nova");
  await expect(page.getByRole("heading", { name: "Ce qu'il contient" })).toBeVisible();
  await expect(page.getByText("Processeur", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ajouter au panier" })).toBeVisible();
  await expect(page.getByText(/Vendu tel quel/)).toBeVisible();
});

test("staff publish a pre-built PC, a customer buys it in full, and it's sold on handover", async ({
  adminPage,
  browser,
  isMobile,
  sql,
}) => {
  test.skip(isMobile, "order tests run once, on desktop");
  const parts = await copyParts(sql);
  const title = `E2E Pre-built ${parts.CPU.sku}`;
  const priceCents = Object.values(parts).reduce((sum, p) => sum + p.priceCents, 0);

  // Staff create a draft in the admin.
  await adminPage.goto("/admin/prebuilts/new");
  await adminPage.locator("#title_en").fill(title);
  await adminPage.locator("#title_fr").fill(`${title} FR`);
  await adminPage.locator("#description_en").fill("Assembled and tested.");
  for (const [slot, part] of Object.entries(parts)) {
    await adminPage.locator(`#slot_${slot}`).selectOption(part.id);
  }
  await adminPage.getByRole("button", { name: "Save draft" }).click();
  await expect(adminPage).toHaveURL(/\/admin\/prebuilts\/(?!new)[\w-]+$/);
  const id = adminPage.url().split("/").pop()!;
  await expect(adminPage.getByRole("heading", { level: 1 })).toContainText("Draft");
  await expect(
    adminPage.getByText(money(priceCents), { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  // A draft's parts are still in parts stock.
  expect(await stock(sql, parts.CPU.id)).toEqual({ onHand: 5, reserved: 0 });

  // Publishing it (assembled) takes its parts out of parts stock.
  await adminPage.getByRole("button", { name: "Publish (assembled)" }).click();
  await expect(adminPage.getByRole("heading", { level: 1 })).toContainText("Available");
  for (const part of Object.values(parts)) {
    expect(await stock(sql, part.id)).toEqual({ onHand: 4, reserved: 0 });
  }
  const assembly = await sql.query(
    `SELECT delta FROM "InventoryMovement" WHERE "productId" = $1 AND reason = 'ASSEMBLY'`,
    [parts.GPU.id],
  );
  expect(assembly.rows).toEqual([{ delta: -1 }]);

  // The customer finds it on the Pre-built PCs page and buys it as is.
  const email = uniqueEmail("prebuilt");
  const customer = await browser.newPage();
  await customer.goto("/en/in-stock");
  await customer.getByRole("link", { name: new RegExp(title) }).click();
  await expect(customer.getByRole("heading", { level: 1 })).toHaveText(title);
  // (Hidden copies of the list page stay in the DOM, so look at visible text.)
  await expect(
    customer.getByText(money(priceCents), { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await expect(
    customer.getByText("Windows 11 Pro included").filter({ visible: true }),
  ).toBeVisible();
  // Bought as is: nothing to choose.
  await expect(customer.getByRole("combobox")).toHaveCount(0);
  await customer.getByRole("button", { name: "Add to cart" }).click();
  await expect(customer.getByText("Added to your cart.")).toBeVisible();

  await customer.goto("/en/cart");
  const line = customer.locator("section", { has: customer.getByRole("link", { name: title }) });
  await expect(line.getByText("Pre-built PC", { exact: true })).toBeVisible();
  await expect(line.getByText("Ready now")).toBeVisible();
  await expect(line.getByText("Windows 11 Pro included")).toBeVisible();
  await expect(line.getByText(money(priceCents), { exact: true })).toBeVisible();

  // Paid in full: no deposit and no assembly wait.
  await customer.goto("/en/checkout?f=pickup");
  await expect(customer.getByText(/Deposit/)).toHaveCount(0);
  await fillContactAndWindow(customer, email);
  await customer.getByRole("radio", { name: /e-Transfer/ }).check();
  await customer.getByRole("button", { name: "Place order" }).click();
  await expect(customer.getByRole("heading", { name: "Thank you, Alex!" })).toBeVisible();
  const items = customer.locator("section", {
    has: customer.getByRole("heading", { name: "Items" }),
  });
  await expect(items.getByText(`Pre-built PC: ${title}`)).toBeVisible();
  await expect(items.getByText("Windows 11 Pro included")).toBeVisible();
  await expect(customer.getByText(/assembling once the deposit/)).toHaveCount(0);

  const order = await orderFor(sql, email);
  const { rows } = await sql.query(
    `SELECT "depositCents", "subtotalCents", "totalCents" FROM "Order" WHERE id = $1`,
    [order.id],
  );
  expect(rows[0]).toEqual({ depositCents: 0, subtotalCents: priceCents, totalCents: priceCents });
  const received = await latestEmailTo(email);
  expect(received.text).toContain(`Pre-built PC: ${title}`);
  expect(received.text).toContain("Windows 11 Pro included");

  // Held for the order: off the list, "On hold" on its page, and its parts
  // aren't reserved again.
  expect(await prebuiltRow(sql, id)).toEqual({ status: "RESERVED", orderId: order.id });
  expect(await stock(sql, parts.CPU.id)).toEqual({ onHand: 4, reserved: 0 });
  await customer.goto("/en/in-stock");
  await expect(customer.getByRole("link", { name: new RegExp(title) })).toHaveCount(0);
  await customer.goto(`/en/in-stock/${id}`);
  await expect(customer.getByText("On hold")).toBeVisible();
  await expect(customer.getByRole("button", { name: "Add to cart" })).toHaveCount(0);

  // Staff: shown as a pre-built PC; it's ready now, so no assembly step.
  await adminPage.goto(`/admin/orders/${order.id}`);
  await expect(adminPage.getByText(/Pre-built PC \(ready, sold as is\)/)).toBeVisible();
  await expect(adminPage.getByRole("link", { name: title })).toBeVisible();
  await expect(adminPage.getByRole("link", { name: "Build sheet" })).toHaveCount(0);
  await adminPage.locator("#pay-method").selectOption("ETRANSFER");
  await adminPage.getByRole("button", { name: "Record payment" }).click();
  await expect(adminPage.getByRole("button", { name: "Mark ready" })).toBeVisible();
  await expect(adminPage.getByRole("button", { name: "Start assembly" })).toHaveCount(0);
  await adminPage.getByRole("button", { name: "Mark ready" }).click();
  await adminPage.getByRole("button", { name: /Mark completed/ }).click();
  await expect(
    adminPage.getByRole("heading", { level: 1 }).filter({ hasText: "completed" }),
  ).toBeVisible();

  // Sold. Its parts already left stock when it was assembled.
  expect((await prebuiltRow(sql, id)).status).toBe("SOLD");
  expect(await stock(sql, parts.CPU.id)).toEqual({ onHand: 4, reserved: 0 });
  const sales = await sql.query(
    `SELECT count(*)::int AS n FROM "InventoryMovement" WHERE reason = 'SALE' AND note = $1`,
    [`Order ${order.number}`],
  );
  expect(sales.rows[0].n).toBe(0);
  await customer.goto(`/en/in-stock/${id}`);
  await expect(customer.getByText("Sold", { exact: true })).toBeVisible();

  await adminPage.goto(`/admin/prebuilts/${id}`);
  await expect(adminPage.getByRole("heading", { level: 1 })).toContainText("Sold");
  await expect(adminPage.getByRole("button", { name: /Unpublish|Delete/ })).toHaveCount(0);
});

test("cancelling the order puts the pre-built PC back on sale", async ({ page, isMobile, sql }) => {
  test.skip(isMobile, "order tests run once, on desktop");
  const parts = await copyParts(sql);
  const title = `E2E Cancelled ${parts.CPU.sku}`;
  const id = await draftPrebuilt(sql, title, parts);
  await sql.query(`UPDATE "PrebuiltPc" SET status = 'AVAILABLE' WHERE id = $1`, [id]);

  const email = uniqueEmail("prebuilt-cancel");
  await page.goto(`/en/in-stock/${id}`);
  await page.getByRole("button", { name: "Add to cart" }).click();
  await expect(page.getByText("Added to your cart.")).toBeVisible();
  await page.goto("/en/checkout?f=pickup");
  await fillContactAndWindow(page, email);
  await page.getByRole("radio", { name: /e-Transfer/ }).check();
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByRole("heading", { name: "Thank you, Alex!" })).toBeVisible();
  const order = await orderFor(sql, email);
  expect((await prebuiltRow(sql, id)).status).toBe("RESERVED");

  // The unpaid order expires (the cron job cancels it).
  await sql.query(`UPDATE "Order" SET "holdUntil" = now() - interval '1 minute' WHERE id = $1`, [
    order.id,
  ]);
  const response = await page.request.get("/api/cron/expire-orders", {
    headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  expect(response.ok()).toBe(true);
  expect(await prebuiltRow(sql, id)).toEqual({ status: "AVAILABLE", orderId: null });
  await page.goto("/en/in-stock");
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();
});

test("next to a custom PC, the pre-built PC is due in full and the deposit covers the rest", async ({
  page,
  isMobile,
  sql,
}) => {
  test.skip(isMobile, "order tests run once, on desktop");
  const parts = await copyParts(sql);
  const id = await draftPrebuilt(sql, `E2E Mixed ${parts.CPU.sku}`, parts);
  await sql.query(`UPDATE "PrebuiltPc" SET status = 'AVAILABLE' WHERE id = $1`, [id]);
  const prebuiltCents = Object.values(parts).reduce((sum, p) => sum + p.priceCents, 0);
  // Free stock for every part of the custom PC preset.
  await sql.query(
    `UPDATE "Inventory" i SET "onHand" = i.reserved + 10
     FROM "Location" l
     WHERE l.id = i."locationId" AND l.code = 'TOR' AND i."productId" IN (
       SELECT "productId" FROM "BuildItem" bi JOIN "Build" b ON b.id = bi."buildId"
       WHERE b."shareId" = 'astral-midnight')`,
  );

  await page.goto(`/en/in-stock/${id}`);
  await page.getByRole("button", { name: "Add to cart" }).click();
  await expect(page.getByText("Added to your cart.")).toBeVisible();
  await page.goto("/en/build/s/astral-midnight");
  await page.getByRole("button", { name: "Customize this build" }).click();
  await page.getByRole("button", { name: /^Have us build it/ }).click();
  await expect(page.getByText("Your build was added to the cart.")).toBeVisible();

  await page.goto("/en/checkout?f=pickup");
  await expect(
    page.getByText(
      /^Due now: \$[\d,.]+, the pre-built PC in full plus a 30% deposit on the rest\./,
    ),
  ).toBeVisible();
  const email = uniqueEmail("prebuilt-mixed");
  await fillContactAndWindow(page, email);
  await page.getByRole("radio", { name: /^Interac e-Transfer/ }).check();
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByRole("heading", { name: "Thank you, Alex!" })).toBeVisible();

  // Tax collection is off in these tests, so the total is the goods.
  const order = await orderFor(sql, email);
  const { rows } = await sql.query<{ depositCents: number; totalCents: number }>(
    `SELECT "depositCents", "totalCents" FROM "Order" WHERE id = $1`,
    [order.id],
  );
  const { depositCents, totalCents } = rows[0];
  expect(depositCents).toBe(prebuiltCents + Math.ceil(((totalCents - prebuiltCents) * 30) / 100));
  expect((await prebuiltRow(sql, id)).status).toBe("RESERVED");
});

test("unpublishing or deleting a pre-built PC puts its parts back; duplicating makes a draft", async ({
  adminPage,
  isMobile,
  sql,
}) => {
  test.skip(isMobile, "admin tests run once, on desktop");
  const parts = await copyParts(sql);
  const title = `E2E Unlist ${parts.CPU.sku}`;
  const id = await draftPrebuilt(sql, title, parts);

  await adminPage.goto(`/admin/prebuilts/${id}`);
  await adminPage.getByRole("button", { name: "Publish (assembled)" }).click();
  await expect(adminPage.getByRole("heading", { level: 1 })).toContainText("Available");
  expect(await stock(sql, parts.CASE.id)).toEqual({ onHand: 4, reserved: 0 });
  // Its parts are locked while it's assembled.
  await expect(adminPage.locator("#slot_CASE")).toBeDisabled();

  await adminPage.getByRole("button", { name: "Unpublish (parts back to stock)" }).click();
  await expect(adminPage.getByRole("heading", { level: 1 })).toContainText("Draft");
  for (const part of Object.values(parts)) {
    expect(await stock(sql, part.id)).toEqual({ onHand: 5, reserved: 0 });
  }
  const movements = await sql.query(
    `SELECT delta FROM "InventoryMovement" WHERE "productId" = $1 AND reason = 'ASSEMBLY' ORDER BY "createdAt"`,
    [parts.CASE.id],
  );
  expect(movements.rows).toEqual([{ delta: -1 }, { delta: 1 }]);

  // Not enough stock: publishing explains why and changes nothing.
  await sql.query(`UPDATE "Inventory" SET "onHand" = 0 WHERE "productId" = $1`, [parts.PSU.id]);
  await adminPage.getByRole("button", { name: "Publish (assembled)" }).click();
  await expect(
    adminPage.getByText(`Not enough free stock to build it: ${parts.PSU.sku}.`),
  ).toBeVisible();
  expect(await stock(sql, parts.CASE.id)).toEqual({ onHand: 5, reserved: 0 });
  await sql.query(`UPDATE "Inventory" SET "onHand" = 5 WHERE "productId" = $1`, [parts.PSU.id]);

  // Duplicate: a new draft with the same parts, to sell an identical PC.
  await adminPage.getByRole("button", { name: "Duplicate" }).click();
  await expect(adminPage.getByText("This is a new draft copy.")).toBeVisible();
  const copyId = adminPage.url().split("/").pop()!.split("?")[0];
  expect(copyId).not.toBe(id);
  await expect(adminPage.locator("#slot_CASE").filter({ visible: true })).toHaveValue(
    parts.CASE.id,
  );
  await expect(adminPage.getByRole("heading", { level: 1 })).toContainText("Draft");

  // Deleting a published PC puts its parts back.
  await adminPage.getByRole("button", { name: "Publish (assembled)" }).click();
  await expect(adminPage.getByRole("heading", { level: 1 })).toContainText("Available");
  expect(await stock(sql, parts.CASE.id)).toEqual({ onHand: 4, reserved: 0 });
  await adminPage
    .getByLabel(/Delete it for good/)
    .filter({ visible: true })
    .check();
  await adminPage.getByRole("button", { name: "Delete pre-built PC" }).click();
  await expect(adminPage).toHaveURL(/\/admin\/prebuilts\?deleted=1$/);
  expect(await stock(sql, parts.CASE.id)).toEqual({ onHand: 5, reserved: 0 });
  const { rows } = await sql.query(`SELECT count(*)::int AS n FROM "PrebuiltPc" WHERE id = $1`, [
    copyId,
  ]);
  expect(rows[0].n).toBe(0);
});
