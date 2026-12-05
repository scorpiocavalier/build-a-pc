import "server-only";

import sharp from "sharp";

// Photos staff upload in the admin (products and pre-built PCs).

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export type EncodedPhoto = { data: Buffer; width: number; height: number };

// Re-encodes everything: strips metadata (e.g. GPS), fixes rotation, and
// rejects files that aren't really images.
export async function encodeUploadedPhoto(
  file: FormDataEntryValue | null,
): Promise<{ ok: true; photo: EncodedPhoto } | { ok: false; error: string }> {
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Choose an image to upload." };
  }
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: "That image is larger than 4 MB." };
  try {
    const output = await sharp(Buffer.from(await file.arrayBuffer()))
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    return {
      ok: true,
      photo: { data: output.data, width: output.info.width, height: output.info.height },
    };
  } catch {
    return { ok: false, error: "That file isn't an image we can read (use JPEG, PNG or WebP)." };
  }
}
