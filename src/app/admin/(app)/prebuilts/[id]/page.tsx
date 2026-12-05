import { Trash2 } from "lucide-react";
import { createTranslator } from "next-intl";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Button } from "@/components/ui/button";
import { formatOrderNumber } from "@/lib/checkout/order-number";
import { formatMoney } from "@/lib/money";
import { canDelete, canEditParts, canPublish, canUnpublish } from "@/lib/prebuilt/prebuilt";
import { getAdminPrebuilt, partOptions } from "@/server/admin/prebuilts";
import { requireAdmin } from "@/server/require-admin";

import en from "../../../../../../messages/en.json";
import { ImageUpload } from "../../products/image-upload";
import { SettingsForm } from "../../settings/settings-forms";
import { ActionButton } from "../action-button";
import {
  deletePrebuiltAction,
  deletePrebuiltImage,
  duplicatePrebuiltAction,
  publishPrebuiltAction,
  savePrebuiltAction,
  unpublishPrebuiltAction,
  uploadPrebuiltImage,
} from "../actions";
import { PrebuiltFields, SLOT_LABEL } from "../prebuilt-fields";
import { PREBUILT_STATUS } from "../status";

export const metadata = { title: "Pre-built PC" };
// Internal pages always wait for fresh data; instant navigation isn't a goal.
export const instant = false;

// Compatibility messages, as the builder words them.
const builderT = createTranslator({ locale: "en", messages: en, namespace: "Builder" });

export default async function AdminPrebuiltPage({
  params,
  searchParams,
}: PageProps<"/admin/prebuilts/[id]">) {
  await requireAdmin();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const prebuilt = await getAdminPrebuilt(id);
  if (!prebuilt) notFound();
  const options = await partOptions(prebuilt.parts);
  const status = PREBUILT_STATUS[prebuilt.status];
  const problems = [
    ...(prebuilt.missing.length
      ? [`Missing: ${prebuilt.missing.map((slot) => SLOT_LABEL[slot]).join(", ")}.`]
      : []),
    ...prebuilt.issues.map(
      (issue) =>
        `${builderT(`severity.${issue.severity}`)}: ${builderT(
          `issues.${issue.rule}` as Parameters<typeof builderT>[0],
          issue.params,
        )}`,
    ),
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/admin/prebuilts" className="text-sm text-muted hover:text-foreground">
            ← Pre-built PCs
          </Link>
          <h1 className="mt-2 flex flex-wrap items-center gap-3 text-2xl font-semibold">
            {prebuilt.title.en}
            <span className={`rounded-full border px-2.5 py-0.5 text-sm ${status.style}`}>
              {status.label}
            </span>
          </h1>
          <p className="text-muted">
            <span className="font-medium text-foreground tabular-nums">
              {formatMoney(prebuilt.priceCents, "en")}
            </span>{" "}
            (sum of its parts&apos; current prices) · {prebuilt.wattage} W estimated
            {prebuilt.status !== "DRAFT" && (
              <>
                {" "}
                ·{" "}
                <a
                  href={`/en/in-stock/${prebuilt.id}`}
                  target="_blank"
                  className="text-accent underline underline-offset-2"
                >
                  view on store ↗
                </a>
              </>
            )}
          </p>
          {prebuilt.order && (
            <p className="text-sm">
              {prebuilt.status === "SOLD" ? "Sold in" : "Held by"} order{" "}
              <Link
                href={`/admin/orders/${prebuilt.order.id}`}
                className="text-accent underline underline-offset-2"
              >
                {formatOrderNumber(prebuilt.order.number)}
              </Link>
              {prebuilt.status === "RESERVED" &&
                ". It's off the store until the order is handed over (sold) or cancelled (back on sale)."}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-start gap-3">
          {canPublish(prebuilt.status) && (
            <ActionButton
              action={publishPrebuiltAction.bind(null, prebuilt.id)}
              label="Publish (assembled)"
              pendingLabel="Publishing…"
              variant="primary"
            />
          )}
          {canUnpublish(prebuilt.status) && (
            <ActionButton
              action={unpublishPrebuiltAction.bind(null, prebuilt.id)}
              label="Unpublish (parts back to stock)"
              pendingLabel="Unpublishing…"
            />
          )}
          <ActionButton
            action={duplicatePrebuiltAction.bind(null, prebuilt.id)}
            label="Duplicate"
            pendingLabel="Duplicating…"
          />
        </div>
      </div>

      {query.duplicated && (
        <p role="status" className="rounded-lg border border-emerald-400/40 bg-emerald-400/10 p-3">
          This is a new draft copy. Add photos of this PC, then publish it once it&apos;s assembled.
        </p>
      )}

      <section className="flex flex-col gap-2 rounded-lg border bg-surface/60 p-5">
        <h2 className="font-semibold">Compatibility</h2>
        {problems.length ? (
          <ul className="flex list-inside list-disc flex-col gap-1 text-sm">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-emerald-300">{builderT("noIssues")}</p>
        )}
        {canPublish(prebuilt.status) && (
          <p className="text-xs text-muted">
            Publishing needs every part, no problems, and enough free stock for each part.
          </p>
        )}
      </section>

      <section className="rounded-lg border bg-surface/60 p-5">
        <SettingsForm action={savePrebuiltAction.bind(null, prebuilt.id)}>
          <PrebuiltFields
            title={prebuilt.title}
            description={prebuilt.description}
            parts={prebuilt.parts}
            options={options}
            partsLocked={!canEditParts(prebuilt.status)}
          />
        </SettingsForm>
      </section>

      <section className="flex flex-col gap-4 rounded-lg border bg-surface/60 p-5">
        <h2 className="font-semibold">Photos</h2>
        {prebuilt.photos.length > 0 ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {prebuilt.photos.map((photo, i) => (
              <li key={photo.id} className="flex flex-col gap-2">
                <div className="relative overflow-hidden rounded-md border">
                  <Image
                    src={photo.url}
                    alt={`Photo ${i + 1}`}
                    width={photo.width}
                    height={photo.height}
                    sizes="160px"
                    className="aspect-square object-cover"
                  />
                </div>
                <form action={deletePrebuiltImage.bind(null, photo.id)}>
                  <Button variant="ghost" size="sm" aria-label="Delete photo" title="Delete photo">
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">
            No photos yet. The store shows the case&apos;s photo until you add real ones.
          </p>
        )}
        <ImageUpload upload={uploadPrebuiltImage.bind(null, prebuilt.id)} />
      </section>

      {canDelete(prebuilt.status) && (
        <section className="flex flex-col gap-3 rounded-lg border border-red-400/40 p-5">
          <h2 className="font-semibold">Delete</h2>
          <ActionButton
            action={deletePrebuiltAction.bind(null, prebuilt.id)}
            label="Delete pre-built PC"
            pendingLabel="Deleting…"
            variant="danger"
          >
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="confirm" required />
              {prebuilt.status === "AVAILABLE"
                ? "Delete it for good. Its parts go back to parts stock."
                : "Delete this draft for good."}
            </label>
          </ActionButton>
        </section>
      )}
    </div>
  );
}
