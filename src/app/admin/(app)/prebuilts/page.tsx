import Link from "next/link";

import { Button } from "@/components/ui/button";
import { formatOrderNumber } from "@/lib/checkout/order-number";
import { formatMoney } from "@/lib/money";
import { listAdminPrebuilts } from "@/server/admin/prebuilts";
import { requireAdmin } from "@/server/require-admin";

import { PREBUILT_STATUS } from "./status";

export const metadata = { title: "Pre-built PCs" };
// Internal pages always wait for fresh data; instant navigation isn't a goal.
export const instant = false;

export default async function AdminPrebuiltsPage({ searchParams }: PageProps<"/admin/prebuilts">) {
  await requireAdmin();
  const [prebuilts, params] = await Promise.all([listAdminPrebuilts(), searchParams]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Pre-built PCs</h1>
          <p className="mt-1 max-w-3xl text-muted">
            Assembled PCs for sale on the store&apos;s Pre-built PCs page, one of each. Publishing
            one takes its parts out of parts stock; unpublishing or deleting it before it sells puts
            them back. Its price is always the sum of its parts&apos; current prices. Sold as is and
            paid in full, with no deposit.
          </p>
        </div>
        <Button asChild>
          <Link href="/admin/prebuilts/new">New pre-built PC</Link>
        </Button>
      </div>

      {params.deleted && (
        <p role="status" className="rounded-lg border border-emerald-400/40 bg-emerald-400/10 p-3">
          Deleted.
        </p>
      )}

      {prebuilts.length === 0 ? (
        <p className="rounded-lg border bg-surface/60 p-5 text-muted">No pre-built PCs yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-surface/60 text-left text-muted">
              <tr>
                <th className="p-3 font-medium">Name</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 text-right font-medium">Price</th>
                <th className="p-3 font-medium">Order</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {prebuilts.map((prebuilt) => (
                <tr key={prebuilt.id}>
                  <td className="p-3">
                    <Link
                      href={`/admin/prebuilts/${prebuilt.id}`}
                      className="font-medium text-accent underline underline-offset-2"
                    >
                      {prebuilt.title.en}
                    </Link>
                    <span className="block text-xs text-muted">{prebuilt.parts.length} parts</span>
                  </td>
                  <td className="p-3">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-xs ${PREBUILT_STATUS[prebuilt.status].style}`}
                    >
                      {PREBUILT_STATUS[prebuilt.status].label}
                    </span>
                  </td>
                  <td className="p-3 text-right tabular-nums">
                    {formatMoney(prebuilt.priceCents, "en")}
                  </td>
                  <td className="p-3">
                    {prebuilt.order && (
                      <Link
                        href={`/admin/orders/${prebuilt.order.id}`}
                        className="text-accent underline underline-offset-2"
                      >
                        {formatOrderNumber(prebuilt.order.number)}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
