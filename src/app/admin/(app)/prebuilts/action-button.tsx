"use client";

import { useActionState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";

import type { PrebuiltActionState } from "./actions";

// One button that runs a pre-built PC action and shows why it failed, e.g.
// "Publish" when a part is out of stock.
export function ActionButton({
  action,
  label,
  pendingLabel,
  variant = "outline",
  children,
}: {
  action: (prev: PrebuiltActionState) => Promise<PrebuiltActionState>;
  label: string;
  pendingLabel: string;
  variant?: "primary" | "outline" | "danger";
  // Extra fields, e.g. a confirmation checkbox.
  children?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-2">
      {children}
      <Button variant={variant} size="sm" disabled={pending} className="w-fit">
        {pending ? pendingLabel : label}
      </Button>
      {state.error && (
        <p role="alert" className="max-w-md text-sm text-red-300">
          {state.error}
        </p>
      )}
    </form>
  );
}
