import "server-only";

import { randomBytes } from "node:crypto";

import { revalidateTag } from "next/cache";

import type { OrderStatus, PaymentMethod, Prisma } from "@/generated/prisma/client";
import type { CheckoutInput } from "@/lib/checkout/checkout-input";
import { canTransition } from "@/lib/checkout/order-status";
import {
  allowedPaymentMethods,
  depositFor,
  paymentStatusFor,
  shareOfTotalCents,
} from "@/lib/checkout/payment-rules";
import { deliversTo } from "@/lib/checkout/postal";
import { computeQuote, type Quote } from "@/lib/checkout/pricing";
import {
  cartIsEmpty,
  type CartBuildView,
  type CartLineView,
  type CartPrebuiltView,
} from "@/server/cart";
import { CATALOG_TAG } from "@/server/catalog/queries";
import { db } from "@/server/db";
import { sendOrderEmail } from "@/server/email/order-emails";
import {
  createBalanceSession,
  createCheckoutSession,
  refundPaymentIntent,
} from "@/server/payments/stripe";
import { averageCost } from "@/server/inventory-cost";
import { DEFAULT_LOCATION } from "@/lib/store-config";
import { getSettings, stripeEnabled } from "@/server/settings";

import { loadOrder, type OrderView } from "./view";

// Every change to an order goes through this file, so stock reservations,
// payments, status and the order timeline always move together.
//
// These run from server actions, the Stripe webhook and the cron route, so
// stock changes use revalidateTag (updateTag only works in server actions).
const refreshStock = () => revalidateTag(CATALOG_TAG, "max");

type Tx = Prisma.TransactionClient;

class OutOfStockError extends Error {
  constructor(readonly productIds: string[]) {
    super("Out of stock");
  }
}

// Reserve stock only if enough is free: a single guarded UPDATE, so two
// customers can never both take the last unit.
async function reserve(tx: Tx, productId: string, locationId: string, quantity: number) {
  const updated = await tx.$executeRaw`
    UPDATE "Inventory" SET reserved = reserved + ${quantity}
    WHERE "productId" = ${productId} AND "locationId" = ${locationId}
      AND "onHand" - reserved >= ${quantity}`;
  return updated === 1;
}

async function release(tx: Tx, orderId: string) {
  const order = await tx.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { lines: true },
  });
  // A pre-built's parts were never reserved: they left parts stock when it
  // was assembled. The PC itself goes back on sale.
  for (const line of order.lines.filter((l) => !l.prebuiltId)) {
    await tx.$executeRaw`
      UPDATE "Inventory" SET reserved = GREATEST(reserved - ${line.quantity}, 0)
      WHERE "productId" = ${line.productId} AND "locationId" = ${order.locationId}`;
  }
  await tx.prebuiltPc.updateMany({
    where: { orderId, status: "RESERVED" },
    data: { status: "AVAILABLE", orderId: null },
  });
}

function event(tx: Tx, orderId: string, type: string, message?: string, actorId?: string | null) {
  return tx.orderEvent.create({ data: { orderId, type, message, actorId: actorId ?? null } });
}

// ─── Quoting ────────────────────────────────────────────────────────────────

export type FulfilmentChoice = { kind: "PICKUP" } | { kind: "DELIVERY"; postalCode: string };

// The store's row: pickup address and hours, delivery area and fee, province.
export async function getStore() {
  return db.location.findUniqueOrThrow({ where: { code: DEFAULT_LOCATION } });
}

// Everything in the cart: loose parts, assembled builds and pre-built PCs.
export type CheckoutCart = {
  lines: CartLineView[];
  builds: CartBuildView[];
  prebuilts: CartPrebuiltView[];
};

type OrderLineDraft = CartLineView & { buildGroup: string | null; prebuiltId: string | null };

