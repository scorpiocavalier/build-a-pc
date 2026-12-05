"use server";

import { randomUUID } from "node:crypto";

import { refresh, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import {
  createPrebuilt,
  deletePrebuilt,
  duplicatePrebuilt,
  parsePrebuiltForm,
  publishPrebuilt,
  unpublishPrebuilt,
  updatePrebuilt,
} from "@/server/admin/prebuilts";
import { audit } from "@/server/audit";
import { CATALOG_TAG } from "@/server/catalog/queries";
import { db } from "@/server/db";
import { encodeUploadedPhoto } from "@/server/photo-upload";
import { requireAdmin } from "@/server/require-admin";
import { deleteObjects, putObject } from "@/server/storage";

import type { ImageUploadState } from "../products/actions";

export type PrebuiltActionState = { error?: string; saved?: boolean };

function formValues(formData: FormData): Record<string, string> {
  const raw: Record<string, string> = {};
  for (const [key, value] of formData) {
    if (typeof value === "string" && !key.startsWith("$")) raw[key] = value;
  }
  return raw;
}

// Parts stock and the store's pages change with a pre-built's status.
const refreshStore = () => updateTag(CATALOG_TAG);

export async function savePrebuiltAction(
  id: string | null,
  _prev: PrebuiltActionState,
  formData: FormData,
): Promise<PrebuiltActionState> {
  await requireAdmin();
  const parsed = await parsePrebuiltForm(formValues(formData));
  if (!parsed.ok) return { error: parsed.error };
  if (!id) {
    const created = await createPrebuilt(parsed.input);
    if (!created.ok) return { error: created.error };
    redirect(`/admin/prebuilts/${created.id}`);
  }
  const result = await updatePrebuilt(id, parsed.input);
  if (!result.ok) return { error: result.error };
  refreshStore();
  refresh();
  return { saved: true };
}

export async function publishPrebuiltAction(id: string): Promise<PrebuiltActionState> {
  const result = await publishPrebuilt(id);
  if (!result.ok) return { error: result.error };
  refreshStore();
  refresh();
  return { saved: true };
}

export async function unpublishPrebuiltAction(id: string): Promise<PrebuiltActionState> {
  const result = await unpublishPrebuilt(id);
  if (!result.ok) return { error: result.error };
  refreshStore();
  refresh();
  return { saved: true };
}

export async function duplicatePrebuiltAction(id: string): Promise<PrebuiltActionState> {
  const result = await duplicatePrebuilt(id);
  if (!result.ok) return { error: result.error };
  redirect(`/admin/prebuilts/${result.id}?duplicated=1`);
}

export async function deletePrebuiltAction(id: string): Promise<PrebuiltActionState> {
  const result = await deletePrebuilt(id);
  if (!result.ok) return { error: result.error };
  await deleteObjects(result.imageKeys).catch((error) =>
    console.error("[prebuilts] could not delete image files", result.imageKeys, error),
  );
  refreshStore();
  redirect("/admin/prebuilts?deleted=1");
}

export async function uploadPrebuiltImage(
  id: string,
  _prev: ImageUploadState,
  formData: FormData,
): Promise<ImageUploadState> {
  const user = await requireAdmin();
  const prebuilt = await db.prebuiltPc.findUnique({
    where: { id },
    select: { title: true, _count: { select: { images: true } } },
  });
  if (!prebuilt) return { error: "Pre-built PC not found." };
  const encoded = await encodeUploadedPhoto(formData.get("image"));
  if (!encoded.ok) return { error: encoded.error };

  const key = `prebuilts/${id}/${randomUUID()}.webp`;
  await putObject(key, encoded.photo.data, "image/webp");
  await db.prebuiltImage.create({
    data: {
      prebuiltId: id,
      key,
      width: encoded.photo.width,
      height: encoded.photo.height,
      position: prebuilt._count.images,
    },
  });
  await audit({
    actorId: user.id,
    action: "prebuilt.image.add",
    entity: "prebuilt",
    entityId: id,
    summary: `Added a photo to pre-built PC "${(prebuilt.title as { en: string }).en}"`,
  });
  refreshStore();
  return {};
}

export async function deletePrebuiltImage(imageId: string) {
  const user = await requireAdmin();
  const image = await db.prebuiltImage.delete({ where: { id: imageId } });
  await deleteObjects([image.key]).catch((error) =>
    console.error("[prebuilts] could not delete image file", image.key, error),
  );
  await audit({
    actorId: user.id,
    action: "prebuilt.image.delete",
    entity: "prebuilt",
    entityId: image.prebuiltId,
    summary: "Removed a pre-built PC photo",
  });
  refreshStore();
  refresh();
}
