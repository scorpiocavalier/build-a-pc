import Link from "next/link";

import { partOptions } from "@/server/admin/prebuilts";
import { requireAdmin } from "@/server/require-admin";

import { SettingsForm } from "../../settings/settings-forms";
import { savePrebuiltAction } from "../actions";
import { PrebuiltFields } from "../prebuilt-fields";

export const metadata = { title: "New pre-built PC" };
// Internal pages always wait for fresh data; instant navigation isn't a goal.
export const instant = false;

export default async function NewPrebuiltPage() {
  await requireAdmin();
  const options = await partOptions();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/admin/prebuilts" className="text-sm text-muted hover:text-foreground">
          ← Pre-built PCs
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">New pre-built PC</h1>
        <p className="text-muted">
          Saved as a draft. Pick the parts you assembled it from, then publish it to put it on the
          store.
        </p>
      </div>
      <section className="rounded-lg border bg-surface/60 p-5">
        <SettingsForm action={savePrebuiltAction.bind(null, null)} label="Save draft" keepValues>
          <PrebuiltFields options={options} />
        </SettingsForm>
      </section>
    </div>
  );
}
