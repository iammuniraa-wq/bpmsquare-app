import { parseUnitCost } from "@/lib/sales/lineMargin";
import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, getAuthUser } from "@/lib/supabase-server";
import { tenantHasFeature, getTenant } from "@/lib/tenant";
import { createAdminSupabase } from "@/lib/supabase-server";
import { opportunityStages } from "@/lib/sales/opportunity";
import { refreshOpportunityDerived } from "@/lib/sales/opportunityServer";
import { diffForLog, diffLineItems, logChange, type LineSnapshot } from "@/lib/changeLog";
import { computeStandardQuoteTotals, clampPct, clampAmount } from "@/lib/standardQuoteTotals";
import { parseDateOverride, parseTimestampOverride } from "@/lib/dateProfile";
import { derivePricingFlags, withPricingColumns, insertLinesTolerant, verifiedProductIds, verifiedRfqLineIds, resolveLineIdsAndSelection, writeHeaderTolerant } from "@/lib/pricing/quoteLineFlags";
import { parsePrintOptions, isDefaultPrintOptions } from "@/lib/sales/printOptions";
import { emitQuoteSent, emitQuoteStatusChanged, emitQuoteOutcome, emitQuoteAccepted } from "@/lib/events/emitters";
import { closeOpportunityAsWon } from "@/lib/sales/closeDeal";
import { technicalSubmitProblem } from "@/lib/tender/technical/gate";
import { outcomeForStatus } from "@/lib/middleware/types";
import { scheduleQuoteDispatch } from "@/lib/middleware/schedule";
import type { TenantFeatures } from "@/lib/constants";
import { cfOnly } from "@/lib/customData";
import { readDocFields } from "@/lib/sales/standardQuoteDocFields";
import { isLockedByIssue, lockedKeysIn, revisionsActive } from "@/lib/revisions/state";
import type { TenantConfig } from "@/lib/constants";

const VALID_STATUSES = ["draft", "sent", "accepted", "rejected", "expired"];

