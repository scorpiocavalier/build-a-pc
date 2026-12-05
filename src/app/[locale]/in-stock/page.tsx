import { Cpu, Gpu, PackageCheck } from "lucide-react";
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
import { listPrebuiltsForSale } from "@/server/prebuilts";
import { localeAlternates } from "@/server/seo";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Prebuilt");
  return {
    title: t("title"),
    description: t("lead"),
    alternates: await localeAlternates("/in-stock"),
  };
}

// Pre-built PCs: assembled machines for sale now, one of each (#40).
export default async function InStockPage() {
  const t = await getTranslations("Prebuilt");
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="mt-2 max-w-2xl text-muted">{t("lead")}</p>
      </div>
      <Suspense
        fallback={<div aria-hidden="true" className="h-96 animate-pulse rounded-lg bg-surface" />}
      >
        <PrebuiltList />
      </Suspense>
    </div>
  );
}

async function PrebuiltList() {
  const [prebuilts, t, locale] = await Promise.all([
    listPrebuiltsForSale(),
    getTranslations("Prebuilt"),
    getLocale(),
  ]);

  if (prebuilts.length === 0) {
    return (
      <div className="flex flex-col items-start gap-4 rounded-lg border bg-surface p-8">
        <p className="text-muted">{t("empty")}</p>
        <Button asChild>
          <Link href="/custom">{t("seeCustom")}</Link>
        </Button>
      </div>
    );
  }

  return (
    <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {prebuilts.map((prebuilt) => {
        const cpu = prebuilt.parts.find((p) => p.slot === "CPU");
        const gpu = prebuilt.parts.find((p) => p.slot === "GPU");
        return (
          <li key={prebuilt.id}>
            <Link
              href={`/in-stock/${prebuilt.id}`}
              className="group flex h-full flex-col overflow-hidden rounded-lg border bg-surface hover:border-accent/60"
            >
              <div className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-surface-raised">
                {prebuilt.imageUrl ? (
                  <Image
                    src={prebuilt.imageUrl}
                    alt=""
                    width={800}
                    height={600}
                    sizes="(min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <CategoryIcon slug="case" className="size-16 text-muted" />
                )}
              </div>
              <div className="flex flex-1 flex-col gap-2 p-5">
                <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-300">
                  <PackageCheck aria-hidden="true" className="size-4" />
                  {t("readyNow")}
                </p>
                <h2 className="text-xl font-semibold group-hover:text-accent">
                  {localize(prebuilt.title, locale)}
                </h2>
                <ul className="mt-1 flex flex-col gap-1 text-sm">
                  {cpu && (
                    <li className="flex items-center gap-2">
                      <Cpu aria-hidden="true" className="size-4 text-accent" />
                      {cpu.brand} {localize(cpu.name, locale)}
                    </li>
                  )}
                  {gpu && (
                    <li className="flex items-center gap-2">
                      <Gpu aria-hidden="true" className="size-4 text-accent" />
                      {gpu.brand} {localize(gpu.name, locale)}
                    </li>
                  )}
                </ul>
                <div className="mt-auto flex flex-col gap-1 pt-3">
                  <p className="text-lg font-semibold tabular-nums">
                    {formatMoney(prebuilt.priceCents, locale)}
                  </p>
                  <WindowsIncluded />
                </div>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