// Every product the order contains, with build parts tagged with their build
// and a pre-built's parts with the pre-built. Assembly and Windows 11 Pro are
// included with a PC at no charge, so they add no lines.
function orderLines(cart: CheckoutCart): OrderLineDraft[] {
  const lines: OrderLineDraft[] = cart.lines.map((line) => ({
    ...line,
    buildGroup: null,
    prebuiltId: null,
  }));
  for (const build of cart.builds) {
    for (const part of build.parts) lines.push({ ...part, buildGroup: build.id, prebuiltId: null });
  }
  for (const prebuilt of cart.prebuilts) {
    for (const part of prebuilt.parts) {
      lines.push({ ...part, buildGroup: prebuilt.id, prebuiltId: prebuilt.id });
    }
  }
  return lines;
}

// Total quantity per product, since a part can be both loose and in a build.
// A pre-built's parts aren't counted: they're already out of parts stock.
function totalsByProduct(lines: OrderLineDraft[]) {
  const totals = new Map<string, { quantity: number; available: CartLineView["available"] }>();
  for (const line of lines.filter((l) => !l.prebuiltId)) {
    const entry = totals.get(line.productId) ?? { quantity: 0, available: line.available };
    entry.quantity += line.quantity;
    totals.set(line.productId, entry);
  }
  return totals;
}

export type CheckoutQuote = {
  location: Awaited<ReturnType<typeof getStore>>;
  quote: Quote;
  methods: PaymentMethod[];
  depositCents: number;
  // Products without enough free stock, and pre-built PCs no longer for sale.
  shortages: string[];
};

export async function quoteCheckout(
  cart: CheckoutCart,
  choice: FulfilmentChoice,
): Promise<CheckoutQuote | { error: "noDelivery" }> {
  const location = await getStore();
  if (choice.kind === "DELIVERY" && !deliversTo(choice.postalCode, location.deliveryPostalPrefixes))
    return { error: "noDelivery" };
  const lines = orderLines(cart);

  const [rate, settings] = await Promise.all([
    db.taxRate.findUnique({ where: { province: location.province } }),
    getSettings(),
  ]);
  // Deliveries are local, so the store's province is where goods change hands.
  // A build's price is its parts: there's no assembly fee on new orders.
  const quote = computeQuote(
    lines,
    choice.kind === "DELIVERY" ? location.deliveryFeeCents : 0,
    rate,
  );
  const methods = allowedPaymentMethods(quote.totalCents, {
    ...settings,
    cardEnabled: stripeEnabled(),
  });
  // Only PCs we still have to assemble need a deposit. Pre-builts are ready
  // now: alone they're paid in full, and next to a PC to assemble their share
  // is due in full on top of the deposit.
  const prebuiltCents = lines
    .filter((l) => l.prebuiltId)
    .reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
  const depositCents = depositFor(
    quote.totalCents,
    cart.builds.length > 0,
    settings,
    shareOfTotalCents(prebuiltCents, quote),
  );
  const shortages = [
    ...[...totalsByProduct(lines)]
      .filter(([, t]) => t.available < t.quantity)
      .map(([productId]) => productId),
    ...cart.prebuilts.filter((p) => !p.available).map((p) => p.id),
  ];
  return { location, quote, methods, depositCents, shortages };
}

// ─── Placing orders ─────────────────────────────────────────────────────────

export type PlaceOrderResult =
  | { ok: true; order: OrderView; redirectTo: string }
  | {
      ok: false;
      error: "empty" | "noDelivery" | "method" | "stock" | "payment";
      productIds?: string[];
    };

