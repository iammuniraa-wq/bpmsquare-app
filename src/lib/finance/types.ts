import type { FinanceSettings } from "./settings";
import type { VatScheme, FinanceCountry } from "./vat/schemes";
import type { AccountControl, AccountSubtype, AccountType } from "./templates/gcc";

export type FinBooks = {
  tenant_id: string; status: "active" | "paused"; owner: "bpmsquare" | "erp"; base_currency: string; fy_start_month: number;
  go_live_date: string; country: FinanceCountry; vat_scheme: VatScheme; settings: FinanceSettings; updated_at: string;
};

export type FinAccount = {
  id: string; code: string; name: string; name_ar: string | null; type: AccountType; subtype: AccountSubtype; control: AccountControl | null;
  parent_id: string | null; is_heading: boolean; active: boolean; custom_data: Record<string, unknown> | null;
};

export type FinPeriod = { id: string; year_id: string; period_no: number; name: string; start_date: string; end_date: string; status: "open" | "closed" | "locked" };

export type JournalStatus = "draft" | "submitted" | "posted" | "rejected" | "reversed";
export type FinJournalLine = {
  line_no: number; account_id: string; debit: number; credit: number; description: string | null; cost_centre_id: string | null;
  project_id: string | null; party_type: "account" | "supplier" | null; party_id: string | null; due_date: string | null;
};

export type FinEntry = {
  id: string; ref: string; entry_date: string; source_type: string; source_id: string | null; event: string; source_ref: string | null;
  description: string | null; total: number; currency: string; date_shifted: boolean; reverses_id: string | null; reversed_by_id: string | null;
  posted_by: string | null; posted_at: string; via: string;
};
