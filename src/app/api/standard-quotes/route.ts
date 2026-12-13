import { parseUnitCost } from "@/lib/sales/lineMargin";
import { NextResponse, type NextRequest } from "next/server";
import { requireTenantUser, getAuthUser } from "@/lib/supabase-server";
import { tenantHasFeature, getTenant } from "@/lib/tenant";
import { createAdminSupabase } from "@/lib/supabase-server";
import { opportunityStages } from "@/lib/sales/opportunity";
import { refreshOpportunityDerived } from "@/lib/sales/opportunityServer";
import { generateNextStandardQuoteRef } from "@/lib/standardQuoteRef";
import { diffForLog, logChange } from "@/lib/changeLog";
import { computeStandardQuoteTotals, clampPct, clampAmount } from "@/lib/standardQuoteTotals";
import { derivePricingFlags, withPricingColumns, insertLinesTolerant, verifiedProductIds, verifiedRfqLineIds, resolveLineIdsAndSelection, writeHeaderTolerant } from "@/lib/pricing/quoteLineFlags";
import { parsePrintOptions, isDefaultPrintOptions } from "@/lib/sales/printOptions";
import { emitQuoteCreated } from "@/lib/events/emitters";
import { cfOnly } from "@/lib/customData";
import { readDocFields } from "@/lib/sales/standardQuoteDocFields";

export async function GET(request: NextRequest) {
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

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const accountId = searchParams.get("account_id");

  let query = supabase.from("standard_quotes").select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false });
  if (status) query = query.eq("status", status);
  if (accountId) query = query.eq("account_id", accountId);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

