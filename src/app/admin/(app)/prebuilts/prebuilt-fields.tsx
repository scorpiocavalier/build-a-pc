import { Field, Input, Select, Textarea } from "@/components/ui/field";
import type { BuildSlot } from "@/generated/prisma/enums";
import { SLOT_MAX_QUANTITY, SLOTS } from "@/lib/builder/slots";
import type { LocalizedText } from "@/lib/localized";
import type { PartOption } from "@/server/admin/prebuilts";

export const SLOT_LABEL: Record<BuildSlot, string> = {
  CPU: "Processor",
  MOTHERBOARD: "Motherboard",
  MEMORY: "Memory",
  STORAGE: "Storage",
  STORAGE_2: "Second drive",
  GPU: "Graphics card",
  CASE: "Case",
  PSU: "Power supply",
  COOLER: "CPU cooler",
};

// The pre-built PC form: name and description in both languages, and one
// part per builder slot. Parts are locked once it's assembled (published).
export function PrebuiltFields({
  title,
  description,
  parts = [],
  options,
  partsLocked = false,
}: {
  title?: LocalizedText;
  description?: LocalizedText;
  parts?: { slot: BuildSlot; productId: string; quantity: number }[];
  options: Record<BuildSlot, PartOption[]>;
  partsLocked?: boolean;
}) {
  const chosen = new Map(parts.map((p) => [p.slot, p]));
  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name (English)" htmlFor="title_en" required>
          <Input id="title_en" name="title_en" defaultValue={title?.en} required />
        </Field>
        <Field label="Name (French)" htmlFor="title_fr" required>
          <Input id="title_fr" name="title_fr" defaultValue={title?.fr} lang="fr" required />
        </Field>
        <Field label="Description (English)" htmlFor="description_en">
          <Textarea id="description_en" name="description_en" defaultValue={description?.en} />
        </Field>
        <Field label="Description (French)" htmlFor="description_fr">
          <Textarea
            id="description_fr"
            name="description_fr"
            defaultValue={description?.fr}
            lang="fr"
          />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-3" disabled={partsLocked}>
        <legend className="mb-1 font-semibold">Parts</legend>
        {partsLocked && (
          <p className="text-sm text-muted">
            It&apos;s assembled, so its parts are locked. Unpublish it to change them (the parts go
            back to stock).
          </p>
        )}
        {SLOTS.map((slot) => {
          const part = chosen.get(slot);
          const max = SLOT_MAX_QUANTITY[slot];
          return (
            <div key={slot} className="grid gap-2 sm:grid-cols-[10rem_1fr_6rem] sm:items-center">
              <label htmlFor={`slot_${slot}`} className="text-sm font-medium">
                {SLOT_LABEL[slot]}
              </label>
              <Select
                id={`slot_${slot}`}
                name={`slot_${slot}`}
                defaultValue={part?.productId ?? ""}
              >
                <option value="">None</option>
                {options[slot].map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </Select>
              {max > 1 ? (
                <Select
                  name={`qty_${slot}`}
                  aria-label={`Quantity: ${SLOT_LABEL[slot]}`}
                  defaultValue={String(part?.quantity ?? 1)}
                >
                  {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      × {n}
                    </option>
                  ))}
                </Select>
              ) : (
                <span />
              )}
            </div>
          );
        })}
      </fieldset>
      {/* A disabled fieldset doesn't submit its fields, so send the parts as
          they are: saving text alone mustn't drop them. */}
      {partsLocked &&
        parts.map((part) => (
          <span key={part.slot} hidden>
            <input type="hidden" name={`slot_${part.slot}`} value={part.productId} />
            <input type="hidden" name={`qty_${part.slot}`} value={part.quantity} />
          </span>
        ))}
    </div>
  );
}
