import type { SupabaseClient } from "@supabase/supabase-js";
import { isLockedStatus } from "./zatca/types";

// An invoice sent to ZATCA keeps its content (design 9). The database refuses every change (0295 triggers); this helper
// gives the routes a friendly 409 before the trigger fires. While 0295 is pending the column is missing and nothing is
// locked.

export const LOCKED_MESSAGE = "This invoice was sent to ZATCA. Correct it with a credit or debit note.";

/** The invoice fields a locked invoice still accepts through PATCH (status and custom data). */
export const OPEN_WHEN_LOCKED = new Set(["status", "custom_data"]);

export async function invoiceEinvoiceStatus(supabase: SupabaseClient, tenantId: string, invoiceId: string): Promise<string | null> {
  const { data, error } = await supabase.from("invoices").select("einvoice_status").eq("id", invoiceId).eq("tenant_id", tenantId).maybeSingle();
  // A missing column (0295 pending) or any read failure leaves the invoice open; the trigger is the real guard.
  if (error) return null;
  return (data as { einvoice_status?: string | null } | null)?.einvoice_status ?? null;
}

export async function isInvoiceLocked(supabase: SupabaseClient, tenantId: string, invoiceId: string): Promise<boolean> {
  return isLockedStatus(await invoiceEinvoiceStatus(supabase, tenantId, invoiceId));
}

/** null when the invoice may change; otherwise the 409 body. */
export async function assertInvoiceOpen(supabase: SupabaseClient, tenantId: string, invoiceId: string): Promise<{ error: string; locked: true } | null> {
  return (await isInvoiceLocked(supabase, tenantId, invoiceId)) ? { error: LOCKED_MESSAGE, locked: true } : null;
}

/** The PostgreSQL refusal of the lock trigger (42501 with our message), read as the same 409. */
export function isLockRefusal(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && error.code === "42501" && /ZATCA/.test(error.message ?? "");
}