// The integration middleware sends an awarded / rejected quote to the ERP in after(),
// i.e. after this response, but inside this function's time limit.
export const maxDuration = 60;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (!(await tenantHasFeature(supabase, tenantId, "standard_quotes"))) {
    return NextResponse.json({ error: "Standard Quotes isn't enabled for your workspace" }, { status: 403 });
  }

  const { id } = await params;
  const [{ data: quote, error }, { data: lines }] = await Promise.all([
    supabase.from("standard_quotes").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle(),
    supabase.from("standard_quote_lines").select("*").eq("standard_quote_id", id).order("sl_no"),
  ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!quote) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ ...quote, lines: lines ?? [] });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  // Same single features read as before, kept whole so the integration-middleware
  // flag is known without a second query.
  const { data: tenantRow } = await supabase.from("tenants").select("features, config").eq("id", tenantId).maybeSingle();
  const features = tenantRow?.features as TenantFeatures | undefined;
  if (!features?.standard_quotes) {
    return NextResponse.json({ error: "Standard Quotes isn't enabled for your workspace" }, { status: 403 });
  }

  const { id } = await params;
  const body = await request.json();

  if (body.status && !VALID_STATUSES.includes(body.status)) {
    return NextResponse.json({ error: `status must be one of: ${VALID_STATUSES.join(", ")}` }, { status: 400 });
  }

  const { data: before } = await supabase.from("standard_quotes").select("*").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!before) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Revision history (0252, off unless the workspace turned it on): an issued quotation is read-only. What happened to the offer
  // (status, the sent and closed stamps, the deal link) stays open; what the offer SAYS does not, until someone revises it.
  const revConfig = tenantRow?.config as Partial<TenantConfig> | null | undefined;
  const revActive = revisionsActive(revConfig, before);
  if (isLockedByIssue(before, revActive)) {
    const locked = lockedKeysIn(body);
    if (locked.length > 0) {
      return NextResponse.json({ error: `Rev. ${String(before.current_revision ?? 0).padStart(2, "0")} is issued, so this quotation is read-only. Revise it to make changes.`, locked }, { status: 409 });
    }
  }
  if (revActive && body.status === "sent" && before.revision_state !== "issued") {
    return NextResponse.json({ error: "Issue the quotation before sending it, so what the customer gets is a revision that cannot change." }, { status: 409 });
  }

  if (body.contact_id) {
    const { data: contact } = await supabase.from("contacts").select("id").eq("id", body.contact_id).eq("tenant_id", tenantId).maybeSingle();
    if (!contact) return NextResponse.json({ error: "Contact not found" }, { status: 404 });
  }

  if (body.template_id) {
    const { data: tmpl } = await supabase.from("standard_quote_templates").select("id").eq("id", body.template_id).eq("tenant_id", tenantId).maybeSingle();
    if (!tmpl) return NextResponse.json({ error: "Template not found" }, { status: 404 });
  }

  const { data: beforeLines } = await supabase
    .from("standard_quote_lines")
    .select("description, qty, rate, amount")
    .eq("standard_quote_id", id)
    .order("sl_no");

  // "Mark as sent" on a quote of a tender is a send of its bid. The deal is the one the quote is on now, or the one this save links.
  if (body.status === "sent" && before.status !== "sent") {
    for (const dealId of new Set([before.opportunity_id, body.opportunity_id])) {
      if (typeof dealId !== "string" || !dealId) continue;
      const technical = await technicalSubmitProblem(createAdminSupabase(), tenantId, dealId);
      if (technical) return NextResponse.json({ error: technical }, { status: 409 });
    }
  }

  const allowed = ["contact_id", "valid_until", "terms", "notes", "status", "template_id", "intro_text"];
  const patch: Record<string, unknown> = {};
  for (const key of allowed) if (key in body) patch[key] = body[key] || null;
  // "Link to deal" / unlink (0120, decision 5: optional). A foreign id from
  // the body -- verified against the tenant before it is written.
  if ("opportunity_id" in body) {
    if (body.opportunity_id) {
      const { data: opp } = await supabase.from("opportunities").select("id").eq("id", body.opportunity_id).eq("tenant_id", tenantId).maybeSingle();
      if (!opp) return NextResponse.json({ error: "Deal not found" }, { status: 404 });
      patch.opportunity_id = opp.id;
    } else patch.opportunity_id = null;
  }
  if ("status" in body) patch.status = body.status;
  // Framed-document fields (0251). The layout the quote prints with decides which per-quotation sections exist, so a changed
  // template id in the same request is the one that counts. A database without 0251 drops the columns (writeHeaderTolerant).
  const docs = await readDocFields(supabase, tenantId, body, { templateId: (("template_id" in body ? body.template_id : before.template_id) as string | null) || null, allowSource: false });
  if (!docs.ok) return NextResponse.json({ error: docs.error }, { status: docs.status });
  Object.assign(patch, docs.fields);
  // Tenant fields (0209): cf_ keys only; writeHeaderTolerant drops the column while 0209 is pending.
  if (cfOnly(body.custom_data)) patch.custom_data = cfOnly(body.custom_data);

  // Date profile (0059). Manual overrides first -- null clears, a valid
  // YYYY-MM-DD sets, anything malformed is a 400 -- then auto-stamps, which
  // never fight an explicit override in the same request.
  if ("inquiry_date" in body) {
    const r = parseDateOverride(body.inquiry_date);
    if (!r.ok) return NextResponse.json({ error: "inquiry_date must be a valid YYYY-MM-DD date" }, { status: 400 });
    patch.inquiry_date = r.date;
  }
  if ("sent_at" in body) {
    const r = parseTimestampOverride(body.sent_at);
    if (!r.ok) return NextResponse.json({ error: "sent_at must be a valid YYYY-MM-DD date" }, { status: 400 });
    patch.sent_at = r.iso;
  }
  if ("closed_at" in body) {
    const r = parseTimestampOverride(body.closed_at);
    if (!r.ok) return NextResponse.json({ error: "closed_at must be a valid YYYY-MM-DD date" }, { status: 400 });
    patch.closed_at = r.iso;
  }

  if (!("sent_at" in body) && body.status === "sent" && before.status !== "sent" && !before.sent_at) {
    patch.sent_at = new Date().toISOString();
  }
  const TERMINAL = new Set(["accepted", "rejected", "expired"]);
  if ("status" in body && !("closed_at" in body)) {
    if (TERMINAL.has(body.status) && !TERMINAL.has(before.status)) patch.closed_at = new Date().toISOString();
    else if (!TERMINAL.has(body.status) && TERMINAL.has(before.status)) patch.closed_at = null;
  }
  patch.updated_at = new Date().toISOString();

  if ("header_discount_pct" in body) patch.header_discount_pct = clampPct(body.header_discount_pct);
  if ("tax_pct" in body) patch.tax_pct = clampPct(body.tax_pct);
  if ("shipping_amount" in body) patch.shipping_amount = clampAmount(body.shipping_amount);
  // PDF options (0118): presentation only, stored as null when default.
  if ("print_options" in body) {
    const po = parsePrintOptions(body.print_options);
    patch.print_options = isDefaultPrintOptions(po) ? null : po;
  }

  type CleanLine = {
    id: string; tenant_id: string; standard_quote_id: string; sl_no: string; description: string; uom: string | null;
    qty: number; rate: number; discount_pct: number; amount: number; product_id: string | null; pricing_document_id: string | null;
    group_id: string | null; group_label: string | null; group_type: string | null;
    break_of: string | null; break_qty: number | null; is_selected: boolean; show_on_pdf: boolean;
    rfq_line_id: string | null; unit_cost?: number | null;
  };
  let cleanLines: CleanLine[] | null = null;
  if (Array.isArray(body.lines)) {
    type RawLine = {
      local_id?: string; sl_no?: string; description: string; uom?: string; qty?: string; rate?: string; discount_pct?: string;
      product_id?: string | null; pricing_document_id?: string | null;
      group_id?: string | null; group_label?: string | null; group_type?: string | null;
      break_of?: string | null; break_qty?: number | null; is_selected?: boolean; show_on_pdf?: boolean;
      rfq_line_id?: string | null; unit_cost?: unknown;
    };
    const raw: RawLine[] = body.lines.filter((l: { description?: string }) => l?.description?.trim()).slice(0, 200);
    // Foreign ids from the body (0114): products verified against the
    // tenant, pricing flags derived from the verified document below.
    const knownProducts = await verifiedProductIds(supabase, tenantId, raw);
    const knownRfqLines = await verifiedRfqLineIds(supabase, tenantId, raw);
    const withAmounts = raw.map((l, i) => {
        const qty = Math.max(0, parseFloat(l.qty ?? "") || 1);
        const rate = Math.max(0, parseFloat(l.rate ?? "") || 0);
        const discountPct = Math.max(0, Math.min(100, parseFloat(l.discount_pct ?? "") || 0));
        return {
          local_id: typeof l.local_id === "string" && l.local_id ? l.local_id : undefined,
          tenant_id: tenantId,
          standard_quote_id: id,
          sl_no: l.sl_no || String(i + 1),
          description: String(l.description),
          uom: l.uom || null,
          qty, rate, discount_pct: discountPct,
          amount: qty * rate * (1 - discountPct / 100),
          product_id: l.product_id && knownProducts.has(l.product_id) ? l.product_id : null,
          pricing_document_id: typeof l.pricing_document_id === "string" && l.pricing_document_id ? l.pricing_document_id : null,
          group_id: typeof l.group_id === "string" && l.group_id ? l.group_id : null,
          group_label: typeof l.group_label === "string" && l.group_label ? l.group_label : null,
          group_type: l.group_type === "alternative" ? "alternative" : null,
          break_of: typeof l.break_of === "string" && l.break_of ? l.break_of : null,
          break_qty: typeof l.break_qty === "number" && Number.isFinite(l.break_qty) ? l.break_qty : null,
          is_selected: l.is_selected !== false,
          show_on_pdf: l.show_on_pdf !== false,
          rfq_line_id: l.rfq_line_id && knownRfqLines.has(l.rfq_line_id) ? l.rfq_line_id : null,
          ...("unit_cost" in l ? { unit_cost: parseUnitCost(l.unit_cost) } : {}),
        };
      });
    // local_id/break_of/group_id/is_selected decide real money -- resolved
    // and recomputed server-side by resolveLineIdsAndSelection, never
    // trusted as-is from the client.
    cleanLines = resolveLineIdsAndSelection(withAmounts);
    patch.subtotal = cleanLines.filter((l) => l.is_selected).reduce((s, l) => s + l.amount, 0);
  }

  if ("header_discount_pct" in patch || "tax_pct" in patch || "shipping_amount" in patch || "subtotal" in patch) {
    const effectiveSubtotal = (patch.subtotal as number | undefined) ?? before.subtotal;
    const effectiveDiscountPct = (patch.header_discount_pct as number | undefined) ?? before.header_discount_pct;
    const effectiveTaxPct = (patch.tax_pct as number | undefined) ?? before.tax_pct;
    const effectiveShipping = (patch.shipping_amount as number | undefined) ?? before.shipping_amount;
    patch.total = computeStandardQuoteTotals(effectiveSubtotal, effectiveDiscountPct, effectiveTaxPct, effectiveShipping).total;
  }

  // Tolerates 0118 pending (print_options column missing), like the lines.
  const { error: uErr } = await writeHeaderTolerant(patch, async (row) => await supabase.from("standard_quotes").update(row).eq("id", id).eq("tenant_id", tenantId));
  if (uErr) return NextResponse.json({ error: uErr.message }, { status: 500 });

  if (cleanLines) {
    const { error: dErr } = await supabase.from("standard_quote_lines").delete().eq("standard_quote_id", id).eq("tenant_id", tenantId);
    if (dErr) return NextResponse.json({ error: dErr.message }, { status: 500 });
    if (cleanLines.length > 0) {
      const derived = await derivePricingFlags(supabase, tenantId, cleanLines);
      const { error: iErr } = await insertLinesTolerant(supabase, "standard_quote_lines", derived.ok ? withPricingColumns(cleanLines, derived.flagsByDocument) : cleanLines);
      if (iErr) return NextResponse.json({ error: iErr.message }, { status: 500 });
    }
  }

  const { data: updated } = await supabase.from("standard_quotes").select("*").eq("id", id).eq("tenant_id", tenantId).single();

  // updated_at changes on every save by definition -- keep it out of the audit diff.
  const { updated_at: _updatedAt, ...diffPatch } = patch;
  const headerChanges = diffForLog("standard_quotes", before as Record<string, unknown>, diffPatch);
  const lineChanges = cleanLines
    ? diffLineItems(
        (beforeLines ?? []).map((l): LineSnapshot => ({ label: l.description, qty: l.qty, rate: l.rate, amount: l.amount })),
        cleanLines.map((l): LineSnapshot => ({ label: l.description, qty: l.qty, rate: l.rate, amount: l.amount }))
      )
    : [];
  const changes = [...headerChanges, ...lineChanges];

  if (changes.length > 0) {
    const user = await getAuthUser();
    await logChange(supabase, {
      tenantId, objectType: "standard_quotes", objectId: id, objectLabel: (updated as { ref?: string })?.ref ?? null,
      action: "update", actorId: user?.id, actorEmail: user?.email, changes,
    });
  }

  if ("status" in body && body.status !== before.status) {
    const u = await getAuthUser();
    const ctx = {
      quoteId: id, objectType: "standard_quote" as const, ref: (updated as { ref?: string } | null)?.ref ?? null,
      accountId: before.account_id as string | null, contactId: ((updated as { contact_id?: string | null } | null)?.contact_id ?? before.contact_id) as string | null,
      actorId: u?.id,
    };
    await emitQuoteStatusChanged(tenantId, { ...ctx, from: before.status as string, to: String(body.status) });
    if (body.status === "sent") await emitQuoteSent(tenantId, ctx);
    if (body.status === "accepted") await emitQuoteAccepted(tenantId, { ...ctx, total: (updated as { total?: number } | null)?.total ?? null });
    const outcome = outcomeForStatus(String(body.status));
    // Only a workspace with the integration middleware flag gets the awarded/rejected
    // event and the ERP dispatch, so every other workspace behaves exactly as before.
    if (outcome && features.integration_middleware) {
      await emitQuoteOutcome(tenantId, { ...ctx, outcome, total: (updated as { total?: number } | null)?.total ?? null });
      // Send the outcome to the ERP after this response.
      scheduleQuoteDispatch(tenantId, id, u?.id ?? null);
    }
  }

  // A deal's amount follows its latest quote (§4.4): refresh the deal this
  // quote belongs to now, and the one it just left.
  const dealIds = [...new Set([before.opportunity_id, (updated as { opportunity_id?: string | null } | null)?.opportunity_id].filter((x): x is string => !!x))];
  if (dealIds.length > 0) {
    const stages = opportunityStages((await getTenant())?.config);
    const admin = createAdminSupabase();
    await Promise.all(dealIds.map((oid) => refreshOpportunityDerived(admin, tenantId, oid, stages)));

    // An accepted quote wins its deal (only if the deal is still open; a won, lost or dropped
    // deal is never reopened or touched). Rejected changes nothing on the deal.
    const dealId = (updated as { opportunity_id?: string | null } | null)?.opportunity_id;
    if (features.pipeline && dealId && "status" in body && body.status === "accepted" && before.status !== "accepted") {
      const u = await getAuthUser();
      await closeOpportunityAsWon(admin, {
        tenantId, opportunityId: dealId, stages, actor: { id: u?.id, email: u?.email },
        reason: `Quote ${(updated as { ref?: string } | null)?.ref ?? ""} accepted`.trim(),
      });
    }
  }

  return NextResponse.json(updated);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (!(await tenantHasFeature(supabase, tenantId, "standard_quotes"))) {
    return NextResponse.json({ error: "Standard Quotes isn't enabled for your workspace" }, { status: 403 });
  }

  const { id } = await params;
  const { data: quote } = await supabase.from("standard_quotes").select("ref, status").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!quote) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (quote.status !== "draft") {
    return NextResponse.json({ error: "Only draft quotes can be deleted" }, { status: 409 });
  }
  // An issued quotation has revisions that are the record of what was offered: it stays.
  const { data: issued } = await supabase.from("standard_quotes").select("current_revision").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (issued && (issued as { current_revision?: number | null }).current_revision != null) {
    return NextResponse.json({ error: "A quotation that has been issued cannot be deleted" }, { status: 409 });
  }

  const { error } = await supabase.from("standard_quotes").delete().eq("id", id).eq("tenant_id", tenantId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const user = await getAuthUser();
  await logChange(supabase, {
    tenantId, objectType: "standard_quotes", objectId: id, objectLabel: quote.ref,
    action: "delete", actorId: user?.id, actorEmail: user?.email,
  });

  return new NextResponse(null, { status: 204 });
}
