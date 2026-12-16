import { NextResponse, type NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-server";
import { logChange, diffForLog } from "@/lib/changeLog";
import { linkEstimateToEmail } from "@/lib/inbox/estimateLink";
import { validateTemplate } from "@/lib/estimator/template";
import { parseEstimateCreate, parseListParams, isUuid } from "@/lib/estimator/requests";
import {
  estimatorAccess, errorResponse, pendingResponse, isMissingRelation, listEstimates, loadTemplate, templateBody,
  verifyForeignIds, insertEstimate, recomputeEstimate, loadTenantMeta, PENDING_MESSAGE,
} from "@/lib/estimator/server";

// Estimates (0131, docs/estimator-architecture.md).
//
// GET  /api/estimates?q=&status=&account_id=&template_id=&sort=&dir=&page=&page_size=
//   -> { estimates, total, page, page_size, pages, pending_migration? }
// POST /api/estimates { name, template_id, account_id?, contact_id?, params?, margin_pct?, notes?, custom_data? }
//   -> 201 { id, ref, estimate, lines, totals, warnings }; the estimate is computed
//      on creation, and an estimate whose inputs do not compute is not created.

export async function GET(req: NextRequest) {
  try {
    const ctx = await estimatorAccess("view");
    const p = parseListParams(req.nextUrl.searchParams);
    const r = await listEstimates(ctx.supabase, ctx.tenantId, p);
    return NextResponse.json({
      estimates: r.rows, total: r.total, page: p.page, page_size: p.page_size,
      pages: Math.max(1, Math.ceil(r.total / p.page_size)),
      ...(r.missing ? { pending_migration: true } : {}),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await estimatorAccess("create");
    const { supabase, tenantId, userId, email, role } = ctx;
    const raw = await req.json().catch(() => null);
    const parsed = parseEstimateCreate(raw);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 422 });
    const v = parsed.value;

    // An estimate made for a tender deal (GCC tender deals, slice 3c-1). Absent for every standard estimate, which is then untouched.
    const rawDeal = (raw as { opportunity_id?: unknown } | null)?.opportunity_id;
    let dealId: string | null = null;
    let dealIsTender = true;
    let dealCustomer: { account_id: string | null; contact_id: string | null } | null = null;
    if (rawDeal !== undefined && rawDeal !== null && rawDeal !== "") {
      if (!isUuid(rawDeal)) return NextResponse.json({ error: "opportunity_id must be an id." }, { status: 422 });
      const { openTenderDealRequest } = await import("@/lib/tender/dealAccess");
      const gate = await openTenderDealRequest(rawDeal, false);
      if (gate.ok) {
        dealId = gate.req.opp.id;
        dealCustomer = { account_id: gate.req.opp.account_id ?? null, contact_id: gate.req.opp.contact_id ?? null };
      } else {
        // Not a tender deal: a standard deal of THIS workspace may still be linked (the estimate started from its line's "Price with estimate").
        const { standardDealFor } = await import("@/lib/estimator/dealLineServer");
        const opp = await standardDealFor(createAdminSupabase(), { supabase, tenantId, userId, role }, rawDeal);
        if (!opp) return NextResponse.json({ error: "Deal not found." }, { status: 404 });
        dealId = opp.id;
        dealIsTender = false;
        dealCustomer = { account_id: opp.account_id ?? null, contact_id: opp.contact_id ?? null };
      }
    }

    // An estimate made from a contract project's Estimates tab: the project must be one of this workspace's own.
    const rawProject = (raw as { project_id?: unknown } | null)?.project_id;
    let projectId: string | null = null;
    let projectAccount: string | null = null;
    if (rawProject !== undefined && rawProject !== null && rawProject !== "") {
      if (!isUuid(rawProject)) return NextResponse.json({ error: "project_id must be an id." }, { status: 422 });
      const { data: proj } = await supabase.from("contract_projects").select("id, account_id").eq("id", rawProject).eq("tenant_id", tenantId).maybeSingle();
      if (!proj) return NextResponse.json({ error: "Project not found." }, { status: 404 });
      projectId = (proj as { id: string }).id;
      projectAccount = (proj as { account_id: string | null }).account_id;
    }

    const bad = await verifyForeignIds(supabase, tenantId, { account_id: v.account_id, contact_id: v.contact_id });
    if (bad) return NextResponse.json({ error: bad }, { status: 404 });

    // An estimate made for a tender is for the tender's own customer unless the request names one. The deal's ids are checked against
    // this workspace like any other; one that does not resolve is left off rather than blocking the estimate.
    let accountId = v.account_id;
    let contactId = v.contact_id;
    if (dealCustomer && !accountId) {
      const acct = dealCustomer.account_id && !(await verifyForeignIds(supabase, tenantId, { account_id: dealCustomer.account_id })) ? dealCustomer.account_id : null;
      accountId = acct;
      if (acct && !contactId && dealCustomer.contact_id && !(await verifyForeignIds(supabase, tenantId, { contact_id: dealCustomer.contact_id }))) contactId = dealCustomer.contact_id;
    }

    if (projectId && !accountId && projectAccount && !(await verifyForeignIds(supabase, tenantId, { account_id: projectAccount }))) accountId = projectAccount;

    const tpl = await loadTemplate(supabase, tenantId, v.template_id);
    if (tpl.missing) return pendingResponse();
    if (!tpl.data) return NextResponse.json({ error: "Template not found." }, { status: 404 });
    if (!tpl.data.is_active) return NextResponse.json({ error: "This template is inactive; choose another or reactivate it." }, { status: 409 });
    const valid = validateTemplate(templateBody(tpl.data));
    if (!valid.ok) return NextResponse.json({ error: "This template has problems and cannot be used yet.", issues: valid.issues }, { status: 422 });

    const meta = await loadTenantMeta(tenantId);
    const { data: created, error } = await insertEstimate(supabase, tenantId, {
      tenant_id: tenantId, name: v.name, account_id: accountId, contact_id: contactId,
      template_id: tpl.data.id, template_version: tpl.data.version, status: "draft",
      params: v.params, currency: meta.currency, margin_pct: v.margin_pct, notes: v.notes,
      custom_data: Object.keys(v.custom_data).length > 0 ? v.custom_data : null, created_by: userId,
      ...(dealId ? { opportunity_id: dealId } : {}),
      ...(projectId ? { project_id: projectId } : {}),
    });
    if (error || !created) {
      const code = (error as { code?: string } | null)?.code;
      if (projectId && (code === "42703" || code === "PGRST204")) return NextResponse.json({ error: "Estimates from a project need a database update (0276_project_estimates_rfqs.sql).", pending_migration: true }, { status: 503 });
      if (isMissingRelation(error)) return NextResponse.json({ error: PENDING_MESSAGE, pending_migration: true }, { status: 503 });
      return NextResponse.json({ error: error?.message ?? "Insert failed" }, { status: 500 });
    }

    const calc = await recomputeEstimate(ctx, created.id);
    if (!calc.ok) {
      // Nothing is left half-made: an estimate whose inputs do not compute is removed.
      await supabase.from("estimates").delete().eq("id", created.id).eq("tenant_id", tenantId);
      return NextResponse.json({ error: calc.error, issues: calc.issues }, { status: calc.status });
    }

    await logChange(supabase, {
      tenantId, objectType: "estimates", objectId: created.id, objectLabel: created.ref ?? created.name,
      action: "create", actorId: userId, actorEmail: email,
      changes: [
        ...diffForLog("estimates", {}, { name: v.name, account_id: accountId, template_id: tpl.data.id, margin_pct: v.margin_pct }),
        ...(dealId ? [{ field: dealIsTender ? "Tender deal" : "Deal", from: null, to: dealId }] : []),
        ...(projectId ? [{ field: "Project", from: null, to: projectId }] : []),
      ],
    });
    // Started from the shared Inbox: link the email to this estimate and copy its files across (ignored if the person may not).
    const fromEmail = (raw as { source_email_id?: unknown } | null)?.source_email_id;
    if (fromEmail) await linkEstimateToEmail({ sourceEmailId: fromEmail, estimate: { id: created.id, label: created.ref ?? created.name }, accountId });
    return NextResponse.json({
      id: created.id, ref: created.ref, estimate: calc.estimate, lines: calc.lines, totals: calc.totals,
      warnings: calc.totals.warnings ?? [],
    }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
