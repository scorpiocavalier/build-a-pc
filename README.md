# Astral Tech Gaming

Online store for PC parts and custom-built gaming PCs — **astralgaming.ca**.
Bilingual (English/French), with pickup and local delivery from one store in
Toronto.

The full product and technical plan is in [`docs/PLAN.md`](docs/PLAN.md), and
what's left before going live is in [`docs/LAUNCH.md`](docs/LAUNCH.md). To put
a first version online on Vercel, follow [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Stack

Next.js 16 (App Router, Cache Components) · TypeScript · Tailwind CSS 4 ·
next-intl · PostgreSQL + Prisma 7 · Auth.js · Sentry · Vitest · Playwright.

## Getting started

Requirements: Node.js 24, Docker (or any local PostgreSQL 16).

```bash
cp .env.example .env          # then set AUTH_SECRET (npx auth secret)
docker compose up -d db       # local Postgres on :5432
npm install                   # also generates the Prisma client
npm run db:migrate            # apply migrations
npm run db:seed               # placeholder catalog, tax rates, Custom PC presets and a pre-built PC
npm run dev                   # http://localhost:3000
```

## Scripts

| Command                              | What it does                                   |
| ------------------------------------ | ---------------------------------------------- |
| `npm run dev`                        | Dev server                                     |
| `npm run build` / `npm start`        | Production build / serve it                    |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript                            |
| `npm run format`                     | Prettier (with Tailwind class sorting)         |
| `npm test`                           | Unit tests (Vitest)                            |
| `npm run test:e2e`                   | Browser tests (Playwright; run `build` first)  |
| `npm run db:migrate`                 | Create/apply a migration after schema changes  |
| `npm run db:seed`                    | Load/refresh the placeholder catalog           |
| `npm run db:studio`                  | Browse the database                            |

## Admin

- `/admin` needs a Google account listed in `ADMIN_EMAILS`.
- In `npm run dev` only, the sign-in page also has a **Development sign-in**
  button that signs in as the first `ADMIN_EMAILS` address without Google.
  It returns 404 in production builds.
- **Products**: create and edit products with English/French text, specs,
  price, stock per location and photos.
- **CSV import**: download a template per category (or an export of current
  products), fill it in a spreadsheet, then check and import. Columns match
  the admin form's field names; multi-value spec cells use `|`. Imports are
  all-or-nothing.

## Orders and payments

- Cart → checkout (pickup at the store, or local delivery checked against the
  store's postal code prefixes) → order page at `/<locale>/orders/<id>?t=<token>` (guests keep the link).
- Payment methods: card (Stripe Checkout; hidden until Stripe keys are set),
  Interac e-Transfer and cash (only under the cash limit). Admins record
  e-Transfer and cash payments on the order page.
- Stock is reserved at checkout with a guarded SQL update, so the last unit
  can't be sold twice, and deducted when the order is completed.
- `/api/webhooks/stripe` is the only thing that marks card orders paid; it
  ignores repeated events. `/api/cron/expire-orders` (via
  `vercel.json`: daily on Vercel Hobby, hourly on Pro; needs `CRON_SECRET`) cancels unpaid orders past their hold.
- Emails go through Resend when `AUTH_RESEND_KEY` is set; otherwise they're
  printed to the server log.
- `/admin/settings`: pickup addresses and hours, delivery postal prefixes and
  fees, tax rates with a per-province "collect" switch, e-Transfer email,
  cash limit and hold times.

## PC builder

- `/build`: one part per slot (two for memory kits and drives), stock shown
  for the chosen location, and compatibility checked as you go. Rules live in
  `src/lib/builder/compat.ts` with unit tests; every rule needs an English and
  French message under `Builder.issues`.
- "Have us build it" puts an assembled PC in the cart (blocked while there are
  errors or missing parts). Its price is the parts: assembly and Windows 11 Pro
  are included at no charge. Checkout asks for a deposit; admins move the order
  through ASSEMBLING and can print a build sheet.
- **3D builder (preview):** `/build?view=3d` shows the build in 3D (React Three
  Fiber). Parts are drawn from their specs by `src/lib/builder/scene.ts`
  (stylized shapes for now, to be replaced by real models); click a part or
  its button to inspect, swap or remove it. Falls back to a message pointing
  to the list view without WebGL.
- `/custom` lists the Custom PCs (featured builds the customer can change and
  order assembled); manage them in `/admin/builds` ("Custom PC presets") by
  pasting a build's share link. The old `/prebuilt` URL redirects there.
- `/in-stock` lists the pre-built PCs: each is one assembled PC, sold as is,
  paid in full and ready now. Manage them in `/admin/prebuilts`: a draft picks
  one part per builder slot; publishing it takes the parts out of parts stock
  (an ASSEMBLY movement), unpublishing or deleting it puts them back. Its price
  is the sum of its parts' current prices. It's on hold while an order is open
  and sold when the order is completed.

## Customer accounts

- `/sign-in`: customers get a one-time sign-in link by email (Resend), or use
  Google when it's configured. No passwords. Without `AUTH_RESEND_KEY`, the link
  is printed to the server log in development; production shows "sign-in isn't
  available yet" until a key is set. Staff emails are refused here (Google only).
- Signing in claims earlier guest orders placed with the same email.
- `/account`: orders, saved builds (save from `/build`; changes save
  automatically), wishlist (heart on product pages), delivery addresses (fill in
  checkout), and preferred language.
- Returns: on a completed order, customers (or guests with their order link)
  can request a return for 30 days. Assembled PC parts only if defective; a 30%
  restocking fee estimate is shown for "changed my mind"/"other". Staff approve
  or decline in `/admin/returns`, and the customer is emailed. Receiving items
  and refunds are still manual (Phase 5).
- Browser tests read emails from `EMAIL_OUTBOX_DIR` (set by
  `playwright.config.ts`) to follow sign-in links.

## Running the stores (admin)

- **Today** (`/admin`, filter by location): orders booked for today, payments
  and deposits to check, PCs to assemble, orders without a pickup/delivery
  time, returns waiting, low stock.
- **Orders**: confirm a pickup or delivery time (the customer is emailed),
  record cash/e-Transfer payments, email a Stripe card link for the balance
  (when Stripe is set up), cancel (card payments refund automatically; tick the
  box to record cash/e-Transfer you gave back).
- **Returns**: approve or decline, then receive the items: choose what goes
  back in stock or is written off, adjust the restocking fee, and refund by
  card (through Stripe) or record an e-Transfer/cash refund. Refunds include the
  items' share of tax; delivery and assembly fees aren't refunded.
- **Inventory**: free/on-hand/reserved stock, count corrections and
  write-offs, and the stock history.
- **Reports**: money received and refunded by method, orders
  placed, tax charged, top products, stock value, deposits with a balance owing.
- **Audit log**: every admin change, who made it and when.
- **Settings** also hold the restocking %, return window and low-stock level.

## Security, privacy and SEO

- Security headers and a Content Security Policy are set in `next.config.ts`.
- Rate limits (`src/server/rate-limit.ts`, counters in Postgres) cover
  sign-in links, checkout, search and return requests.
- `/api/health` checks the app and database, for an uptime monitor.
- Customers can download their data or delete their account from
  `/account`; orders are kept, unlinked, for tax records.
- Policy pages (`/returns`, `/warranty`, `/privacy`, `/terms`)
  take their text from `Legal.*` in the message files and fill in the return
  window, fee and contact details from settings.
- `sitemap.xml` and `robots.txt` are generated; pages set canonical URLs and
  hreflang links, and the business and products have structured data. The
  store's address isn't published on the site; customers get it with their
  pickup order.
- `tests/e2e/accessibility.spec.ts` runs axe (WCAG 2.2 AA) on the main pages.

## Catalog design

- Each category's spec fields are defined once in `src/lib/specs/definitions.ts`
  (labels in English and French, allowed values, which are required, which
  are storefront filters). The admin form, CSV columns, validation and
  filters all come from there.
- Storefront reads (`src/server/catalog/queries.ts`) are cached and tagged
  `catalog`; admin writes call `updateTag("catalog")`.
- Stock is per location (`Inventory`), and every change is recorded in
  `InventoryMovement`.

## Project layout

```
src/
  app/[locale]/   customer-facing site, /en and /fr
  app/admin/      admin dashboard (English only, allow-listed Google accounts)
  app/api/        route handlers (Auth.js)
  components/     shared UI (ui/ = button and other primitives)
  i18n/           locale routing and message loading
  lib/            pure helpers: money, specs, catalog filters, CSV
  server/         server-only code: database, catalog, cart, orders, payments, email
  proxy.ts        locale redirects + cheap admin cookie check
messages/         en.json, fr.json — every customer-facing string
prisma/           schema and migrations
tests/e2e/        Playwright tests
```

## Conventions

- **No hard-coded customer-facing text.** Add strings to both
  `messages/en.json` and `messages/fr.json`; a unit test fails if the two
  files drift apart.
- **Money is integer cents** (`src/lib/money.ts`), currency CAD.
- **Admin access is checked on the server** with `requireAdmin()` in every
  admin page and server action. The proxy check is only a fast redirect.
- **Admins** are listed in `ADMIN_EMAILS` and must sign in with Google.
- With Cache Components on, anything that reads cookies or the session must
  sit inside a `<Suspense>` boundary.

## Deployment

Vercel for the app, Neon for Postgres; step by step in
[`docs/DEPLOY.md`](docs/DEPLOY.md). On Vercel, `npm run vercel-build`
(`scripts/vercel-build.sh`) applies migrations before building, and loads the
demo catalog once when `SEED_DEMO_DATA=1`. Without `NEXT_PUBLIC_SITE_URL`, the
site uses its Vercel address and asks search engines not to index it.
