import "server-only";
import { createAdminSupabase } from "@/lib/supabase-server";
import { decryptAccount, decryptContact } from "@/lib/encryption";
import { getTenantForPublicQuote } from "@/lib/data";
import { verifyStandardQuoteToken } from "@/lib/standardQuotePublicLink";
import { quoteBlocks, standardQuoteFrame } from "@/lib/pdf/standardQuoteFrame";
import { loadQuoteExtras } from "@/lib/pdf/standardQuoteExtras";
import { getExtension } from "@/extensions/registry";
import type { Account, Contact, StandardQuote, StandardQuoteLine, StandardQuoteTemplate } from "@/lib/types";
import type { PdfFrame } from "@/lib/pdf/frame";

// What the no-login print page and PDF route of a Standard Quote need, found from the signed link alone. The token is verified against
// the exact quote id BEFORE anything is read; the quote's own workspace must still own Standard Quotes; every query after that carries
// the quote's tenant_id.

export async function loadPublicStandardQuote(id: string, token: string) {
  if (!verifyStandardQuoteToken(id, token)) return null;
  const admin = createAdminSupabase();
  const { data: q } = await admin.from("standard_quotes").select("*").eq("id", id).maybeSingle();
  if (!q) return null;
  const quote = q as StandardQuote;
  const tenantId = quote.tenant_id;
  const tenant = await getTenantForPublicQuote(tenantId);
  if (!tenant) return null;
  const { data: feat } = await admin.from("tenants").select("features").eq("id", tenantId).maybeSingle();
  if (!(feat?.features as { standard_quotes?: boolean } | undefined)?.standard_quotes) return null;

  const [{ data: lines }, { data: account }, { data: contact }, { data: template }] = await Promise.all([
    admin.from("standard_quote_lines").select("*").eq("standard_quote_id", id).eq("tenant_id", tenantId).order("sl_no"),
    admin.from("accounts").select("*").eq("id", quote.account_id).eq("tenant_id", tenantId).maybeSingle(),
    quote.contact_id ? admin.from("contacts").select("*").eq("id", quote.contact_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
    quote.template_id ? admin.from("standard_quote_templates").select("*").eq("id", quote.template_id).eq("tenant_id", tenantId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const sorted = [...((lines ?? []) as StandardQuoteLine[])].sort((a, b) => (a.sl_no ?? "").localeCompare(b.sl_no ?? "", undefined, { numeric: true }));
  const tpl = (template as StandardQuoteTemplate | null) ?? null;
  const blocks = quoteBlocks(tpl);
  const acc = account ? decryptAccount(account as Account) : null;
  const ext = await getExtension(tenant.slug);
  const frame: PdfFrame | null = tenant.config?.pdf_design ? await standardQuoteFrame({ ...tenant, company_info: tenant.company_info ?? {}, config: tenant.config ?? {} }, quote, acc, blocks, null) : null;
  const extras = frame ? await loadQuoteExtras(admin, tenantId, quote, sorted, blocks, ext) : undefined;
  // Everything returned is serialised into the customer's page, so internal cost, margin checks and team notes stop here.
  const ct = contact ? decryptContact(contact as Contact) : null;
  return {
    tenant,
    quote: omit(quote, ["loss_reason", "loss_note", "owner_id"]),
    lines: sorted.map((l) => omit(l, ["unit_cost", "cost_total", "pricing_flags", "margin_pct"])),
    account: acc ? omit(acc, ["notes", "custom_data", "referred_by_account_id"]) : null,
    contact: ct ? omit(ct, ["notes", "custom_data", "birthday", "linkedin_url"]) : null,
    template: tpl, blocks, frame, extras,
  };
}

function omit<T extends object>(row: T, keys: string[]): T {
  const out = { ...row } as Record<string, unknown>;
  for (const k of keys) delete out[k];
  return out as T;
}
