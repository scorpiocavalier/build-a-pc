import "server-only";

import type { BuildSlot, Prisma } from "@/generated/prisma/client";
import { SLOT_CATEGORY, SLOTS } from "@/lib/builder/slots";
import type { LocalizedText } from "@/lib/localized";
import {
  canDelete,
  canEditParts,
  canUnpublish,
  parsePartChoices,
  type PrebuiltPart,
} from "@/lib/prebuilt/prebuilt";
import { DEFAULT_LOCATION } from "@/lib/store-config";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import {
  assemblePrebuilt,
  disassemblePrebuilt,
  PrebuiltPublishError,
  PrebuiltStatusError,
} from "@/server/prebuilt-stock";
import { prebuiltInclude, toPrebuiltView, type PrebuiltView } from "@/server/prebuilts";
import { requireAdmin } from "@/server/require-admin";

// Admin → Pre-built PCs: create, edit, publish (assemble), unpublish (take
// apart), duplicate and delete. Each function checks admin access itself.

export async function listAdminPrebuilts(): Promise<PrebuiltView[]> {
  await requireAdmin();
  const rows = await db.prebuiltPc.findMany({
    orderBy: [{ updatedAt: "desc" }],
    include: prebuiltInclude,
  });
  const order = ["DRAFT", "AVAILABLE", "RESERVED", "SOLD"];
  return rows.map(toPrebuiltView).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
}

export async function getAdminPrebuilt(id: string): Promise<PrebuiltView | null> {
  await requireAdmin();
  const row = await db.prebuiltPc.findUnique({ where: { id }, include: prebuiltInclude });
  return row ? toPrebuiltView(row) : null;
}

export type PartOption = { id: string; label: string };

// The parts staff can pick for each slot: active products, with price and
// free stock, plus whatever the PC already has (even if archived since).
export async function partOptions(
  current: readonly { productId: string }[] = [],
): Promise<Record<BuildSlot, PartOption[]>> {
  await requireAdmin();
  const categories = [...new Set(Object.values(SLOT_CATEGORY))];
  const products = await db.product.findMany({
    where: {
      category: { slug: { in: categories } },
      OR: [{ status: "ACTIVE" }, { id: { in: current.map((c) => c.productId) } }],
    },
    orderBy: [{ priceCents: "asc" }],
    select: {
      id: true,
      sku: true,
      name: true,
      priceCents: true,
      brand: { select: { name: true } },
      category: { select: { slug: true } },
      inventory: {
        where: { location: { code: DEFAULT_LOCATION } },
        select: { onHand: true, reserved: true },
      },
    },
  });
  const options = Object.fromEntries(SLOTS.map((slot) => [slot, [] as PartOption[]])) as Record<
    BuildSlot,
    PartOption[]
  >;
  for (const product of products) {
    const stock = product.inventory[0];
    const free = stock ? Math.max(0, stock.onHand - stock.reserved) : 0;
    const label = `${product.brand.name} ${(product.name as LocalizedText).en} (${product.sku}) · $${(
      product.priceCents / 100
    ).toFixed(2)} · ${free} free`;
    for (const slot of SLOTS) {
      if (SLOT_CATEGORY[slot] === product.category.slug)
        options[slot].push({ id: product.id, label });
    }
  }
  return options;
}

export type PrebuiltInput = {
  title: LocalizedText;
  description: LocalizedText;
  parts: PrebuiltPart[];
};

export type PrebuiltResult = { ok: true; id: string } | { ok: false; error: string };

const str = (raw: Record<string, string>, key: string) => (raw[key] ?? "").trim();