export async function placeOrder(
  input: CheckoutInput,
  cart: CheckoutCart,
  locale: "en" | "fr",
  // The signed-in customer, so the order shows in their account.
  userId: string | null = null,
): Promise<PlaceOrderResult> {
  if (cartIsEmpty(cart)) return { ok: false, error: "empty" };
  const quoted = await quoteCheckout(
    cart,
    input.fulfilment === "PICKUP"
      ? { kind: "PICKUP" }
      : { kind: "DELIVERY", postalCode: input.address!.postalCode },
  );
  if ("error" in quoted) return { ok: false, error: quoted.error };
  const { location, quote, methods, depositCents } = quoted;
  if (!methods.includes(input.method)) return { ok: false, error: "method" };
  const lines = orderLines(cart);

  const settings = await getSettings();
  // Cash orders for an assembled PC still need an e-Transfer deposit first,
  // so they're held for the e-Transfer window, not the cash one.
  const holdMs =
    input.method === "CARD"
      ? settings.cardHoldMinutes * 60_000
      : input.method === "ETRANSFER" || depositCents > 0
        ? settings.etransferHoldHours * 3_600_000
        : settings.cashHoldDays * 86_400_000;
  const holdUntil = new Date(Date.now() + holdMs);

  let orderId: string;
  try {
    orderId = await db.$transaction(async (tx) => {
      const short: string[] = [];
      for (const [productId, { quantity }] of totalsByProduct(lines)) {
        if (!(await reserve(tx, productId, location.id, quantity))) short.push(productId);
      }
      if (short.length) throw new OutOfStockError(short);

      const order = await tx.order.create({
        data: {
          accessToken: randomBytes(24).toString("base64url"),
          userId,
          locale,
          name: input.name,
          email: input.email,
          phone: input.phone,
          fulfilment: input.fulfilment,
          locationId: location.id,
          deliveryAddress: input.address
            ? { ...input.address, province: location.province }
            : undefined,
          requestedWindow: input.window,
          notes: input.notes || null,
          paymentMethod: input.method,
          subtotalCents: quote.subtotalCents,
          deliveryCents: quote.deliveryCents,
          assemblyCents: quote.assemblyCents,
          taxCents: quote.taxCents,
          totalCents: quote.totalCents,
          // Card orders are paid in full up front, so no deposit applies.
          depositCents: input.method === "CARD" ? 0 : depositCents,
          taxBreakdown: quote.taxes,
          holdUntil,
          lines: {
            create: lines.map((line) => ({
              productId: line.productId,
              sku: line.sku,
              name: line.name,
              unitPriceCents: line.unitPriceCents,
              quantity: line.quantity,
              buildGroup: line.buildGroup,
              prebuiltId: line.prebuiltId,
              slot: line.slot ?? null,
            })),
          },
        },
      });
      // Hold each pre-built PC for this order, unless someone got there first.
      const taken: string[] = [];
      for (const prebuilt of cart.prebuilts) {
        const held = await tx.prebuiltPc.updateMany({
          where: { id: prebuilt.id, status: "AVAILABLE" },
          data: { status: "RESERVED", orderId: order.id },
        });
        if (held.count !== 1) taken.push(prebuilt.id);
      }
      if (taken.length) throw new OutOfStockError(taken);

      await event(
        tx,
        order.id,
        "placed",
        [
          input.method,
          cart.builds.length && `${cart.builds.length} assembled`,
          cart.prebuilts.length && `${cart.prebuilts.length} pre-built`,
        ]
          .filter(Boolean)
          .join(" · "),
      );
      return order.id;
    });
  } catch (error) {
    if (error instanceof OutOfStockError)
      return { ok: false, error: "stock", productIds: error.productIds };
    throw error;
  }

  // Reserved stock changes what the storefront shows as available.
  refreshStock();
  const order = (await loadOrder(orderId))!;

  if (input.method === "CARD") {
    try {
      const session = await createCheckoutSession(order, holdUntil);
      await db.payment.create({
        data: {
          orderId,
          method: "CARD",
          amountCents: order.totalCents,
          stripeSessionId: session.id,
        },
      });
      return { ok: true, order, redirectTo: session.url! };
    } catch (error) {
      console.error("[checkout] Stripe session failed", error);
      await cancelOrder(orderId, { reason: "Card payment could not be started", notify: false });
      return { ok: false, error: "payment" };
    }
  }

  await sendOrderEmail(order, "received");
  return { ok: true, order, redirectTo: `/${locale}/orders/${order.id}?t=${order.accessToken}` };
}

