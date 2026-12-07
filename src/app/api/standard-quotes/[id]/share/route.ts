import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, getAuthUser } from "@/lib/supabase-server";
import { getStandardQuoteLive } from "@/lib/data/live";
import { getTenant, tenantHasFeature } from "@/lib/tenant";
import { formatMoney, resolveCurrency } from "@/lib/currency";
import { buildAbsoluteUrl } from "@/lib/quotePublicLink";
import { signStandardQuoteToken, standardQuotePublicPdfPath } from "@/lib/standardQuotePublicLink";
import { buildQuoteWhatsAppMessage, buildWhatsAppLink, sanitizePhoneForWhatsApp } from "@/lib/whatsapp";
import { standardQuoteEmailDefaults } from "@/lib/standardQuoteSend";
import { logChange } from "@/lib/changeLog";
import { revisionsActive } from "@/lib/revisions/state";

export const runtime = "nodejs";

async function guard(id: string) {
  const { supabase, tenantId } = await requireTenantUser();
  if (!(await tenantHasFeature(supabase, tenantId, "standard_quotes"))) throw { status: 403, message: "Standard Quotes isn't enabled for your workspace" };
  const { data: row } = await supabase.from("standard_quotes").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!row) throw { status: 404, message: "Quote not found" };
  // With revisions on, what the customer receives is an issued revision, never a working copy (same rule as the e-mail route).
  const { data: cfg } = await supabase.from("tenants").select("config").eq("id", tenantId).maybeSingle();
  if (revisionsActive(cfg?.config as Parameters<typeof revisionsActive>[0], row) && (row as { revision_state?: string | null }).revision_state !== "issued") {
    throw { status: 409, message: "Issue the quotation before sending it, so what the customer gets is a revision that cannot change." };
  }
  return { supabase, tenantId, row };
}
const fail = (e: unknown) => {
  const err = e as { status?: number; message?: string };
  return NextResponse.json({ error: err.message ?? "Failed" }, { status: err.status ?? 500 });
};

// GET: what the Send dialog needs in one call -- the e-mail as it will read (recipient, subject, body) and the WhatsApp message with
// its click-to-chat link. The WhatsApp link carries a signed, no-login PDF link on THIS workspace's host (null without
// QUOTE_PUBLIC_LINK_SECRET). WhatsApp is the same click-to-chat the other documents use: the person presses send.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let ctx;
  try { ctx = await guard(id); } catch (e) { return fail(e); }
  const [data, tenant] = await Promise.all([getStandardQuoteLive(id), getTenant()]);
  if (!data || !tenant) return NextResponse.json({ error: "Quote not found" }, { status: 404 });
  const { quote, account, contact } = data;

  const currency = resolveCurrency(tenant.config);
  const valid = quote.valid_until ? new Date(quote.valid_until).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
  const vars = {
    customer_name: contact?.name ?? "Sir/Madam", company_name: tenant.name || "our team", quote_ref: quote.ref,
    quote_total: formatMoney(quote.total, currency), valid_until: valid,
  };
  const token = signStandardQuoteToken(id);
  const publicPdf = token ? await buildAbsoluteUrl(standardQuotePublicPdfPath(id, token)) : null;
  const message = buildQuoteWhatsAppMessage({ ...vars, pdfLink: publicPdf });
  const phone = sanitizePhoneForWhatsApp(contact?.phone || contact?.phone2 || contact?.phone3 || account?.phone || account?.phone2);
  void ctx;
  return NextResponse.json({
    recipient: contact?.email || contact?.email2 || account?.email || account?.email2 || "",
    vars,
    email: standardQuoteEmailDefaults(vars),
    pdf_url: `/api/standard-quotes/${id}/pdf`,
    public_pdf_url: publicPdf,
    whatsapp_url: phone ? buildWhatsAppLink(phone, message) : null,
    whatsapp_message: message,
  });
}

// POST: the person opened the WhatsApp message -- record it on the quote's history and the account's timeline, and stamp the
// submitted-to-customer date the first time (first one wins), exactly as a sent e-mail does.
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let ctx;
  try { ctx = await guard(id); } catch (e) { return fail(e); }
  const { supabase, tenantId, row } = ctx;
  const user = await getAuthUser();
  const q = row as { ref: string; account_id: string; sent_at: string | null };
  const now = new Date().toISOString();
  if (!q.sent_at) await supabase.from("standard_quotes").update({ sent_at: now, updated_at: now }).eq("id", id).eq("tenant_id", tenantId);
  await supabase.from("activities").insert({ tenant_id: tenantId, account_id: q.account_id, pillar: "sales", text: `Standard Quote ${q.ref} shared by WhatsApp` });
  await logChange(supabase, {
    tenantId, objectType: "standard_quotes", objectId: id, objectLabel: q.ref, action: "update",
    actorId: user?.id, actorEmail: user?.email, changes: [{ field: "sent", from: null, to: "WhatsApp" }],
  });
  return NextResponse.json({ ok: true });
}
