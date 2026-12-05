import type { PaymentMethod } from "@/generated/prisma/enums";

// Which payment methods an order may use (docs/PLAN.md §6). Values come from
// admin settings so the owner can change them without a deploy.

export type PaymentRuleSettings = {
  cardEnabled: boolean;
  // Cash is only offered below this total (strictly less than).
  cashMaxCents: number;
  depositPercent: number;
};

export function allowedPaymentMethods(
  totalCents: number,
  settings: PaymentRuleSettings,
): PaymentMethod[] {
  const methods: PaymentMethod[] = [];
  if (settings.cardEnabled) methods.push("CARD");
  methods.push("ETRANSFER");
  if (totalCents < settings.cashMaxCents) methods.push("CASH");
  return methods;
}

// Deposit required before assembly starts. Orders with nothing to assemble
// need none (they're paid in full). Pre-built PCs are ready now, so when an
// order also has a PC to assemble, the pre-builts' share is due in full and
// the deposit percentage applies to the rest.
export function depositFor(
  totalCents: number,
  hasAssembly: boolean,
  settings: Pick<PaymentRuleSettings, "depositPercent">,
  paidInFullCents = 0,
): number {
  if (!hasAssembly) return 0;
  const inFull = Math.min(Math.max(paidInFullCents, 0), totalCents);
  return inFull + Math.ceil(((totalCents - inFull) * settings.depositPercent) / 100);
}

// The part of an order's total that belongs to some of its goods: their
// subtotal plus their share of the tax. Delivery stays with the rest.
export function shareOfTotalCents(
  goodsCents: number,
  quote: { subtotalCents: number; deliveryCents: number; totalCents: number },
): number {
  const taxable = quote.subtotalCents + quote.deliveryCents;
  if (goodsCents <= 0 || taxable <= 0) return 0;
  return Math.round((goodsCents * quote.totalCents) / taxable);
}

export function paymentStatusFor(paidCents: number, totalCents: number) {
  if (paidCents <= 0) return "UNPAID" as const;
  if (paidCents < totalCents) return "PARTIALLY_PAID" as const;
  return "PAID" as const;
}