// ─── Payments ───────────────────────────────────────────────────────────────

export type RecordPaymentInput = {
  method: PaymentMethod;
  amountCents: number;
  reference?: string | null;
  actorId?: string | null;
  stripeSessionId?: string;
  stripePaymentIntentId?: string | null;
};

// Records money received. Orders waiting for payment become CONFIRMED once
// fully paid (or once the deposit is in, for assembled builds).
export async function recordPayment(orderId: string, payment: RecordPaymentInput) {
  const result = await db.$transaction(async (tx) => {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
    if (order.status === "CANCELLED") return { order, changed: false };

    if (payment.stripeSessionId) {
      const existing = await tx.payment.findUnique({
        where: { stripeSessionId: payment.stripeSessionId },
      });
      if (existing?.status === "SUCCEEDED") return { order, changed: false };
      await tx.payment.upsert({
        where: { stripeSessionId: payment.stripeSessionId },
        create: {
          orderId,
          method: "CARD",
          amountCents: payment.amountCents,
          status: "SUCCEEDED",
          stripeSessionId: payment.stripeSessionId,
          stripePaymentIntentId: payment.stripePaymentIntentId,
          receivedAt: new Date(),
        },
        update: {
          status: "SUCCEEDED",
          amountCents: payment.amountCents,
          stripePaymentIntentId: payment.stripePaymentIntentId,
          receivedAt: new Date(),
        },
      });
    } else {
      await tx.payment.create({
        data: {
          orderId,
          method: payment.method,
          amountCents: payment.amountCents,
          status: "SUCCEEDED",
          reference: payment.reference ?? null,
          recordedById: payment.actorId ?? null,
          receivedAt: new Date(),
        },
      });
    }

    const paidCents = order.paidCents + payment.amountCents;
    const paymentStatus = paymentStatusFor(paidCents, order.totalCents);
    const enoughToConfirm =
      paymentStatus === "PAID" || (order.depositCents > 0 && paidCents >= order.depositCents);
    const confirm = order.status === "PLACED" && enoughToConfirm;
    const updated = await tx.order.update({
      where: { id: orderId },
      data: {
        paidCents,
        paymentStatus,
        ...(confirm ? { status: "CONFIRMED" as const } : {}),
        // Paid (or deposit received): no longer at risk of expiring.
        ...(enoughToConfirm ? { holdUntil: null } : {}),
      },
    });
    await event(
      tx,
      orderId,
      "paid",
      `${payment.method} ${(payment.amountCents / 100).toFixed(2)}${payment.reference ? ` · ${payment.reference}` : ""}`,
      payment.actorId,
    );
    if (confirm) await event(tx, orderId, "status:CONFIRMED", undefined, payment.actorId);
    return { order: updated, changed: true };
  });

  if (result.changed) await sendOrderEmail((await loadOrder(orderId))!, "paid");
  return result;
}

// ─── Status changes ─────────────────────────────────────────────────────────

