import type { PrebuiltStatus } from "@/generated/prisma/enums";

export const PREBUILT_STATUS: Record<PrebuiltStatus, { label: string; style: string }> = {
  DRAFT: { label: "Draft", style: "border-border text-muted" },
  AVAILABLE: { label: "Available", style: "border-emerald-400/40 text-emerald-300" },
  RESERVED: { label: "Reserved", style: "border-amber-400/40 text-amber-300" },
  SOLD: { label: "Sold", style: "border-sky-400/40 text-sky-300" },
};
