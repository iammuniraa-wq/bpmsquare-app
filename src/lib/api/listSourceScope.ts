import type { TenantFeatures } from "@/lib/constants";
import { featureForObject } from "@/lib/objectFeatureMap";

// The API scope a Talk to data source (a LIST_SOURCES key) is read under. Pure. Most sources share their key with the scope;
// these do not, and getting one wrong lets a "*" key read an explicit-scope object (EXPLICIT_SCOPE_ONLY in api/v1/_auth.ts
// uses the hyphenated endpoint names). listSourceScope.test.ts fails when a Finance source has no explicit scope here.
const SCOPE_FOR_SOURCE: Record<string, string> = {
  project_hours: "projects",
  tender_boq_lines: "tenders",
  ledger_accounts: "ledger-accounts",
  journal_entries: "journal-entries",
  ledger_lines: "journal-entries",
  open_items: "open-items",
  supplier_bills: "supplier-bills",
};

export function scopeForListSource(source: string): string {
  return SCOPE_FOR_SOURCE[source] ?? source;
}

/** Whether a workspace owns the module behind a Talk to data source. A switched-off module's data is never answerable. */
export function listSourceOwned(features: Partial<TenantFeatures> | null | undefined, source: string): boolean {
  const key = featureForObject(scopeForListSource(source));
  return key === null || features?.[key] === true;
}