export async function changeStatus(
  orderId: string,
  to: Exclude<OrderStatus, "CANCELLED">,
  actorId?: string | null,
) {
  await db.$transaction(async (tx) => {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { lines: true },
    });
    const check = canTransition(order, to);
    if (!check.ok) throw new Error(check.reason);

    if (to === "COMPLETED") {
      // A pre-built's parts left parts stock when it was assembled: record
      // what they cost then, and mark the PC sold.
      const prebuiltItems = await tx.prebuiltItem.findMany({
        where: { prebuiltId: { in: order.lines.flatMap((l) => l.prebuiltId ?? []) } },
      });
      for (const line of order.lines.filter((l) => l.prebuiltId)) {
        const item = prebuiltItems.find(
          (i) =>
            i.prebuiltId === line.prebuiltId &&
            i.productId === line.productId &&
            i.slot === line.slot,
        );
        await tx.orderLine.update({
          where: { id: line.id },
          data: { unitCostCents: item?.unitCostCents ?? null },
        });
      }
      await tx.prebuiltPc.updateMany({
        where: { orderId, status: "RESERVED" },
        data: { status: "SOLD", soldAt: new Date() },
      });

      // The goods have left: turn the reservation into a real stock deduction.
      for (const line of order.lines.filter((l) => !l.prebuiltId)) {
        // Record what the units cost, for profit reporting.
        const unitCostCents = await averageCost(tx, line.productId, order.locationId);
        await tx.orderLine.update({ where: { id: line.id }, data: { unitCostCents } });
        await tx.$executeRaw`
          UPDATE "Inventory"
          SET "onHand" = "onHand" - ${line.quantity}, reserved = GREATEST(reserved - ${line.quantity}, 0)
          WHERE "productId" = ${line.productId} AND "locationId" = ${order.locationId}`;
        await tx.inventoryMovement.create({
          data: {
            productId: line.productId,
            locationId: order.locationId,
            delta: -line.quantity,
            reason: "SALE",
            unitCostCents,
            note: `Order ${order.number}`,
            actorId: actorId ?? null,
          },
        });
      }
    }
    // Confirming by hand (e.g. a cash order after a phone call) keeps the
    // reservation until pickup instead of letting it expire.
    await tx.order.update({
      where: { id: orderId },
      data: {
        status: to,
        ...(to === "CONFIRMED" ? { holdUntil: null } : {}),
        ...(to === "COMPLETED" ? { completedAt: new Date() } : {}),
      },
    });
    await event(tx, orderId, `status:${to}`, undefined, actorId);
  });

  if (to === "COMPLETED") refreshStock();
  if (to === "READY") await sendOrderEmail((await loadOrder(orderId))!, "ready");
}

// ─── Scheduling ─────────────────────────────────────────────────────────────

// Staff confirm the pickup or delivery time; the customer is emailed.
export async function scheduleOrder(
  orderId: string,
  scheduledFor: Date,
  actorId?: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const order = await db.order.findUniqueOrThrow({ where: { id: orderId } });
  if (order.status === "CANCELLED" || order.status === "COMPLETED") {
    return { ok: false, error: "This order is closed." };
  }
  await db.$transaction(async (tx) => {
    await tx.order.update({ where: { id: orderId }, data: { scheduledFor } });
    await event(tx, orderId, "scheduled", scheduledFor.toISOString(), actorId);
  });
  await sendOrderEmail((await loadOrder(orderId))!, "scheduled");
  return { ok: true };
}

// ─── Balance payment links ─────────────────────────────────────────────────

// Emails the customer a Stripe card link for what's still owing (e.g. the
// balance after a deposit). The webhook records the payment when it's paid.
export async function sendBalanceLink(
  orderId: string,
  actorId?: string | null,
): Promise<{ ok: true; amountCents: number } | { ok: false; error: string }> {
  if (!stripeEnabled()) return { ok: false, error: "Card payments aren't set up." };
  const order = await loadOrder(orderId);
  if (!order) return { ok: false, error: "Order not found." };
  if (order.status === "CANCELLED" || order.status === "COMPLETED") {
    return { ok: false, error: "This order is closed." };
  }
  const owing = order.totalCents - order.paidCents;
  if (owing <= 0) return { ok: false, error: "Nothing is owing." };

  const session = await createBalanceSession(order, owing);
  await db.$transaction(async (tx) => {
    await tx.payment.upsert({
      where: { stripeSessionId: session.id },
      create: {
        orderId,
        method: "CARD",
        amountCents: owing,
        status: "PENDING",
        stripeSessionId: session.id,
        recordedById: actorId ?? null,
      },
      update: {},
    });
    await event(tx, orderId, "payment-link", (owing / 100).toFixed(2), actorId);
  });
  await sendOrderEmail(order, "balance", { amountCents: owing, payUrl: session.url! });
  return { ok: true, amountCents: owing };
}