// Reads the admin form. Part choices are checked against each slot's category.
export async function parsePrebuiltForm(
  raw: Record<string, string>,
): Promise<{ ok: true; input: PrebuiltInput } | { ok: false; error: string }> {
  const title = { en: str(raw, "title_en"), fr: str(raw, "title_fr") };
  const description = { en: str(raw, "description_en"), fr: str(raw, "description_fr") };
  if (!title.en || !title.fr)
    return { ok: false, error: "Give the PC a name in English and French." };
  const ids = SLOTS.map((slot) => str(raw, `slot_${slot}`)).filter(Boolean);
  const products = await db.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, category: { select: { slug: true } } },
  });
  const categoryOf = new Map(products.map((p) => [p.id, p.category.slug]));
  const parsed = parsePartChoices(raw, (id) => categoryOf.get(id));
  if (!parsed.ok) return { ok: false, error: `Pick a valid part for ${parsed.slot}.` };
  return { ok: true, input: { title, description, parts: parsed.parts } };
}

export async function createPrebuilt(input: PrebuiltInput): Promise<PrebuiltResult> {
  const user = await requireAdmin();
  const prebuilt = await db.prebuiltPc.create({
    data: {
      title: input.title,
      description: input.description,
      items: { create: input.parts },
    },
  });
  await audit({
    actorId: user.id,
    action: "prebuilt.create",
    entity: "prebuilt",
    entityId: prebuilt.id,
    summary: `Created pre-built PC "${input.title.en}" (draft)`,
  });
  return { ok: true, id: prebuilt.id };
}

// Text can change at any time; parts only while it's a draft (its parts are
// in parts stock and nobody has it in an order).
export async function updatePrebuilt(id: string, input: PrebuiltInput): Promise<PrebuiltResult> {
  const user = await requireAdmin();
  const result = await db.$transaction(async (tx): Promise<PrebuiltResult> => {
    const current = await tx.prebuiltPc.findUnique({ where: { id }, include: { items: true } });
    if (!current) return { ok: false, error: "Pre-built PC not found." };
    if (current.status === "SOLD") return { ok: false, error: "A sold PC can't be changed." };
    const sameParts =
      current.items.length === input.parts.length &&
      input.parts.every((p) =>
        current.items.some(
          (i) => i.slot === p.slot && i.productId === p.productId && i.quantity === p.quantity,
        ),
      );
    if (!sameParts && !canEditParts(current.status)) {
      return { ok: false, error: "Unpublish it before changing its parts." };
    }
    await tx.prebuiltPc.update({
      where: { id },
      data: { title: input.title, description: input.description },
    });
    if (!sameParts) {
      await tx.prebuiltItem.deleteMany({ where: { prebuiltId: id } });
      await tx.prebuiltItem.createMany({
        data: input.parts.map((part) => ({ ...part, prebuiltId: id })),
      });
    }
    return { ok: true, id };
  });
  if (result.ok) {
    await audit({
      actorId: user.id,
      action: "prebuilt.update",
      entity: "prebuilt",
      entityId: id,
      summary: `Edited pre-built PC "${input.title.en}"`,
    });
  }
  return result;
}

const titleOf = (title: Prisma.JsonValue) => (title as LocalizedText).en;

function publishErrorMessage(error: PrebuiltPublishError, names: Map<string, string>): string {
  return error.problems
    .map((problem) => {
      if (problem.kind === "missing") return `Missing parts: ${problem.slots.join(", ")}.`;
      if (problem.kind === "incompatible") {
        return `Parts that don't work together (${problem.issues.map((i) => i.rule).join(", ")}): see the compatibility check.`;
      }
      return `Not enough free stock to build it: ${problem.productIds.map((id) => names.get(id) ?? id).join(", ")}.`;
    })
    .join(" ");
}

