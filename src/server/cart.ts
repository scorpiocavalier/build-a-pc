import "server-only";

import { randomBytes } from "node:crypto";

import { cookies } from "next/headers";

import type { BuildSlot, Prisma } from "@/generated/prisma/client";
import { SLOTS } from "@/lib/builder/slots";
import { DEFAULT_LOCATION } from "@/lib/store-config";
import type { LocalizedText } from "@/lib/localized";
import { db } from "@/server/db";
import { getPrebuilts } from "@/server/prebuilts";
import { publicUrl } from "@/server/storage";

// The cart lives in the database; the browser only holds a random token in an
// httpOnly cookie. Carts are per-browser until accounts arrive (Phase 4).

export const CART_COOKIE = "atg_cart";
export const MAX_LINE_QUANTITY = 10;

export type CartLineView = {
  productId: string;
  slug: string;
  sku: string;
  name: LocalizedText;
  brand: string;
  categorySlug: string;
  unitPriceCents: number;
  quantity: number;
  imageUrl: string | null;
  // Free stock: on hand minus reserved.
  available: number;
  // Set for parts of an assembled build.
  slot?: BuildSlot;
};

// An assembled PC in the cart. Its price is its parts only: assembly and the
// Windows 11 Pro install are included at no extra charge.
export type CartBuildView = {
  id: string;
  parts: CartLineView[];
};

// A pre-built PC in the cart: one unique, already-assembled machine, bought
// as it is. Its price is its parts' current prices.
export type CartPrebuiltView = {
  // The pre-built PC's id.
  id: string;
  title: LocalizedText;
  imageUrl: string | null;
  // Still for sale. Another customer may have ordered it since it was added.
  available: boolean;
  parts: CartLineView[];
  priceCents: number;
};

const productInclude = {
  brand: true,
  category: true,
  images: { orderBy: { position: "asc" }, take: 1 },
  inventory: { where: { location: { code: DEFAULT_LOCATION } } },
} satisfies Prisma.ProductInclude;

type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

function toLineView(product: ProductRow, quantity: number, slot?: BuildSlot): CartLineView {
  const stock = product.inventory[0];
  const available = stock ? Math.max(0, stock.onHand - stock.reserved) : 0;
  return {
    productId: product.id,
    slug: product.slug,
    sku: product.sku,
    name: product.name as LocalizedText,
    brand: product.brand.name,
    categorySlug: product.category.slug,
    unitPriceCents: product.priceCents,
    quantity,
    imageUrl: product.images[0] ? publicUrl(product.images[0].key) : null,
    available,
    ...(slot ? { slot } : {}),
  };
}

async function readToken(): Promise<string | undefined> {
  return (await cookies()).get(CART_COOKIE)?.value;
}

async function ensureCart(): Promise<string> {
  const token = await readToken();
  if (token) {
    const cart = await db.cart.findUnique({ where: { token }, select: { id: true } });
    if (cart) return cart.id;
  }
  const newToken = randomBytes(24).toString("base64url");
  const cart = await db.cart.create({ data: { token: newToken } });
  (await cookies()).set(CART_COOKIE, newToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return cart.id;
}

export async function getCartLines(): Promise<CartLineView[]> {
  const token = await readToken();
  if (!token) return [];
  const cart = await db.cart.findUnique({
    where: { token },
    include: {
      lines: { orderBy: { createdAt: "asc" }, include: { product: { include: productInclude } } },
    },
  });
  if (!cart) return [];

  return cart.lines
    .filter((line) => line.product.status === "ACTIVE")
    .map(({ product, quantity }) => toLineView(product, quantity));
}

type CartBuildItem = { slot: BuildSlot; productId: string; quantity: number };

export async function getCartBuilds(): Promise<CartBuildView[]> {
  const token = await readToken();
  if (!token) return [];
  const builds = await db.cartBuild.findMany({
    where: { cart: { token } },
    orderBy: { createdAt: "asc" },
  });
  if (!builds.length) return [];

  const items = builds.flatMap((b) => b.items as CartBuildItem[]);
  const products = await db.product.findMany({
    where: { id: { in: items.map((i) => i.productId) } },
    include: productInclude,
  });
  const byId = new Map(products.map((p) => [p.id, p]));

  return builds.map((build) => {
    const parts = (build.items as CartBuildItem[])
      .filter((item) => byId.get(item.productId)?.status === "ACTIVE")
      .sort((a, b) => SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot))
      .map((item) => toLineView(byId.get(item.productId)!, item.quantity, item.slot));
    return { id: build.id, parts };
  });
}

export async function addBuildToCart(items: CartBuildItem[]) {
  const cartId = await ensureCart();
  await db.cartBuild.create({ data: { cartId, items } });
}

export async function removeCartBuild(id: string) {
  const token = await readToken();
  if (!token) return;
  await db.cartBuild.deleteMany({ where: { id, cart: { token } } });
}

