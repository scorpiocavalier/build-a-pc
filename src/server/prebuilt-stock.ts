import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { ResolvedBuild } from "@/lib/builder/compat";
import type { LocalizedText } from "@/lib/localized";
import { partTotals, publishProblems, type PublishProblem } from "@/lib/prebuilt/prebuilt";
import type { SpecValues } from "@/lib/specs/types";
import { DEFAULT_LOCATION } from "@/lib/store-config";
import { averageCost, receiveUnits } from "@/server/inventory-cost";

// Moves a pre-built PC's parts out of parts stock when staff publish it
// (they've assembled it) and back in when they unpublish or delete it before
// it sells. Shared by the admin and the seed script, so it takes the database
// client as an argument instead of importing the server-only one.

type Tx = Prisma.TransactionClient;

export class PrebuiltPublishError extends Error {
  constructor(readonly problems: PublishProblem[]) {
    super("This pre-built PC can't be published");
  }
}

export class PrebuiltStatusError extends Error {}

async function storeId(tx: Tx) {
  return (await tx.location.findUniqueOrThrow({ where: { code: DEFAULT_LOCATION } })).id;
}

const note = (title: unknown) => `Pre-built PC “${(title as LocalizedText).en}”`;

// DRAFT → AVAILABLE. Checks the parts like the builder's "Have us build it",
// takes them out of free stock and records an ASSEMBLY movement for each.
export async function assemblePrebuilt(tx: Tx, id: string, actorId: string | null = null) {
  const prebuilt = await tx.prebuiltPc.findUniqueOrThrow({
    where: { id },
    include: { items: { include: { product: { select: { name: true, specs: true } } } } },
  });
  if (prebuilt.status !== "DRAFT") throw new PrebuiltStatusError("Only drafts can be published");
  const locationId = await storeId(tx);

  const build: ResolvedBuild = {};
  for (const item of prebuilt.items) {
    build[item.slot] = {
      productId: item.productId,
      name: (item.product.name as LocalizedText).en,
      specs: item.product.specs as SpecValues,
      quantity: item.quantity,
    };
  }
  const totals = partTotals(prebuilt.items);
  const stock = await tx.inventory.findMany({
    where: { locationId, productId: { in: [...totals.keys()] } },
  });
  const free = new Map(stock.map((s) => [s.productId, s.onHand - s.reserved]));
  const problems = publishProblems(build, prebuilt.items, free);
  if (problems.length) throw new PrebuiltPublishError(problems);

  for (const [productId, quantity] of totals) {
    // Guarded like an order reservation: never below what's reserved.
    const taken = await tx.$executeRaw`
      UPDATE "Inventory" SET "onHand" = "onHand" - ${quantity}
      WHERE "productId" = ${productId} AND "locationId" = ${locationId}
        AND "onHand" - reserved >= ${quantity}`;
    if (taken !== 1) throw new PrebuiltPublishError([{ kind: "stock", productIds: [productId] }]);
    const unitCostCents = await averageCost(tx, productId, locationId);
    await tx.inventoryMovement.create({
      data: {
        productId,
        locationId,
        delta: -quantity,
        reason: "ASSEMBLY",
        unitCostCents,
        note: note(prebuilt.title),
        actorId,
      },
    });
    // What the parts cost, for profit when the PC sells.
    await tx.prebuiltItem.updateMany({
      where: { prebuiltId: id, productId },
      data: { unitCostCents },
    });
  }

  const updated = await tx.prebuiltPc.updateMany({
    where: { id, status: "DRAFT" },
    data: { status: "AVAILABLE", listedAt: new Date() },
  });
  if (updated.count !== 1) throw new PrebuiltStatusError("Only drafts can be published");
}

// Puts an assembled, unsold PC's parts back into parts stock, at the cost
// they left at. The caller then makes it a draft again or deletes it.
export async function disassemblePrebuilt(tx: Tx, id: string, actorId: string | null = null) {
  const prebuilt = await tx.prebuiltPc.findUniqueOrThrow({
    where: { id },
    include: { items: true },
  });
  // Guard against an order taking it at the same moment.
  const updated = await tx.prebuiltPc.updateMany({
    where: { id, status: "AVAILABLE" },
    data: { status: "DRAFT", listedAt: null },
  });
  if (updated.count !== 1) {
    throw new PrebuiltStatusError("Only listed PCs nobody is buying can be taken apart");
  }
  const locationId = await storeId(tx);
  for (const item of prebuilt.items) {
    await receiveUnits(tx, {
      productId: item.productId,
      locationId,
      quantity: item.quantity,
      unitCostCents: item.unitCostCents,
    });
    await tx.inventoryMovement.create({
      data: {
        productId: item.productId,
        locationId,
        delta: item.quantity,
        reason: "ASSEMBLY",
        unitCostCents: item.unitCostCents,
        note: `${note(prebuilt.title)} taken apart`,
        actorId,
      },
    });
  }
  await tx.prebuiltItem.updateMany({ where: { prebuiltId: id }, data: { unitCostCents: null } });
}

// For the seed script, which runs outside a transaction.
export async function publishPrebuilt(client: PrismaClient, id: string) {
  await client.$transaction((tx) => assemblePrebuilt(tx, id));
}
