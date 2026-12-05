import type { Fulfilment, OrderStatus, PaymentStatus } from "@/generated/prisma/enums";

// Allowed order status changes (docs/PLAN.md §5). Cancelling releases the
// stock reservation; completing deducts it. Orders with an assembled PC go
// through ASSEMBLING; parts-only orders skip it.

const NEXT: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["ASSEMBLING", "READY", "CANCELLED"],
  ASSEMBLING: ["READY", "CANCELLED"],
  READY: ["OUT_FOR_DELIVERY", "COMPLETED", "CANCELLED"],
  OUT_FOR_DELIVERY: ["COMPLETED", "READY", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export type OrderForTransition = {
  status: OrderStatus;
  fulfilment: Fulfilment;
  paymentStatus: PaymentStatus;
  // Lines with a build group belong to a PC: one we assemble for the order,
  // or a pre-built (prebuiltId set) that's already assembled.
  lines?: readonly OrderLineKind[];
  depositCents?: number;
  paidCents?: number;
};

export type OrderLineKind = { buildGroup: string | null; prebuiltId?: string | null };

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

// Whether the order includes a PC we still have to assemble. Older orders
// also carry an assembly fee, but new ones don't, so the build lines are what
// count. Pre-built PCs are ready now, so they don't count.
export function isAssembled(order: { lines?: readonly OrderLineKind[] }): boolean {
  return (order.lines ?? []).some((line) => line.buildGroup !== null && !line.prebuiltId);
}

// Whether the order includes a pre-built PC (already assembled, ready now).
export function hasPrebuilt(order: { lines?: readonly OrderLineKind[] }): boolean {
  return (order.lines ?? []).some((line) => !!line.prebuiltId);
}

// Orders placed since assembly became free include Windows 11 Pro with each
// PC, assembled to order or pre-built. Older ones were charged a fee and
// list the licence they got.
export function includesWindowsPro(order: {
  assemblyCents: number;
  lines: readonly OrderLineKind[];
}): boolean {
  return order.lines.some((line) => line.buildGroup !== null) && order.assemblyCents === 0;
}

export function canTransition(order: OrderForTransition, to: OrderStatus): TransitionCheck {
  if (!NEXT[order.status].includes(to)) {
    return { ok: false, reason: `Can't go from ${order.status} to ${to}` };
  }
  const assembled = isAssembled(order);
  if (to === "CONFIRMED" && (order.paidCents ?? 0) < (order.depositCents ?? 0)) {
    return { ok: false, reason: "Record the deposit before confirming this order" };
  }
  if (to === "ASSEMBLING" && !assembled) {
    return { ok: false, reason: "Only orders with an assembled PC are assembled" };
  }
  if (to === "READY" && order.status === "CONFIRMED" && assembled) {
    return { ok: false, reason: "Start assembly before marking the order ready" };
  }
  if (to === "OUT_FOR_DELIVERY" && order.fulfilment !== "DELIVERY") {
    return { ok: false, reason: "Only delivery orders go out for delivery" };
  }
  if (to === "COMPLETED" && order.paymentStatus !== "PAID") {
    return { ok: false, reason: "Record the full payment before completing the order" };
  }
  return { ok: true };
}

export function nextStatuses(order: OrderForTransition): OrderStatus[] {
  return NEXT[order.status].filter((to) => canTransition(order, to).ok);
}