export async function getCartPrebuilts(): Promise<CartPrebuiltView[]> {
  const token = await readToken();
  if (!token) return [];
  const entries = await db.cartPrebuilt.findMany({
    where: { cart: { token } },
    orderBy: { createdAt: "asc" },
    select: { prebuiltId: true },
  });
  const prebuilts = await getPrebuilts(entries.map((e) => e.prebuiltId));
  const byId = new Map(prebuilts.map((p) => [p.id, p]));
  return entries.flatMap(({ prebuiltId }) => {
    const prebuilt = byId.get(prebuiltId);
    // One taken off the store since (back to draft) isn't shown at all.
    if (!prebuilt || prebuilt.status === "DRAFT") return [];
    const available = prebuilt.status === "AVAILABLE";
    return [
      {
        id: prebuilt.id,
        title: prebuilt.title,
        imageUrl: prebuilt.imageUrl,
        available,
        priceCents: prebuilt.priceCents,
        parts: prebuilt.parts.map((part) => ({
          productId: part.productId,
          slug: part.slug,
          sku: part.sku,
          name: part.name,
          brand: part.brand,
          categorySlug: part.categorySlug,
          unitPriceCents: part.unitPriceCents,
          quantity: part.quantity,
          imageUrl: part.imageUrl,
          // The parts are already in the PC, not on the shelf.
          available: available ? part.quantity : 0,
          slot: part.slot,
        })),
      },
    ];
  });
}

// Always one: each pre-built PC is unique.
export async function addPrebuiltToCart(prebuiltId: string): Promise<boolean> {
  const prebuilt = await db.prebuiltPc.findFirst({
    where: { id: prebuiltId, status: "AVAILABLE" },
    select: { id: true },
  });
  if (!prebuilt) return false;
  const cartId = await ensureCart();
  await db.cartPrebuilt.upsert({
    where: { cartId_prebuiltId: { cartId, prebuiltId } },
    create: { cartId, prebuiltId },
    update: {},
  });
  return true;
}

export async function removeCartPrebuilt(prebuiltId: string) {
  const token = await readToken();
  if (!token) return;
  await db.cartPrebuilt.deleteMany({ where: { prebuiltId, cart: { token } } });
}

export async function getCartCount(): Promise<number> {
  const token = await readToken();
  if (!token) return 0;
  const [result, builds, prebuilts] = await Promise.all([
    db.cartLine.aggregate({
      where: { cart: { token }, product: { status: "ACTIVE" } },
      _sum: { quantity: true },
    }),
    db.cartBuild.count({ where: { cart: { token } } }),
    db.cartPrebuilt.count({ where: { cart: { token }, prebuilt: { status: { not: "DRAFT" } } } }),
  ]);
  // An assembled or pre-built PC counts as one item.
  return (result._sum.quantity ?? 0) + builds + prebuilts;
}

export async function addToCart(productId: string, quantity: number) {
  const product = await db.product.findFirst({
    where: { id: productId, status: "ACTIVE" },
    select: { id: true },
  });
  if (!product) return;
  const cartId = await ensureCart();
  const existing = await db.cartLine.findUnique({
    where: { cartId_productId: { cartId, productId } },
  });
  const next = Math.min(MAX_LINE_QUANTITY, (existing?.quantity ?? 0) + quantity);
  await db.cartLine.upsert({
    where: { cartId_productId: { cartId, productId } },
    create: { cartId, productId, quantity: next },
    update: { quantity: next },
  });
}

export async function setLineQuantity(productId: string, quantity: number) {
  const token = await readToken();
  if (!token) return;
  const cart = await db.cart.findUnique({ where: { token }, select: { id: true } });
  if (!cart) return;
  const key = { cartId_productId: { cartId: cart.id, productId } };
  if (quantity <= 0) await db.cartLine.deleteMany({ where: { cartId: cart.id, productId } });
  else
    await db.cartLine.update({
      where: key,
      data: { quantity: Math.min(quantity, MAX_LINE_QUANTITY) },
    });
}

export async function clearCart() {
  const token = await readToken();
  if (!token) return;
  await db.$transaction([
    db.cartLine.deleteMany({ where: { cart: { token } } }),
    db.cartBuild.deleteMany({ where: { cart: { token } } }),
    db.cartPrebuilt.deleteMany({ where: { cart: { token } } }),
  ]);
}

// Loose parts, assembled builds and pre-built PCs together, as checkout
// needs them.
export async function getCheckoutCart() {
  const [lines, builds, prebuilts] = await Promise.all([
    getCartLines(),
    getCartBuilds(),
    getCartPrebuilts(),
  ]);
  return { lines, builds, prebuilts };
}

export function cartIsEmpty(cart: { lines: unknown[]; builds: unknown[]; prebuilts: unknown[] }) {
  return cart.lines.length === 0 && cart.builds.length === 0 && cart.prebuilts.length === 0;
}
