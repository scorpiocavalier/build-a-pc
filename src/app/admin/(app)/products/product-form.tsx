"use client";

import { useActionState, useId, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { PRODUCT_STATUSES, SPEC_PREFIX, type RawProductInput } from "@/lib/catalog/product-input";
import type { CategoryDefinition, SpecField } from "@/lib/specs/types";

import { saveProductAction, type ProductFormState } from "./actions";

// The page's header row comes with the form: the title on the left, and Save
// (plus any extra actions, like Delete) on the right. It stays at the top of
// the screen while scrolling, so Save is always in reach. `children` go
// between the header and the form, for sections with forms of their own
// (photos), since forms can't be nested.
export function ProductForm({
  productId,
  definition,
  initial,
  brands,
  heading,
  actions,
  children,
}: {
  productId: string | null;
  definition: CategoryDefinition;
  initial: RawProductInput;
  brands: string[];
  heading: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const formId = useId();
  const [state, action, pending] = useActionState<ProductFormState, FormData>(
    saveProductAction.bind(null, productId),
    {},
  );
  const values = state.values ?? initial;
  const errors = state.errors ?? {};
  const str = (key: string) => {
    const v = values[key];
    return Array.isArray(v) ? v.join("|") : (v ?? "");
  };
  const fieldProps = (key: string) => ({
    id: key,
    name: key,
    defaultValue: str(key),
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `${key}-error` : undefined,
  });

  const errorCount = Object.keys(errors).length;
  const saveLabel = pending ? "Saving…" : productId ? "Save changes" : "Create product";

  return (
    <>
      <div className="sticky top-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b bg-background/90 px-4 py-3 backdrop-blur">
        <div className="min-w-0">{heading}</div>
        <div className="flex flex-wrap items-center gap-2">
          {errorCount > 0 && (
            // The alert above the fields announces it; this is a visual reminder.
            <span className="text-sm text-red-300">
              {errorCount === 1 ? "1 error to fix" : `${errorCount} errors to fix`}
            </span>
          )}
          {actions}
          {/* Outside the form, so it names the form it submits. */}
          <Button form={formId} disabled={pending}>
            {saveLabel}
          </Button>
        </div>
      </div>

      {children}

      {/* Re-mount after each submit so inputs show the values that came back. */}
      <form
        id={formId}
        key={JSON.stringify(values)}
        action={action}
        className="flex flex-col gap-8"
      >
        <input type="hidden" name="category" value={definition.slug} />

        {errorCount > 0 && (
          <p role="alert" className="rounded-lg border border-red-400/40 bg-red-400/10 p-3 text-sm">
            Please fix the {errorCount === 1 ? "error" : "errors"} below.
          </p>
        )}

        <Section title="Basics">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name (English)" htmlFor="name_en" error={errors.name_en}>
              <Input {...fieldProps("name_en")} required />
            </Field>
            <Field
              label="Name (French)"
              htmlFor="name_fr"
              error={errors.name_fr}
              hint="Leave blank to show the English name on the French site for now."
            >
              <Input {...fieldProps("name_fr")} lang="fr" />
            </Field>
            <Field label="Brand" htmlFor="brand" error={errors.brand}>
              <Input {...fieldProps("brand")} list="brand-options" required />
              <datalist id="brand-options">
                {brands.map((brand) => (
                  <option key={brand} value={brand} />
                ))}
              </datalist>
            </Field>
            <Field label="Status" htmlFor="status" error={errors.status}>
              <Select {...fieldProps("status")}>
                {PRODUCT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status === "DRAFT"
                      ? "Draft (hidden)"
                      : status === "ACTIVE"
                        ? "Active (on the store)"
                        : "Archived"}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Description (English)"
              htmlFor="description_en"
              error={errors.description_en}
            >
              <Textarea {...fieldProps("description_en")} />
            </Field>
            <Field
              label="Description (French)"
              htmlFor="description_fr"
              error={errors.description_fr}
            >
              <Textarea {...fieldProps("description_fr")} lang="fr" />
            </Field>
          </div>
        </Section>

        <Section title="Identifiers">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field
              label="SKU"
              htmlFor="sku"
              error={errors.sku}
              hint="Your internal code, e.g. GPU-MSI-5070"
            >
              <Input {...fieldProps("sku")} required autoCapitalize="characters" />
            </Field>
            <Field label="Manufacturer part number" htmlFor="mpn" error={errors.mpn}>
              <Input {...fieldProps("mpn")} />
            </Field>
            <Field label="UPC" htmlFor="upc" error={errors.upc}>
              <Input {...fieldProps("upc")} inputMode="numeric" />
            </Field>
          </div>
        </Section>

        <Section title="Price, warranty and stock">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Price (CAD)" htmlFor="price" error={errors.price}>
              <Input {...fieldProps("price")} inputMode="decimal" placeholder="549.99" required />
            </Field>
            <Field
              label="Compare-at price (CAD)"
              htmlFor="compare_at_price"
              error={errors.compare_at_price}
              hint="Optional. Shown crossed out when higher than the price."
            >
              <Input {...fieldProps("compare_at_price")} inputMode="decimal" />
            </Field>
            <Field
              label="Manufacturer warranty (months)"
              htmlFor="warranty_months"
              error={errors.warranty_months}
            >
              <Input {...fieldProps("warranty_months")} inputMode="numeric" />
            </Field>
            <Field label="Stock on hand" htmlFor="stock" error={errors.stock}>
              <Input {...fieldProps("stock")} inputMode="numeric" />
            </Field>
          </div>
          <p className="mt-2 text-xs text-muted">
            Changing stock records an adjustment in the inventory history.
          </p>
        </Section>

        <Section title={`Specifications: ${definition.name.en}`}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {definition.fields.map((field) => (
              <SpecInput
                key={field.key}
                field={field}
                value={values[SPEC_PREFIX + field.key]}
                error={errors[SPEC_PREFIX + field.key]}
              />
            ))}
          </div>
        </Section>

        {/* A second Save after the last field, for staff who scrolled down. */}
        <div>
          <Button disabled={pending}>{saveLabel}</Button>
        </div>
      </form>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border bg-surface/60 p-5">
      <h2 className="mb-4 font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function SpecInput({
  field,
  value,
  error,
}: {
  field: SpecField;
  value: string | string[] | undefined;
  error?: string;
}) {
  const id = SPEC_PREFIX + field.key;
  const required = field.required || field.requiredWhen;
  const label = (
    <>
      {field.label.en}
      {"unit" in field && field.unit ? ` (${field.unit})` : ""}
      {required ? "" : <span className="font-normal text-muted"> (optional)</span>}
    </>
  );
  const hint = field.requiredWhen
    ? `Required when ${field.requiredWhen.key} is ${field.requiredWhen.equals}.`
    : undefined;
  const common = {
    id,
    name: id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
  };
  const text = Array.isArray(value) ? value.join("|") : (value ?? "");

  switch (field.type) {
    case "enum":
      return (
        <Field label={label} htmlFor={id} error={error} hint={hint}>
          <Select {...common} defaultValue={text}>
            <option value="">—</option>
            {field.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label?.en ?? o.value}
              </option>
            ))}
          </Select>
        </Field>
      );
    case "multiEnum": {
      const selected = Array.isArray(value) ? value : text.split("|").filter(Boolean);
      return (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">{label}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {field.options.map((o) => (
              <label key={o.value} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name={`${id}[]`}
                  value={o.value}
                  defaultChecked={selected.includes(o.value)}
                  className="size-4 accent-[var(--accent)]"
                />
                {o.label?.en ?? o.value}
              </label>
            ))}
          </div>
          {error && <p className="text-xs text-red-300">{error}</p>}
        </fieldset>
      );
    }
    case "boolean":
      return (
        <Field label={label} htmlFor={id} error={error} hint={hint}>
          <Select
            {...common}
            defaultValue={text === "true" ? "yes" : text === "false" ? "no" : text}
          >
            <option value="">—</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </Select>
        </Field>
      );
    case "int":
    case "decimal":
      return (
        <Field label={label} htmlFor={id} error={error} hint={hint}>
          <Input
            {...common}
            defaultValue={text}
            inputMode={field.type === "int" ? "numeric" : "decimal"}
          />
        </Field>
      );
    case "text":
      return (
        <Field label={label} htmlFor={id} error={error} hint={hint}>
          <Input {...common} defaultValue={text} />
        </Field>
      );
  }
}