export async function POST(request: NextRequest) {
  let supabase, tenantId, userId;
  try {
    ({ supabase, tenantId, userId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (!(await tenantHasFeature(supabase, tenantId, "standard_quotes"))) {
    return NextResponse.json({ error: "Standard Quotes isn't enabled for your workspace" }, { status: 403 });
  }

  const body = await request.json();
  const { account_id, contact_id, valid_until, terms, notes, lines, template_id, intro_text, inquiry_date } = body;
  const headerDiscountPct = clampPct(body.header_discount_pct);
  const taxPct = clampPct(body.tax_pct);
  const shippingAmount = clampAmount(body.shipping_amount);

  if (!account_id) {
    return NextResponse.json({ error: "account_id is required" }, { status: 400 });
  }

  const { data: acct } = await supabase.from("accounts").select("id").eq("id", account_id).eq("tenant_id", tenantId).maybeSingle();
  if (!acct) return NextResponse.json({ error: "Account not found" }, { status: 404 });

  if (contact_id) {
    const { data: contact } = await supabase.from("contacts").select("id").eq("id", contact_id).eq("tenant_id", tenantId).maybeSingle();
    if (!contact) return NextResponse.json({ error: "Contact not found" }, { status: 404 });
  }

  let templateId: string | null = null;
  if (template_id) {
    const { data: tmpl } = await supabase.from("standard_quote_templates").select("id").eq("id", template_id).eq("tenant_id", tenantId).maybeSingle();
    if (!tmpl) return NextResponse.json({ error: "Template not found" }, { status: 404 });
    templateId = tmpl.id;
  } else {
    const { data: defaultTmpl } = await supabase.from("standard_quote_templates").select("id").eq("tenant_id", tenantId).eq("is_default", true).maybeSingle();
    templateId = defaultTmpl?.id ?? null;
  }

  // product_id / pricing_document_id (0114) are foreign ids from the body:
  // a product must be this tenant's, the flags are derived from the
  // verified document, never trusted from the client. group_id/group_type/
  // break_of/is_selected (0116, alternative option groups and quantity
  // breaks) determine which lines count toward the total -- local_id/
  // break_of are resolved to this insert's real row ids, and is_selected
  // is recomputed, by resolveLineIdsAndSelection rather than trusted from
  // the client, since together they decide real money.
  const rawLines: { local_id?: string; description?: string; sl_no?: string; uom?: string; qty?: string; rate?: string; discount_pct?: string; product_id?: string | null; pricing_document_id?: string | null; group_id?: string | null; group_label?: string | null; group_type?: string | null; break_of?: string | null; break_qty?: number | null; is_selected?: boolean; show_on_pdf?: boolean; rfq_line_id?: string | null; unit_cost?: unknown }[] =
    Array.isArray(lines) ? lines.filter((l) => l?.description?.trim()).slice(0, 200) : [];
  const knownProducts = await verifiedProductIds(supabase, tenantId, rawLines);
  const knownRfqLines = await verifiedRfqLineIds(supabase, tenantId, rawLines);
  const withAmounts = rawLines.map((l, i) => {
    const qty = Math.max(0, parseFloat(l.qty ?? "") || 1);
    const rate = Math.max(0, parseFloat(l.rate ?? "") || 0);
    const discountPct = Math.max(0, Math.min(100, parseFloat(l.discount_pct ?? "") || 0));
    return {
      local_id: typeof l.local_id === "string" && l.local_id ? l.local_id : undefined,
      tenant_id: tenantId,
      sl_no: l.sl_no || String(i + 1),
      description: String(l.description),
      uom: l.uom || null,
      qty,
      rate,
      discount_pct: discountPct,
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
  const cleanLines = resolveLineIdsAndSelection(withAmounts);

  const subtotal = cleanLines.filter((l) => l.is_selected).reduce((s, l) => s + l.amount, 0);
  const totals = computeStandardQuoteTotals(subtotal, headerDiscountPct, taxPct, shippingAmount);

  // PDF options (0118): presentation only, stored as null when default.
  const printOptions = parsePrintOptions(body.print_options);

  // The deal this quote is for (0120, optional) -- verified before use.
  let opportunityId: string | null = null;
  if (typeof body.opportunity_id === "string" && body.opportunity_id) {
    const { data: opp } = await supabase.from("opportunities").select("id").eq("id", body.opportunity_id).eq("tenant_id", tenantId).maybeSingle();
    if (!opp) return NextResponse.json({ error: "Deal not found" }, { status: 404 });
    opportunityId = opp.id;
  }

  // Framed-document fields (0251): project title, subject, issuing entity, per-quotation sections, source. Verified against
  // the tenant; a database without 0251 simply drops the columns (writeHeaderTolerant).
  const docs = await readDocFields(supabase, tenantId, body, { templateId, allowSource: true });
  if (!docs.ok) return NextResponse.json({ error: docs.error }, { status: docs.status });

  const baseInsert = {
    ...docs.fields,
    print_options: isDefaultPrintOptions(printOptions) ? null : printOptions,
    opportunity_id: opportunityId,
    tenant_id: tenantId,
    account_id,
    contact_id: contact_id || null,
    status: "draft",
    valid_until: valid_until || null,
    inquiry_date: typeof inquiry_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(inquiry_date) ? inquiry_date : null,
    terms: terms || null,
    notes: notes || null,
    intro_text: intro_text || null,
    header_discount_pct: headerDiscountPct,
    tax_pct: taxPct,
    shipping_amount: shippingAmount,
    subtotal,
    total: totals.total,
    created_by: userId,
    template_id: templateId,
    // Tenant fields (0209): cf_ keys only; dropped by writeHeaderTolerant while 0209 is pending.
    ...(Object.keys(cfOnly(body.custom_data) ?? {}).length > 0 ? { custom_data: cfOnly(body.custom_data) } : {}),
  };

  let quote: { id: string; ref: string } | null = null;
  let qErr: { message: string; code?: string } | null = null;
  for (let attempt = 0; attempt < 3 && !quote; attempt++) {
    const ref = await generateNextStandardQuoteRef(supabase, tenantId);
    // Tolerates 0118 pending (print_options column missing) the way the
    // line insert tolerates its own pending columns.
    const result = await writeHeaderTolerant({ ...baseInsert, ref }, async (row) => await supabase.from("standard_quotes").insert(row).select("id, ref").single());
    if (!result.error) {
      quote = result.data;
    } else if (result.error.code === "23505") {
      qErr = result.error;
      continue;
    } else {
      qErr = result.error;
      break;
    }
  }

  if (!quote) return NextResponse.json({ error: qErr?.message ?? "Failed to create quote" }, { status: 500 });

  if (cleanLines.length > 0) {
    const rows = cleanLines.map((l) => ({ ...l, standard_quote_id: quote!.id }));
    const derived = await derivePricingFlags(supabase, tenantId, rows);
    const { error: linesErr } = await insertLinesTolerant(supabase, "standard_quote_lines", derived.ok ? withPricingColumns(rows, derived.flagsByDocument) : rows);
    if (linesErr) return NextResponse.json({ error: linesErr.message }, { status: 500 });
  }

  const user = await getAuthUser();
  await logChange(supabase, {
    tenantId, objectType: "standard_quotes", objectId: quote.id, objectLabel: quote.ref,
    action: "create", actorId: user?.id, actorEmail: user?.email,
    changes: diffForLog("standard_quotes", {}, { account_id, contact_id, valid_until, total: subtotal }),
  });
  await emitQuoteCreated(tenantId, { quoteId: quote.id, objectType: "standard_quote", ref: quote.ref, total: totals.total, accountId: account_id, actorId: user?.id });
  if (opportunityId) {
    await refreshOpportunityDerived(createAdminSupabase(), tenantId, opportunityId, opportunityStages((await getTenant())?.config));
  }

  return NextResponse.json(quote, { status: 201 });
}
