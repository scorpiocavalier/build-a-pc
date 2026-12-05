"use client";

import { Check, ShoppingCart } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { addPrebuiltAction, type AddPrebuiltState } from "@/app/[locale]/cart/actions";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

// "Add to cart" for a pre-built PC: no quantity, since each one is unique.
export function AddPrebuiltToCart({ prebuiltId }: { prebuiltId: string }) {
  const t = useTranslations("Prebuilt");
  const [state, action, pending] = useActionState<AddPrebuiltState, FormData>(
    addPrebuiltAction,
    {},
  );

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="prebuiltId" value={prebuiltId} />
      <Button disabled={pending} className="w-full">
        <ShoppingCart aria-hidden="true" className="size-4" />
        {pending ? t("adding") : t("addToCart")}
      </Button>
      <p role="status" className="min-h-5 text-sm">
        {state.added && (
          <span className="flex items-center gap-1.5">
            <Check aria-hidden="true" className="size-4 text-emerald-400" />
            {t("added")}{" "}
            <Link href="/cart" className="text-accent underline underline-offset-2">
              {t("viewCart")}
            </Link>
          </span>
        )}
        {state.error && <span className="text-red-300">{t("notAdded")}</span>}
      </p>
    </form>
  );
}
