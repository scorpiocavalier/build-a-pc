import { PackageCheck, Trash2 } from "lucide-react";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import Image from "next/image";
import { Suspense } from "react";

import { WindowsIncluded } from "@/components/cart/windows-included";
import { CategoryIcon } from "@/components/catalog/category-icon";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { localize } from "@/lib/localized";
import { formatMoney } from "@/lib/money";
import { cartIsEmpty, getCheckoutCart, MAX_LINE_QUANTITY } from "@/server/cart";

import { removeCartBuildAction, removeCartPrebuiltAction, updateCartLineAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Cart");
  return { title: t("title"), robots: { index: false } };
}

export default async function CartPage() {
  const t = await getTranslations("Cart");
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-10">
      <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
      <Suspense
        fallback={<div aria-hidden="true" className="h-48 animate-pulse rounded-lg bg-surface" />}
      >
        <CartContents />
      </Suspense>
    </div>
  );
}

async function CartContents() {
  const [cart, t, builder, locale] = await Promise.all([
    getCheckoutCart(),
    getTranslations("Cart"),
    getTranslations("Builder"),
    getLocale(),
  ]);
  const { lines, builds, prebuilts } = cart;

  if (cartIsEmpty(cart)) {
    return (
      <div className="flex flex-col items-start gap-4 rounded-lg border bg-surface p-8">
        <p className="text-muted">{t("empty")}</p>
        <Button asChild>
          <Link href="/custom">{t("continueShopping")}</Link>
        </Button>
      </div>
    );
  }

  const buildCents = (build: (typeof builds)[number]) =>
    build.parts.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
  const subtotal =
    lines.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0) +
    builds.reduce((sum, b) => sum + buildCents(b), 0) +
    prebuilts.reduce((sum, p) => sum + p.priceCents, 0);

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_18rem]">
      <div className="flex flex-col gap-4">
        {prebuilts.map((prebuilt) => {
          const title = localize(prebuilt.title, locale);
          return (
            <section
              key={prebuilt.id}
              className="flex flex-col gap-3 rounded-lg border bg-surface p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex gap-4">
                  <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-raised">
                    {prebuilt.imageUrl ? (
                      <Image
                        src={prebuilt.imageUrl}
                        alt=""
                        width={80}
                        height={80}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <CategoryIcon slug="case" className="size-8 text-muted" />
                    )}
                  </div>
                  <div className="flex flex-col gap-1">
                    <p className="text-xs tracking-wide text-muted uppercase">
                      {t("prebuiltBuild")}
                    </p>
                    <h2 className="font-semibold">
                      <Link href={`/in-stock/${prebuilt.id}`} className="hover:text-accent">
                        {title}
                      </Link>
                    </h2>
                    {prebuilt.available ? (
                      <p className="flex items-center gap-1.5 text-sm text-emerald-300">
                        <PackageCheck aria-hidden="true" className="size-4" />
                        {t("readyNow")}
                      </p>
                    ) : (
                      <p className="text-sm text-amber-300">{t("prebuiltUnavailable")}</p>
                    )}
                    <WindowsIncluded />
                  </div>
                </div>
                <p className="font-semibold tabular-nums">
                  {formatMoney(prebuilt.priceCents, locale)}
                </p>
              </div>
              <ul className="flex flex-col gap-1 text-sm">
                {prebuilt.parts.map((part) => (
                  <li key={part.slot} className="flex justify-between gap-3">
                    <span>
                      <span className="text-muted">{builder(`slots.${part.slot!}`)}: </span>
                      {part.quantity > 1 && `${part.quantity} × `}
                      {localize(part.name, locale)}
                    </span>
                    <span className="tabular-nums">
                      {formatMoney(part.unitPriceCents * part.quantity, locale)}
                    </span>
                  </li>
                ))}
              </ul>
              <form action={removeCartPrebuiltAction}>
                <input type="hidden" name="prebuiltId" value={prebuilt.id} />
                <Button size="sm" variant="ghost" aria-label={`${t("removePrebuilt")}: ${title}`}>
                  <Trash2 aria-hidden="true" className="size-4" />
                  {t("removePrebuilt")}
                </Button>
              </form>
            </section>
          );
        })}
        {builds.map((build) => (
          <section key={build.id} className="flex flex-col gap-3 rounded-lg border bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="font-semibold">{t("assembledBuild")}</h2>
                <WindowsIncluded />
              </div>
              <p className="font-semibold tabular-nums">{formatMoney(buildCents(build), locale)}</p>
            </div>
            <ul className="flex flex-col gap-1 text-sm">
              {build.parts.map((part) => (
                <li key={part.productId} className="flex justify-between gap-3">
                  <span>
                    <span className="text-muted">{builder(`slots.${part.slot!}`)}: </span>
                    {part.quantity > 1 && `${part.quantity} × `}
                    {localize(part.name, locale)}
                  </span>
                  <span className="tabular-nums">
                    {formatMoney(part.unitPriceCents * part.quantity, locale)}
                  </span>
                </li>
              ))}
            </ul>
            <form action={removeCartBuildAction}>
              <input type="hidden" name="buildId" value={build.id} />
              <Button size="sm" variant="ghost">
                <Trash2 aria-hidden="true" className="size-4" />
                {t("removeBuild")}
              </Button>
            </form>
          </section>
        ))}
        {lines.length > 0 && (
          <ul className="flex flex-col divide-y rounded-lg border bg-surface">
            {lines.map((line) => {
              const name = localize(line.name, locale);
              const inStock = line.available >= line.quantity;
              return (
                <li key={line.productId} className="flex gap-4 p-4">
                  <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-raised">
                    {line.imageUrl ? (
                      <Image
                        src={line.imageUrl}
                        alt=""
                        width={80}
                        height={80}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <CategoryIcon slug={line.categorySlug} className="size-8 text-muted" />
                    )}
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <p className="text-xs tracking-wide text-muted uppercase">{line.brand}</p>
                    <Link href={`/p/${line.slug}`} className="font-medium hover:text-accent">
                      {name}
                    </Link>
                    <p className="text-sm text-muted">
                      {t("each", { price: formatMoney(line.unitPriceCents, locale) })}
                    </p>
                    <p className={inStock ? "text-sm" : "text-sm text-amber-300"}>
                      {inStock ? t("available") : t("notAvailable")}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <form action={updateCartLineAction} className="flex items-center gap-2">
                        <input type="hidden" name="productId" value={line.productId} />
                        <select
                          name="quantity"
                          defaultValue={line.quantity}
                          aria-label={t("quantityFor", { name })}
                          className="h-9 rounded-lg border bg-background px-2"
                        >
                          {Array.from({ length: MAX_LINE_QUANTITY }, (_, i) => i + 1).map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                        <Button size="sm" variant="outline">
                          {t("update")}
                        </Button>
                      </form>
                      <form action={updateCartLineAction}>
                        <input type="hidden" name="productId" value={line.productId} />
                        <input type="hidden" name="quantity" value="0" />
                        <Button size="sm" variant="ghost" aria-label={`${t("remove")}: ${name}`}>
                          <Trash2 aria-hidden="true" className="size-4" />
                          {t("remove")}
                        </Button>
                      </form>
                    </div>
                  </div>
                  <p className="font-semibold tabular-nums">
                    {formatMoney(line.unitPriceCents * line.quantity, locale)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <aside className="flex h-fit flex-col gap-4 rounded-lg border bg-surface p-5">
        <div className="flex justify-between text-lg font-semibold">
          <span>{t("subtotal")}</span>
          <span className="tabular-nums">{formatMoney(subtotal, locale)}</span>
        </div>
        <p className="text-sm text-muted">{t("taxNote")}</p>
        <Button asChild>
          <Link href="/checkout">{t("checkout")}</Link>
        </Button>
        <Link
          href="/custom"
          className="text-center text-sm text-accent underline underline-offset-2"
        >
          {t("continueShopping")}
        </Link>
      </aside>
    </div>
  );
}
