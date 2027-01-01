import type { CurrencyCode } from "@/lib/currency";

// VAT scheme per workspace (design section 11). "generic" takes config.tax.rate; "none" hides every VAT field.
export type VatScheme = "ksa" | "uae" | "bahrain" | "oman" | "generic" | "none";
export const VAT_SCHEME_IDS: VatScheme[] = ["ksa", "uae", "bahrain", "oman", "generic", "none"];
export const VAT_SCHEMES: Record<VatScheme, { label: string; rate: number | null }> = {
  ksa: { label: "Saudi Arabia (15%)", rate: 15 },
  uae: { label: "United Arab Emirates (5%)", rate: 5 },
  bahrain: { label: "Bahrain (10%)", rate: 10 },
  oman: { label: "Oman (5%)", rate: 5 },
  generic: { label: "Rate from Settings > Company", rate: null },
  none: { label: "No VAT", rate: 0 },
};

export type FinanceCountry = "SA" | "AE" | "KW" | "QA" | "BH" | "OM" | "other";
export const COUNTRIES: { id: FinanceCountry; label: string; currency: CurrencyCode | null; scheme: VatScheme }[] = [
  { id: "SA", label: "Saudi Arabia", currency: "SAR", scheme: "ksa" },
  { id: "AE", label: "United Arab Emirates", currency: "AED", scheme: "uae" },
  { id: "BH", label: "Bahrain", currency: "BHD", scheme: "bahrain" },
  { id: "OM", label: "Oman", currency: "OMR", scheme: "oman" },
  { id: "KW", label: "Kuwait", currency: "KWD", scheme: "none" },
  { id: "QA", label: "Qatar", currency: "QAR", scheme: "none" },
  { id: "other", label: "Other", currency: null, scheme: "generic" },
];

/** The rate a standard-rated line carries under the scheme. */
export function schemeRate(scheme: VatScheme, configTaxRate?: number | null): number {
  if (scheme === "generic") return typeof configTaxRate === "number" && configTaxRate >= 0 ? configTaxRate : 0;
  return VAT_SCHEMES[scheme].rate ?? 0;
}
