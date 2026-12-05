import { PackageCheck, Zap } from "lucide-react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Image from "next/image";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { AddPrebuiltToCart } from "@/components/cart/add-prebuilt";
import { WindowsIncluded } from "@/components/cart/windows-included";
import { CategoryIcon } from "@/components/catalog/category-icon";
import { Link } from "@/i18n/navigation";
import { localize } from "@/lib/localized";
import { formatMoney } from "@/lib/money";
import { isForSale } from "@/lib/prebuilt/prebuilt";
import { getPrebuilt, type PrebuiltView } from "@/server/prebuilts";
import { localeAlternates } from "@/server/seo";

type Props = PageProps<"/[locale]/in-stock/[id]">;

// Drafts aren't public. Held and sold PCs keep their page (old links), marked
// as such, but only ones for sale are indexed.
async function load(id: string): Promise<PrebuiltView | null> {
  const prebuilt = await getPrebuilt(id);
  return prebuilt && prebuilt.status !== "DRAFT" ? prebuilt : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const [prebuilt, locale] = await Promise.all([load(id), getLocale()]);
  if (!prebuilt) return {};
  return {
    title: localize(prebuilt.title, locale),
    description: localize(prebuilt.description, locale) || undefined,
    openGraph: prebuilt.imageUrl ? { images: [prebuilt.imageUrl] } : undefined,
    alternates: await localeAlternates(`/in-stock/${prebuilt.id}`),
    robots: isForSale(prebuilt.status) ? undefined : { index: false },
  };
}

export default function PrebuiltPage({ params }: Props) {
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10">
      <Suspense
        fallback={
          <div aria-hidden="true" className="h-[32rem] animate-pulse rounded-lg bg-surface" />
        }
      >
        <PrebuiltContent params={params} />
      </Suspense>
    </div>
  );
}

async function PrebuiltContent({ params }: Pick<Props, "params">) {
  const { id } = await params;
  const [prebuilt, t, builder, catalog, locale] = await Promise.all([
    load(id),
    getTranslations("Prebuilt"),
    getTranslations("Builder"),
    getTranslations("Catalog"),
    getLocale(),
  ]);
  if (!prebuilt) notFound();

  const title = localize(prebuilt.title, locale);
  const description = localize(prebuilt.description, locale);
  const forSale = isForSale(prebuilt.status);
  const [main, ...more] = prebuilt.photos;

  return (
    <>
      <Breadcrumbs
        items={[
          { label: catalog("home"), href: "/" },
          { label: t("title"), href: "/in-stock" },
          { label: title },
        ]}
      />

      <div className="grid gap-8 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg border bg-surface-raised">
            {main || prebuilt.imageUrl ? (
              <Image
                src={main?.url ?? prebuilt.imageUrl!}
                alt={t("photoAlt", { title })}
                width={main?.width ?? 1200}
                height={main?.height ?? 900}
                sizes="(min-width: 768px) 50vw, 100vw"
                fetchPriority="high"
                className="h-full w-full object-cover"
              />
            ) : (
              <CategoryIcon slug="case" className="size-24 text-muted" />
            )}
          </div>
          {more.length > 0 && (
            <ul className="grid grid-cols-4 gap-2">
              {more.map((photo, i) => (
                <li
                  key={photo.id}
                  className="aspect-square overflow-hidden rounded-md border bg-surface-raised"
                >
                  <Image
                    src={photo.url}
                    alt={t("photoNumber", { number: i + 2, total: prebuilt.photos.length })}
                    width={photo.width}
                    height={photo.height}
                    sizes="25vw"
                    className="h-full w-full object-cover"
                  />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            {forSale ? (
              <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-300">
                <PackageCheck aria-hidden="true" className="size-4" />
                {t("readyNow")}
              </p>
            ) : (
              <p className="w-fit rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-0.5 text-sm font-medium text-amber-200">
                {prebuilt.status === "SOLD" ? t("sold") : t("reserved")}
              </p>
            )}
            <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
            {description && <p className="text-muted">{description}</p>}
          </div>

          <p className="text-2xl font-semibold tabular-nums">
            {formatMoney(prebuilt.priceCents, locale)}
          </p>
          <WindowsIncluded />

          {forSale ? (
            <>
              <AddPrebuiltToCart prebuiltId={prebuilt.id} />
              <p className="text-sm text-muted">{t("paidInFull")}</p>
            </>
          ) : (
            <p role="status" className="rounded-lg border bg-surface p-4">
              {prebuilt.status === "SOLD" ? t("soldNote") : t("reservedNote")}
            </p>
          )}
          <p className="text-sm text-muted">
            {t("asIs")}{" "}
            <Link href="/custom" className="text-accent underline underline-offset-2">
              {t("seeCustom")}
            </Link>
          </p>
        </div>
      </div>

      <section aria-labelledby="parts" className="flex flex-col gap-3">
        <h2 id="parts" className="text-xl font-semibold">
          {t("parts")}
        </h2>
        <ul className="flex flex-col divide-y rounded-lg border bg-surface">
          {prebuilt.parts.map((part) => (
            <li key={part.slot} className="flex items-center gap-4 p-4">
              <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-raised">
                {part.imageUrl ? (
                  <Image
                    src={part.imageUrl}
                    alt=""
                    width={56}
                    height={56}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <CategoryIcon slug={part.categorySlug} className="size-6 text-muted" />
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-xs tracking-wide text-muted uppercase">
                  {builder(`slots.${part.slot}`)}
                </span>
                <span className="font-medium">
                  {part.quantity > 1 && `${part.quantity} × `}
                  {part.brand} {localize(part.name, locale)}
                </span>
              </div>
            </li>
          ))}
        </ul>
        <p className="flex items-center gap-2 text-sm text-muted">
          <Zap aria-hidden="true" className="size-4 text-accent" />
          {t("wattage", { watts: prebuilt.wattage })}
        </p>
      </section>
    </>
  );
}