// DRAFT → AVAILABLE: staff have assembled it, so its parts leave parts stock.
export async function publishPrebuilt(id: string): Promise<PrebuiltResult> {
  const user = await requireAdmin();
  try {
    await db.$transaction(async (tx) => {
      await assemblePrebuilt(tx, id, user.id);
      const prebuilt = await tx.prebuiltPc.findUniqueOrThrow({ where: { id } });
      await audit(
        {
          actorId: user.id,
          action: "prebuilt.publish",
          entity: "prebuilt",
          entityId: id,
          summary: `Published pre-built PC "${titleOf(prebuilt.title)}": its parts left parts stock`,
        },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof PrebuiltPublishError) {
      const products = await db.product.findMany({
        where: { prebuiltItems: { some: { prebuiltId: id } } },
        select: { id: true, sku: true },
      });
      return {
        ok: false,
        error: publishErrorMessage(error, new Map(products.map((p) => [p.id, p.sku]))),
      };
    }
    if (error instanceof PrebuiltStatusError) return { ok: false, error: error.message };
    throw error;
  }
  return { ok: true, id };
}

// AVAILABLE → DRAFT: taken off the store and apart; its parts go back to
// parts stock.
export async function unpublishPrebuilt(id: string): Promise<PrebuiltResult> {
  const user = await requireAdmin();
  try {
    await db.$transaction(async (tx) => {
      await disassemblePrebuilt(tx, id, user.id);
      const prebuilt = await tx.prebuiltPc.findUniqueOrThrow({ where: { id } });
      await audit(
        {
          actorId: user.id,
          action: "prebuilt.unpublish",
          entity: "prebuilt",
          entityId: id,
          summary: `Unpublished pre-built PC "${titleOf(prebuilt.title)}": its parts went back to parts stock`,
        },
        tx,
      );
    });
  } catch (error) {
    if (error instanceof PrebuiltStatusError) return { ok: false, error: error.message };
    throw error;
  }
  return { ok: true, id };
}

// A new draft with the same name, description and parts, to sell another
// identical PC. Photos aren't copied: they show one particular machine.
export async function duplicatePrebuilt(id: string): Promise<PrebuiltResult> {
  const user = await requireAdmin();
  const source = await db.prebuiltPc.findUnique({ where: { id }, include: { items: true } });
  if (!source) return { ok: false, error: "Pre-built PC not found." };
  const copy = await db.prebuiltPc.create({
    data: {
      title: source.title as Prisma.InputJsonValue,
      description: source.description as Prisma.InputJsonValue,
      items: {
        create: source.items.map(({ slot, productId, quantity }) => ({
          slot,
          productId,
          quantity,
        })),
      },
    },
  });
  await audit({
    actorId: user.id,
    action: "prebuilt.duplicate",
    entity: "prebuilt",
    entityId: copy.id,
    summary: `Duplicated pre-built PC "${titleOf(source.title)}" as a new draft`,
  });
  return { ok: true, id: copy.id };
}

// Deletes a draft, or a listed PC nobody is buying after putting its parts
// back. One that was ever in an order stays for that order's records.
export async function deletePrebuilt(
  id: string,
): Promise<{ ok: true; imageKeys: string[] } | { ok: false; error: string }> {
  const user = await requireAdmin();
  try {
    return await db.$transaction(async (tx) => {
      const prebuilt = await tx.prebuiltPc.findUnique({
        where: { id },
        include: { images: true, _count: { select: { orderLines: true } } },
      });
      if (!prebuilt) return { ok: false as const, error: "Pre-built PC not found." };
      if (!canDelete(prebuilt.status)) {
        return { ok: false as const, error: "It's in an order, so it can't be deleted." };
      }
      if (prebuilt._count.orderLines > 0) {
        return {
          ok: false as const,
          error: "It was in an order before, so it's kept for that order. Unpublish it instead.",
        };
      }
      if (canUnpublish(prebuilt.status)) await disassemblePrebuilt(tx, id, user.id);
      await tx.prebuiltPc.delete({ where: { id } });
      await audit(
        {
          actorId: user.id,
          action: "prebuilt.delete",
          entity: "prebuilt",
          entityId: id,
          summary: `Deleted pre-built PC "${titleOf(prebuilt.title)}"${
            prebuilt.status === "AVAILABLE" ? ": its parts went back to parts stock" : ""
          }`,
        },
        tx,
      );
      return { ok: true as const, imageKeys: prebuilt.images.map((i) => i.key) };
    });
  } catch (error) {
    if (error instanceof PrebuiltStatusError) return { ok: false, error: error.message };
    throw error;
  }
}
