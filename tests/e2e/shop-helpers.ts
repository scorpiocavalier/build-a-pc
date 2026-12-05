import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import type { Page } from "@playwright/test";
import type pg from "pg";

// Helpers for order tests. Each test creates its own product so tests can run
// in parallel and repeatedly without using up the seeded stock.

// A random suffix for test SKUs, in letters only. Search matches any part of
// a SKU, so digits could make a test product show up in a search for a model
// number such as "9800" (tests/e2e/catalog.spec.ts).
export function testSkuSuffix(length = 10) {
  return Array.from(randomBytes(length), (b) => String.fromCharCode(65 + (b % 26))).join("");
}

export async function createProduct(
  sql: pg.Client,
  options: {
    stock?: number;
    priceCents?: number;
    // Units in the closed second store's Location row (live databases still
    // hold that history), which the site must never show or count.
    oldStoreStock?: number;
  } = {},
) {
  const id = randomUUID();
  const sku = `E2E-${testSkuSuffix()}`;
  const slug = sku.toLowerCase();
  const name = `Test Fan ${sku}`;
  await sql.query(
    `INSERT INTO "Product" (id, slug, sku, name, description, "brandId", "categoryId", specs, "priceCents", status, "updatedAt")
     SELECT $1, $2, $3, $4, '{"en":"","fr":""}',
            (SELECT id FROM "Brand" ORDER BY slug LIMIT 1),
            (SELECT id FROM "Category" WHERE slug = 'cooler'),
            '{"type":"air","sockets":["AM5"],"heightMm":150}', $5, 'ACTIVE', now()`,
    [
      id,
      slug,
      sku,
      JSON.stringify({ en: name, fr: `Ventilateur ${sku}` }),
      options.priceCents ?? 10000,
    ],
  );
  await sql.query(
    `INSERT INTO "Inventory" ("productId", "locationId", "onHand") SELECT $1, id, $2 FROM "Location" WHERE code = 'TOR'`,
    [id, options.stock ?? 20],
  );
  if (options.oldStoreStock !== undefined) {
    await sql.query(
      `INSERT INTO "Location" (id, code, name, province, active, "updatedAt")
       VALUES ($1, 'MTL', '{"en":"Old store","fr":"Ancien magasin"}', 'QC', false, now())
       ON CONFLICT (code) DO NOTHING`,
      [randomUUID()],
    );
    await sql.query(
      `INSERT INTO "Inventory" ("productId", "locationId", "onHand") SELECT $1, id, $2 FROM "Location" WHERE code = 'MTL'`,
      [id, options.oldStoreStock],
    );
  }
  return { id, sku, slug, name };
}

// The store's stock of a product.
export async function stock(sql: pg.Client, productId: string) {
  const { rows } = await sql.query<{ onHand: number; reserved: number }>(
    `SELECT i."onHand", i.reserved FROM "Inventory" i JOIN "Location" l ON l.id = i."locationId"
     WHERE i."productId" = $1 AND l.code = 'TOR'`,
    [productId],
  );
  return rows[0];
}

export async function orderFor(sql: pg.Client, email: string) {
  const { rows } = await sql.query(
    `SELECT id, number, status, "paymentStatus", "paymentMethod", "paidCents", "totalCents", "deliveryCents", "accessToken"
     FROM "Order" WHERE email = $1 ORDER BY "placedAt" DESC LIMIT 1`,
    [email],
  );
  return rows[0];
}

export const uniqueEmail = (tag: string) =>
  `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

export async function addToCart(page: Page, slug: string, locale = "en", quantity = 1) {
  await page.goto(`/${locale}/p/${slug}`);
  if (quantity > 1) await page.locator('select[name="quantity"]').selectOption(String(quantity));
  await page.locator("form button:has(svg.lucide-shopping-cart)").click();
  await page.getByRole("status").filter({ hasText: /\d/ }).first().waitFor();
}

export async function fillContactAndWindow(page: Page, email: string) {
  await page.locator("#name").fill("Alex Tremblay");
  await page.locator("#email").fill(email);
  await page.locator("#phone").fill("416 555 0199");
  await page.locator("#date").selectOption({ index: 2 });
  await page.locator("#slot").selectOption("afternoon");
  await page.locator('input[name="terms"]').check();
}

// Signs a payload the way Stripe does ("t=<ts>,v1=<hmac>"), so the webhook
// route can be tested without contacting Stripe.
export function stripeSignature(payload: string, secret = process.env.STRIPE_WEBHOOK_SECRET!) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

export function checkoutEvent(
  type: "checkout.session.completed" | "checkout.session.expired",
  orderId: string,
  amountCents: number,
) {
  return JSON.stringify({
    id: `evt_${randomUUID().replaceAll("-", "")}`,
    object: "event",
    type,
    api_version: "2026-03-25.dahlia",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: `cs_test_${orderId}`,
        object: "checkout.session",
        payment_status: type === "checkout.session.completed" ? "paid" : "unpaid",
        amount_total: amountCents,
        payment_intent: `pi_test_${orderId}`,
        metadata: { orderId },
      },
    },
  });
}

// Waits for the newest email to an address in the outbox the app writes to
// during browser tests (EMAIL_OUTBOX_DIR).
export async function latestEmailTo(to: string, timeoutMs = 10_000) {
  const dir = process.env.EMAIL_OUTBOX_DIR!;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const files = existsSync(dir) ? (await readdir(dir)).sort().reverse() : [];
    for (const file of files) {
      const email = JSON.parse(await readFile(path.join(dir, file), "utf8"));
      if (email.to === to) return email as { to: string; subject: string; text: string };
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No email to ${to}`);
}

// A guest order for 2 × a new $100 product, picked up and paid by
// e-Transfer. Returns the order row. Tax collection is off (the one test that
// turns it on runs after the others, see playwright.config.ts), so totals
// are predictable.
export async function placePickupOrder(page: Page, sql: pg.Client, email: string) {
  const product = await createProduct(sql, { priceCents: 10000 });
  await addToCart(page, product.slug, "en", 2);
  await page.goto("/en/checkout?f=pickup");
  await fillContactAndWindow(page, email);
  await page.getByRole("radio", { name: /e-Transfer/ }).check();
  await page.getByRole("button", { name: "Place order" }).click();
  await page.getByRole("heading", { name: "Thank you, Alex!" }).waitFor();
  return { order: await orderFor(sql, email), product };
}

// Marks an order handed over `daysAgo` days ago, skipping payment steps.
export async function completeOrder(sql: pg.Client, orderId: string, daysAgo = 0) {
  await sql.query(
    `UPDATE "Order" SET status = 'COMPLETED', "paymentStatus" = 'PAID', "paidCents" = "totalCents",
       "completedAt" = now() - make_interval(days => $2) WHERE id = $1`,
    [orderId, daysAgo],
  );
}
