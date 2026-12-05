import { describe, expect, it } from "vitest";

import { formatOrderNumber, parseOrderNumber } from "./order-number";
import {
  allowedPaymentMethods,
  depositFor,
  paymentStatusFor,
  shareOfTotalCents,
} from "./payment-rules";
import { deliversTo, normalizePostalCode } from "./postal";
import { computeQuote, type TaxRateInput } from "./pricing";
import { availableDates, parseWindow } from "./windows";

const ON: TaxRateInput = { province: "ON", gst: 0, pst: 0, hst: 13000, qst: 0, collect: true };
const QC: TaxRateInput = { province: "QC", gst: 5000, pst: 0, hst: 0, qst: 9975, collect: true };

describe("computeQuote", () => {
  const lines = [
    { unitPriceCents: 64999, quantity: 1 },
    { unitPriceCents: 14999, quantity: 2 },
  ];

  it("charges Ontario HST on goods and delivery", () => {
    expect(computeQuote(lines, 2500, ON)).toEqual({
      subtotalCents: 94997,
      deliveryCents: 2500,
      assemblyCents: 0,
      taxes: [{ name: "HST", rate: 13000, cents: 12675 }], // 974.97 × 13% = 126.7461
      taxCents: 12675,
      totalCents: 110172,
    });
  });

  it("charges Quebec GST and QST separately, each rounded to the cent", () => {
    const quote = computeQuote([{ unitPriceCents: 10000, quantity: 1 }], 0, QC);
    expect(quote.taxes).toEqual([
      { name: "GST", rate: 5000, cents: 500 },
      { name: "QST", rate: 9975, cents: 998 }, // 9.975 rounds up
    ]);
    expect(quote.totalCents).toBe(11498);
  });

  it("adds no assembly fee: a build costs its parts", () => {
    const quote = computeQuote([{ unitPriceCents: 100000, quantity: 1 }], 0, ON);
    expect(quote).toMatchObject({ assemblyCents: 0, taxCents: 13000, totalCents: 113000 });
  });

  it("charges no tax while collection is switched off", () => {
    const quote = computeQuote(lines, 0, { ...ON, collect: false });
    expect(quote).toMatchObject({ taxes: [], taxCents: 0, totalCents: 94997 });
  });
});

describe("payment rules", () => {
  const settings = { cardEnabled: true, cashMaxCents: 1_000_000, depositPercent: 30 };

  it("offers cash only below the cap", () => {
    expect(allowedPaymentMethods(999_999, settings)).toEqual(["CARD", "ETRANSFER", "CASH"]);
    expect(allowedPaymentMethods(1_000_000, settings)).toEqual(["CARD", "ETRANSFER"]);
  });

  it("hides card payments until Stripe is configured", () => {
    expect(allowedPaymentMethods(5000, { ...settings, cardEnabled: false })).toEqual([
      "ETRANSFER",
      "CASH",
    ]);
  });

  it("requires a deposit only for assembled builds, rounded up", () => {
    expect(depositFor(100_001, false, settings)).toBe(0);
    expect(depositFor(100_001, true, settings)).toBe(30_001);
  });

  it("charges pre-built PCs in full next to a PC to assemble", () => {
    // $1,000 pre-built + $2,000 custom PC, 13% tax: $3,390 total.
    const quote = { subtotalCents: 300_000, deliveryCents: 0, totalCents: 339_000 };
    const prebuilt = shareOfTotalCents(100_000, quote);
    expect(prebuilt).toBe(113_000);
    // The pre-built in full, plus 30% of the custom PC's $2,260.
    expect(depositFor(339_000, true, settings, prebuilt)).toBe(113_000 + 67_800);
    // A pre-built on its own: nothing to assemble, so no deposit (paid in full).
    expect(depositFor(113_000, false, settings, 113_000)).toBe(0);
    // Never more than the total.
    expect(depositFor(1000, true, settings, 5000)).toBe(1000);
  });

  it("keeps delivery out of the goods' share of the total", () => {
    const quote = { subtotalCents: 10_000, deliveryCents: 2_000, totalCents: 13_560 };
    expect(shareOfTotalCents(10_000, quote)).toBe(11_300);
    expect(shareOfTotalCents(0, quote)).toBe(0);
  });

  it("derives payment status from amounts", () => {
    expect(paymentStatusFor(0, 5000)).toBe("UNPAID");
    expect(paymentStatusFor(1500, 5000)).toBe("PARTIALLY_PAID");
    expect(paymentStatusFor(5000, 5000)).toBe("PAID");
  });
});

describe("postal codes", () => {
  it("normalises valid codes and rejects invalid ones", () => {
    expect(normalizePostalCode(" m5v3l9 ")).toBe("M5V 3L9");
    expect(normalizePostalCode("H2X 1Y4")).toBe("H2X 1Y4");
    expect(normalizePostalCode("12345")).toBeNull();
    expect(normalizePostalCode("D1A 1A1")).toBeNull();
  });

  it("delivers where a prefix starts the postal code", () => {
    const prefixes = ["M", "l4 "];
    expect(deliversTo("M4C 1A1", prefixes)).toBe(true);
    expect(deliversTo("L4B 1A1", prefixes)).toBe(true);
    expect(deliversTo("K1A 0B1", prefixes)).toBe(false);
    expect(deliversTo("M4C 1A1", [])).toBe(false);
    expect(deliversTo("M4C 1A1", [""])).toBe(false);
  });
});

describe("pickup and delivery windows", () => {
  // Friday 2026-10-30, 23:30 in Toronto (03:30 UTC Saturday).
  const now = new Date("2026-10-31T03:30:00Z");

  it("starts tomorrow in store time and skips Sundays", () => {
    const dates = availableDates(now);
    expect(dates[0]).toBe("2026-10-31");
    expect(dates).not.toContain("2026-11-01"); // Sunday
    expect(dates).toHaveLength(12);
  });

  it("accepts only offered dates and known slots", () => {
    expect(parseWindow("2026-11-02", "evening", now)).toEqual({
      date: "2026-11-02",
      slot: "evening",
    });
    expect(parseWindow("2026-11-01", "evening", now)).toBeNull();
    expect(parseWindow("2026-11-02", "midnight", now)).toBeNull();
    expect(parseWindow("2026-10-30", "morning", now)).toBeNull();
  });
});

describe("order numbers", () => {
  it("formats and parses", () => {
    expect(formatOrderNumber(42)).toBe("ATG-10042");
    expect(parseOrderNumber("atg-10042")).toBe(42);
    expect(parseOrderNumber("10042")).toBe(42);
    expect(parseOrderNumber("ATG-500")).toBeNull();
  });
});
