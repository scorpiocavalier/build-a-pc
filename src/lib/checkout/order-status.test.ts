import { describe, expect, it } from "vitest";

import {
  canTransition,
  hasPrebuilt,
  includesWindowsPro,
  isAssembled,
  nextStatuses,
} from "./order-status";

const pickup = { fulfilment: "PICKUP", paymentStatus: "UNPAID" } as const;

describe("order status transitions", () => {
  it("follows the lifecycle and allows cancelling until completion", () => {
    expect(nextStatuses({ ...pickup, status: "PLACED" })).toEqual(["CONFIRMED", "CANCELLED"]);
    expect(nextStatuses({ ...pickup, status: "COMPLETED", paymentStatus: "PAID" })).toEqual([]);
    expect(nextStatuses({ ...pickup, status: "CANCELLED" })).toEqual([]);
  });

  it("only sends delivery orders out for delivery", () => {
    expect(nextStatuses({ ...pickup, status: "READY", paymentStatus: "PAID" })).toEqual([
      "COMPLETED",
      "CANCELLED",
    ]);
    expect(
      nextStatuses({ fulfilment: "DELIVERY", paymentStatus: "PAID", status: "READY" }),
    ).toEqual(["OUT_FOR_DELIVERY", "COMPLETED", "CANCELLED"]);
  });

  it("won't complete an order that isn't fully paid", () => {
    expect(
      canTransition({ ...pickup, status: "READY", paymentStatus: "PARTIALLY_PAID" }, "COMPLETED"),
    ).toEqual({
      ok: false,
      reason: "Record the full payment before completing the order",
    });
  });

  it("rejects skipping steps", () => {
    expect(canTransition({ ...pickup, status: "PLACED" }, "READY").ok).toBe(false);
  });
});

describe("assembled orders", () => {
  const assembled = {
    fulfilment: "PICKUP",
    paymentStatus: "PARTIALLY_PAID",
    // No assembly fee on new orders: the build lines mark it as assembled.
    lines: [{ buildGroup: "pc1" }, { buildGroup: null }],
    depositCents: 60000,
  } as const;

  it("can't be confirmed until the deposit is in", () => {
    expect(canTransition({ ...assembled, status: "PLACED", paidCents: 0 }, "CONFIRMED")).toEqual({
      ok: false,
      reason: "Record the deposit before confirming this order",
    });
    expect(
      canTransition({ ...assembled, status: "PLACED", paidCents: 60000 }, "CONFIRMED").ok,
    ).toBe(true);
  });

  it("go through assembly before being ready; parts-only orders skip it", () => {
    expect(nextStatuses({ ...assembled, status: "CONFIRMED", paidCents: 60000 })).toEqual([
      "ASSEMBLING",
      "CANCELLED",
    ]);
    expect(nextStatuses({ ...assembled, status: "ASSEMBLING", paidCents: 60000 })).toEqual([
      "READY",
      "CANCELLED",
    ]);
    expect(nextStatuses({ ...pickup, status: "CONFIRMED" })).toEqual(["READY", "CANCELLED"]);
    expect(nextStatuses({ ...pickup, status: "CONFIRMED", lines: [{ buildGroup: null }] })).toEqual(
      ["READY", "CANCELLED"],
    );
  });
});

describe("pre-built PC orders", () => {
  // A pre-built's parts share its id as their build group.
  const prebuilt = [
    { buildGroup: "pb1", prebuiltId: "pb1" },
    { buildGroup: "pb1", prebuiltId: "pb1" },
  ];

  it("are ready now: no assembly step, no build sheet", () => {
    expect(isAssembled({ lines: prebuilt })).toBe(false);
    expect(hasPrebuilt({ lines: prebuilt })).toBe(true);
    expect(nextStatuses({ ...pickup, status: "CONFIRMED", lines: prebuilt })).toEqual([
      "READY",
      "CANCELLED",
    ]);
  });

  it("still assemble the custom PC in the same order", () => {
    const mixed = [...prebuilt, { buildGroup: "pc1", prebuiltId: null }];
    expect(isAssembled({ lines: mixed })).toBe(true);
    expect(nextStatuses({ ...pickup, status: "CONFIRMED", lines: mixed })).toEqual([
      "ASSEMBLING",
      "CANCELLED",
    ]);
  });

  it("include Windows 11 Pro like assembled PCs", () => {
    expect(includesWindowsPro({ assemblyCents: 0, lines: prebuilt })).toBe(true);
    expect(includesWindowsPro({ assemblyCents: 0, lines: [{ buildGroup: null }] })).toBe(false);
  });
});