// ─── Cancelling ─────────────────────────────────────────────────────────────

export async function cancelOrder(
  orderId: string,
  options: {
    reason: string;
    actorId?: string | null;
    notify?: boolean;
    // Staff already gave back the cash or e-Transfer payments.
    offlineRefunded?: boolean;
  },
) {
  const order = await db.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { payments: true },
  });
  if (order.status === "CANCELLED" || order.status === "COMPLETED") return { cancelled: false };

  // Refund card payments first, so we never cancel without returning money.
  let refundedCents = 0;
  const refunds: {
    paymentId: string;
    method: PaymentMethod;
    amountCents: number;
    stripeRefundId: string | null;
  }[] = [];
  for (const payment of order.payments) {
    if (
      payment.method === "CARD" &&
      payment.status === "SUCCEEDED" &&
      payment.stripePaymentIntentId
    ) {
      const refund = await refundPaymentIntent(
        payment.stripePaymentIntentId,
        payment.amountCents,
        orderId,
      );
      refundedCents += payment.amountCents;
      refunds.push({
        paymentId: payment.id,
        method: "CARD",
        amountCents: payment.amountCents,
        stripeRefundId: refund.id,
      });
    }
  }
  let offlineCents = 0;
  if (options.offlineRefunded) {
    for (const payment of order.payments) {
      if (payment.method !== "CARD" && payment.status === "SUCCEEDED") {
        offlineCents += payment.amountCents;
        refunds.push({
          paymentId: payment.id,
          method: payment.method,
          amountCents: payment.amountCents,
          stripeRefundId: null,
        });
      }
    }
  }

  await db.$transaction(async (tx) => {
    await release(tx, orderId);
    await tx.payment.updateMany({
      where: { orderId, status: "PENDING" },
      data: { status: "CANCELLED" },
    });
    for (const refund of refunds) {
      await tx.payment.update({ where: { id: refund.paymentId }, data: { status: "REFUNDED" } });
      await tx.refund.create({
        data: { ...refund, orderId, reason: "Order cancelled", actorId: options.actorId ?? null },
      });
    }
    // Without offlineRefunded, cash and e-Transfer payments stay recorded as
    // received (e.g. a kept deposit) until staff refund them.
    const totalRefunded = refundedCents + offlineCents;
    await tx.order.update({
      where: { id: orderId },
      data: {
        status: "CANCELLED",
        cancelReason: options.reason,
        holdUntil: null,
        ...(totalRefunded
          ? {
              paidCents: { decrement: totalRefunded },
              paymentStatus: order.paidCents === totalRefunded ? "REFUNDED" : order.paymentStatus,
            }
          : {}),
      },
    });
    await event(tx, orderId, "cancelled", options.reason, options.actorId);
    for (const refund of refunds) {
      await event(
        tx,
        orderId,
        "refunded",
        `${refund.method} ${(refund.amountCents / 100).toFixed(2)}`,
        options.actorId,
      );
    }
  });

  refreshStock();
  if (options.notify !== false) {
    await sendOrderEmail((await loadOrder(orderId))!, "cancelled", { refundedCents });
  }
  return { cancelled: true, refundedCents };
}

// Cancels unpaid orders whose hold has run out. Run by the cron route and
// also when Stripe reports an expired Checkout session.
export async function expireOrders(now = new Date()) {
  const due = await db.order.findMany({
    where: { status: "PLACED", paymentStatus: "UNPAID", holdUntil: { lt: now } },
    select: { id: true },
  });
  for (const { id } of due) {
    await cancelOrder(id, { reason: "Not paid in time" });
  }
  return due.length;
}
