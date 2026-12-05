import type { BuildSlot, PrebuiltStatus } from "@/generated/prisma/enums";
import {
  checkBuild,
  missingForAssembly,
  type Issue,
  type ResolvedBuild,
} from "@/lib/builder/compat";
import { SLOT_CATEGORY, SLOT_MAX_QUANTITY, SLOTS } from "@/lib/builder/slots";

// Pre-built PCs (#40): one unique, already-assembled machine per listing.
// Pure rules shared by the admin, the storefront and checkout.
//
//   DRAFT ──publish──▶ AVAILABLE ──order placed──▶ RESERVED ──handed over──▶ SOLD
//     ▲                  │    ▲                       │
//     └───unpublish──────┘    └───order cancelled─────┘
//
// Its parts leave parts stock when it's published (assembled) and come back
// if it's unpublished or deleted before it sells.

export type PricedPart = { unitPriceCents: number; quantity: number };

// The price is always the sum of the parts' current prices: never typed in.
export function prebuiltPriceCents(parts: readonly PricedPart[]): number {
  return parts.reduce((sum, part) => sum + part.unitPriceCents * part.quantity, 0);
}

// Shown on the public Pre-built PCs page and buyable.
export const isForSale = (status: PrebuiltStatus) => status === "AVAILABLE";
// Its parts can be changed only before it's assembled.
export const canEditParts = (status: PrebuiltStatus) => status === "DRAFT";
export const canPublish = (status: PrebuiltStatus) => status === "DRAFT";
// Only while nobody is buying it.
export const canUnpublish = (status: PrebuiltStatus) => status === "AVAILABLE";
// One held by an order, or sold, stays for the order's records.
export const canDelete = (status: PrebuiltStatus) => status === "DRAFT" || status === "AVAILABLE";
// Its parts are out of parts stock (assembled) from publishing on.
export const partsAssembled = (status: PrebuiltStatus) => status !== "DRAFT";

export type PrebuiltPart = { slot: BuildSlot; productId: string; quantity: number };

// Units of each product the PC uses: the same drive can fill both storage
// slots.
export function partTotals(parts: readonly PrebuiltPart[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const part of parts) {
    totals.set(part.productId, (totals.get(part.productId) ?? 0) + part.quantity);
  }
  return totals;
}

// Products without enough free stock (on hand minus reserved) to assemble it.
export function stockShortages(
  parts: readonly PrebuiltPart[],
  free: ReadonlyMap<string, number>,
): string[] {
  return [...partTotals(parts)]
    .filter(([productId, quantity]) => (free.get(productId) ?? 0) < quantity)
    .map(([productId]) => productId);
}

export type PublishProblem =
  | { kind: "missing"; slots: BuildSlot[] }
  | { kind: "incompatible"; issues: Issue[] }
  | { kind: "stock"; productIds: string[] };

// What stops a draft from being assembled and listed: the same checks as
// "Have us build it" in the builder, plus enough parts in stock.
export function publishProblems(
  build: ResolvedBuild,
  parts: readonly PrebuiltPart[],
  free: ReadonlyMap<string, number>,
): PublishProblem[] {
  const problems: PublishProblem[] = [];
  const missing = missingForAssembly(build);
  if (missing.length) problems.push({ kind: "missing", slots: missing });
  const errors = checkBuild(build).filter((issue) => issue.severity === "error");
  if (errors.length) problems.push({ kind: "incompatible", issues: errors });
  const short = stockShortages(parts, free);
  if (short.length) problems.push({ kind: "stock", productIds: short });
  return problems;
}

// Reads the admin form's part choices ("slot_CPU" = product id, "qty_MEMORY"
// = 2). Each product must belong to its slot's category.
export function parsePartChoices(
  values: Record<string, string | undefined>,
  categoryOf: (productId: string) => string | undefined,
): { ok: true; parts: PrebuiltPart[] } | { ok: false; slot: BuildSlot } {
  const parts: PrebuiltPart[] = [];
  for (const slot of SLOTS) {
    const productId = values[`slot_${slot}`]?.trim();
    if (!productId) continue;
    if (categoryOf(productId) !== SLOT_CATEGORY[slot]) return { ok: false, slot };
    const quantity = Math.max(
      1,
      Math.min(SLOT_MAX_QUANTITY[slot], Math.floor(Number(values[`qty_${slot}`])) || 1),
    );
    parts.push({ slot, productId, quantity });
  }
  return { ok: true, parts };
}
