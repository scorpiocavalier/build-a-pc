import "server-only";

import type { BuildSlot, PrebuiltStatus, Prisma } from "@/generated/prisma/client";
import {
  checkBuild,
  estimateWattage,
  missingForAssembly,
  type Issue,
  type ResolvedBuild,
} from "@/lib/builder/compat";
import { SLOTS } from "@/lib/builder/slots";
import type { LocalizedText } from "@/lib/localized";
import { prebuiltPriceCents } from "@/lib/prebuilt/prebuilt";
import type { SpecValues } from "@/lib/specs/types";
import { db } from "@/server/db";
import { publicUrl } from "@/server/storage";

// Pre-built PCs: assembled machines, one of each, sold as they are (#40).
// The rules live in src/lib/prebuilt/prebuilt.ts and the stock moves in
// src/server/prebuilt-stock.ts.

export const prebuiltInclude = {
  items: {
    include: {
      product: {
        include: {
          brand: true,
          category: true,
          images: { orderBy: { position: "asc" }, take: 1 },
        },
      },
    },
  },
  images: { orderBy: { position: "asc" } },
  order: { select: { id: true, number: true, status: true } },
} satisfies Prisma.PrebuiltPcInclude;

type PrebuiltRow = Prisma.PrebuiltPcGetPayload<{ include: typeof prebuiltInclude }>;

export type PrebuiltPartView = {
  slot: BuildSlot;
  productId: string;
  slug: string;
  sku: string;
  name: LocalizedText;
  brand: string;
  categorySlug: string;
  specs: SpecValues;
  unitPriceCents: number;
  quantity: number;
  imageUrl: string | null;
  // Archived parts are still in the PC; they just aren't sold on their own.
  active: boolean;
};

export type PrebuiltPhoto = { id: string; url: string; width: number; height: number };

export type PrebuiltView = {
  id: string;
  title: LocalizedText;
  description: LocalizedText;
  status: PrebuiltStatus;
  order: { id: string; number: number; status: string } | null;
  listedAt: Date | null;
  soldAt: Date | null;
  updatedAt: Date;
  // In builder slot order.
  parts: PrebuiltPartView[];
  // Sum of the parts' current prices.
  priceCents: number;
  photos: PrebuiltPhoto[];
  // The first photo, or the case's photo until staff add some.
  imageUrl: string | null;
  issues: Issue[];
  missing: BuildSlot[];
  wattage: number;
};

export function toPrebuiltView(row: PrebuiltRow): PrebuiltView {
  const parts: PrebuiltPartView[] = row.items
    .map((item) => ({
      slot: item.slot,
      productId: item.productId,
      slug: item.product.slug,
      sku: item.product.sku,
      name: item.product.name as LocalizedText,
      brand: item.product.brand.name,
      categorySlug: item.product.category.slug,
      specs: item.product.specs as SpecValues,
      unitPriceCents: item.product.priceCents,
      quantity: item.quantity,
      imageUrl: item.product.images[0] ? publicUrl(item.product.images[0].key) : null,
      active: item.product.status === "ACTIVE",
    }))
    .sort((a, b) => SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot));
  const resolved: ResolvedBuild = {};
  for (const part of parts) {
    resolved[part.slot] = {
      productId: part.productId,
      name: part.name.en,
      specs: part.specs,
      quantity: part.quantity,
    };
  }
  const photos = row.images.map((image) => ({
    id: image.id,
    url: publicUrl(image.key),
    width: image.width,
    height: image.height,
  }));
  return {
    id: row.id,
    title: row.title as LocalizedText,
    description: row.description as LocalizedText,
    status: row.status,
    order: row.order,
    listedAt: row.listedAt,
    soldAt: row.soldAt,
    updatedAt: row.updatedAt,
    parts,
    priceCents: prebuiltPriceCents(parts),
    photos,
    imageUrl: photos[0]?.url ?? parts.find((p) => p.slot === "CASE")?.imageUrl ?? null,
    issues: checkBuild(resolved),
    missing: missingForAssembly(resolved),
    wattage: estimateWattage(resolved),
  };
}

// The public Pre-built PCs page: only the ones for sale, newest first. Held
// and sold ones drop off the list.
export async function listPrebuiltsForSale(): Promise<PrebuiltView[]> {
  const rows = await db.prebuiltPc.findMany({
    where: { status: "AVAILABLE" },
    orderBy: [{ listedAt: "desc" }, { createdAt: "desc" }],
    include: prebuiltInclude,
  });
  return rows.map(toPrebuiltView);
}

export async function getPrebuilt(id: string): Promise<PrebuiltView | null> {
  const row = await db.prebuiltPc.findUnique({ where: { id }, include: prebuiltInclude });
  return row ? toPrebuiltView(row) : null;
}

export async function getPrebuilts(ids: string[]): Promise<PrebuiltView[]> {
  if (ids.length === 0) return [];
  const rows = await db.prebuiltPc.findMany({
    where: { id: { in: ids } },
    include: prebuiltInclude,
  });
  return rows.map(toPrebuiltView);
}

// For the sitemap: listed PCs only.
export async function listedPrebuiltPaths() {
  return db.prebuiltPc.findMany({
    where: { status: "AVAILABLE" },
    select: { id: true, updatedAt: true },
  });
}
