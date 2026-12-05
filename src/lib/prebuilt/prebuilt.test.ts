import { describe, expect, it } from "vitest";

import type { PrebuiltStatus } from "@/generated/prisma/enums";
import type { BuildPart, ResolvedBuild } from "@/lib/builder/compat";
import type { SpecValues } from "@/lib/specs/types";

import {
  canDelete,
  canEditParts,
  canPublish,
  canUnpublish,
  isForSale,
  parsePartChoices,
  partTotals,
  partsAssembled,
  prebuiltPriceCents,
  publishProblems,
  stockShortages,
} from "./prebuilt";

describe("prebuiltPriceCents", () => {
  it("is the sum of the parts' current prices", () => {
    expect(
      prebuiltPriceCents([
        { unitPriceCents: 50_000, quantity: 1 },
        { unitPriceCents: 12_999, quantity: 2 },
      ]),
    ).toBe(75_998);
  });

  it("is zero without parts", () => {
    expect(prebuiltPriceCents([])).toBe(0);
  });
});

describe("status rules", () => {
  const all: PrebuiltStatus[] = ["DRAFT", "AVAILABLE", "RESERVED", "SOLD"];
  const where = (rule: (s: PrebuiltStatus) => boolean) => all.filter(rule);

  it("sells only available PCs", () => {
    expect(where(isForSale)).toEqual(["AVAILABLE"]);
  });
  it("changes parts and publishes only drafts", () => {
    expect(where(canEditParts)).toEqual(["DRAFT"]);
    expect(where(canPublish)).toEqual(["DRAFT"]);
  });
  it("unpublishes only listed PCs nobody is buying", () => {
    expect(where(canUnpublish)).toEqual(["AVAILABLE"]);
  });
  it("keeps PCs held by or sold in an order", () => {
    expect(where(canDelete)).toEqual(["DRAFT", "AVAILABLE"]);
  });
  it("treats the parts as out of parts stock from assembly on", () => {
    expect(where(partsAssembled)).toEqual(["AVAILABLE", "RESERVED", "SOLD"]);
  });
});

describe("stock", () => {
  const parts = [
    { slot: "CPU" as const, productId: "cpu", quantity: 1 },
    { slot: "STORAGE" as const, productId: "ssd", quantity: 1 },
    { slot: "STORAGE_2" as const, productId: "ssd", quantity: 2 },
  ];

  it("adds up a product used in more than one slot", () => {
    expect(partTotals(parts)).toEqual(
      new Map([
        ["cpu", 1],
        ["ssd", 3],
      ]),
    );
  });

  it("lists products without enough free stock", () => {
    expect(
      stockShortages(
        parts,
        new Map([
          ["cpu", 1],
          ["ssd", 2],
        ]),
      ),
    ).toEqual(["ssd"]);
    expect(stockShortages(parts, new Map([["ssd", 3]]))).toEqual(["cpu"]);
    expect(
      stockShortages(
        parts,
        new Map([
          ["cpu", 4],
          ["ssd", 3],
        ]),
      ),
    ).toEqual([]);
  });
});

describe("publishProblems", () => {
  const part = (productId: string, specs: SpecValues): BuildPart => ({
    productId,
    name: productId,
    specs,
    quantity: 1,
  });
  const cpu = part("cpu", {
    socket: "AM5",
    tdpW: 65,
    integratedGraphics: true,
    includesCooler: true,
    memoryTypes: ["DDR5"],
  });
  const board = part("board", {
    socket: "AM5",
    formFactor: "ATX",
    memoryType: "DDR5",
    memorySlots: 4,
    maxMemoryGb: 192,
    m2Slots: 3,
    sataPorts: 4,
  });
  const partial: ResolvedBuild = { CPU: cpu, MOTHERBOARD: board };
  const inStock = new Map([
    ["cpu", 5],
    ["board", 5],
  ]);
  const chosen = [
    { slot: "CPU" as const, productId: "cpu", quantity: 1 },
    { slot: "MOTHERBOARD" as const, productId: "board", quantity: 1 },
  ];

  it("needs every part a PC needs, like the builder's assembly check", () => {
    const [missing] = publishProblems(partial, chosen, inStock);
    expect(missing.kind).toBe("missing");
    expect(missing.kind === "missing" && missing.slots).toEqual(
      expect.arrayContaining(["MEMORY", "STORAGE", "CASE", "PSU"]),
    );
  });

  it("flags incompatible parts", () => {
    const intelBoard = part("board", { ...board.specs, socket: "LGA1851" });
    const problems = publishProblems({ CPU: cpu, MOTHERBOARD: intelBoard }, chosen, inStock);
    expect(problems.find((p) => p.kind === "incompatible")).toMatchObject({
      issues: [{ rule: "cpuSocket", severity: "error" }],
    });
  });

  it("flags parts that aren't in stock", () => {
    const problems = publishProblems(partial, chosen, new Map([["cpu", 1]]));
    expect(problems).toContainEqual({ kind: "stock", productIds: ["board"] });
  });
});

describe("parsePartChoices", () => {
  const categories: Record<string, string> = { c1: "cpu", m1: "memory", s1: "storage" };
  const categoryOf = (id: string) => categories[id];

  it("reads one part per slot, with quantities clamped to the slot's maximum", () => {
    expect(
      parsePartChoices(
        { slot_CPU: "c1", qty_CPU: "3", slot_MEMORY: "m1", qty_MEMORY: "2", slot_GPU: "" },
        categoryOf,
      ),
    ).toEqual({
      ok: true,
      parts: [
        { slot: "CPU", productId: "c1", quantity: 1 },
        { slot: "MEMORY", productId: "m1", quantity: 2 },
      ],
    });
  });

  it("rejects a product from the wrong category", () => {
    expect(parsePartChoices({ slot_CPU: "m1" }, categoryOf)).toEqual({ ok: false, slot: "CPU" });
  });

  it("lets the same drive fill both storage slots", () => {
    const parsed = parsePartChoices({ slot_STORAGE: "s1", slot_STORAGE_2: "s1" }, categoryOf);
    expect(parsed.ok && parsed.parts.map((p) => p.slot)).toEqual(["STORAGE", "STORAGE_2"]);
  });
});
