"use server";

import { refresh } from "next/cache";

import {
  addPrebuiltToCart,
  addToCart,
  removeCartBuild,
  removeCartPrebuilt,
  setLineQuantity,
} from "@/server/cart";

export type AddToCartState = { added?: number };

export async function addToCartAction(
  _prev: AddToCartState,
  formData: FormData,
): Promise<AddToCartState> {
  const productId = String(formData.get("productId") ?? "");
  const quantity = Math.max(1, Math.min(10, Number(formData.get("quantity")) || 1));
  await addToCart(productId, quantity);
  refresh();
  return { added: quantity };
}

export async function updateCartLineAction(formData: FormData) {
  const productId = String(formData.get("productId") ?? "");
  const quantity = Number(formData.get("quantity"));
  if (!productId || !Number.isInteger(quantity)) return;
  await setLineQuantity(productId, quantity);
  refresh();
}

export async function removeCartBuildAction(formData: FormData) {
  await removeCartBuild(String(formData.get("buildId") ?? ""));
  refresh();
}

export type AddPrebuiltState = { added?: boolean; error?: "unavailable" };

// A pre-built PC is unique, so it's added once, as it is.
export async function addPrebuiltAction(
  _prev: AddPrebuiltState,
  formData: FormData,
): Promise<AddPrebuiltState> {
  const added = await addPrebuiltToCart(String(formData.get("prebuiltId") ?? ""));
  refresh();
  return added ? { added: true } : { error: "unavailable" };
}

export async function removeCartPrebuiltAction(formData: FormData) {
  await removeCartPrebuilt(String(formData.get("prebuiltId") ?? ""));
  refresh();
}
