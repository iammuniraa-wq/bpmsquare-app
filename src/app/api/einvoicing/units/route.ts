import { NextResponse, type NextRequest } from "next/server";
import { isSchemaPending } from "@/lib/marketing/pending";
import { pendingResponse, logUnit, sellerOf, zatcaAdminGuard } from "@/lib/einvoicing/zatca/routeGuard";
import { UNITS, UNIT_PUBLIC_COLUMNS } from "@/lib/einvoicing/zatca/supabaseStore";
import { sellerFromEntity } from "@/lib/einvoicing/parties";
import { sellerIssues, unitView } from "@/lib/einvoicing/zatca/units";
import type { UnitRow } from "@/lib/einvoicing/zatca/types";
import { sandboxVatProblem, type ZatcaEnvironment } from "@/lib/einvoicing/zatca/env";

// ZATCA units of the workspace (design 8.1).
//   GET  -> { units: UnitView[], sellers: [{ key, name, issues, sandboxProblem }] }   never a key, token, CSR or certificate body
//   POST { seller_key, environment?, invoice_types?, location?, industry? } -> a draft unit, then onboard it
// Admin only; 404 without e-invoicing; 503 with needsDatabaseUpdate while 0295 is pending.

export const dynamic = "force-dynamic";

const ENVIRONMENTS: ZatcaEnvironment[] = ["sandbox", "simulation", "production"];
const TYPES = ["1100", "1000", "0100"] as const;

export async function GET(): Promise<NextResponse> {
  const g = await zatcaAdminGuard();
  if ("error" in g) return g.error;
  const { data, error } = await g.admin.from(UNITS).select(UNIT_PUBLIC_COLUMNS).eq("tenant_id", g.tenantId).order("created_at", { ascending: false });
  const sellers = g.tenant.entities.map((e) => {
    const s = sellerFromEntity(e);
    return { key: e.id, name: s.name ?? e.short_name ?? e.id, issues: sellerIssues(s), sandboxProblem: sandboxVatProblem("sandbox", s.vat_number) };
  });
  if (error) {
    if (isSchemaPending(error)) return NextResponse.json({ units: [], sellers, needsDatabaseUpdate: true });
    return NextResponse.json({ error: "Could not read the units." }, { status: 500 });
  }
  return NextResponse.json({ units: ((data ?? []) as unknown as UnitRow[]).map((u) => unitView(u)), sellers });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const g = await zatcaAdminGuard();
  if ("error" in g) return g.error;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const sellerKey = typeof body.seller_key === "string" ? body.seller_key : "";
  const seller = sellerOf(g.tenant, sellerKey);
  if (!seller) return NextResponse.json({ error: "Pick one of your company entities." }, { status: 422 });
  const environment = (ENVIRONMENTS as string[]).includes(String(body.environment)) ? (body.environment as ZatcaEnvironment) : "sandbox";
  const vatProblem = sandboxVatProblem(environment, seller.vat_number);
  if (vatProblem) return NextResponse.json({ error: vatProblem }, { status: 422 });
  const invoiceTypes = (TYPES as readonly string[]).includes(String(body.invoice_types)) ? String(body.invoice_types) : "1100";
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

  const { data: existing, error: readError } = await g.admin.from(UNITS).select(UNIT_PUBLIC_COLUMNS).eq("tenant_id", g.tenantId).eq("seller_key", sellerKey);
  if (readError) return isSchemaPending(readError) ? pendingResponse() : NextResponse.json({ error: "Could not read the units." }, { status: 500 });
  const rows = (existing ?? []) as unknown as UnitRow[];
  const same = rows.find((u) => u.environment === environment);
  if (same) {
    if (same.status === "disconnected") {
      const { error } = await g.admin.from(UNITS).update({ status: "draft", step: "csr", invoice_types: invoiceTypes, last_error: null, updated_at: new Date().toISOString() }).eq("id", same.id).eq("tenant_id", g.tenantId);
      if (error) return NextResponse.json({ error: "Could not reopen the unit." }, { status: 500 });
      return NextResponse.json({ unit: unitView({ ...same, status: "draft", step: "csr", invoice_types: invoiceTypes as UnitRow["invoice_types"] }) });
    }
    return NextResponse.json({ unit: unitView(same) });
  }

  // A seller keeps one current unit; a unit for another environment waits beside it until it is connected (onboard route).
  const hasCurrent = rows.some((u) => u.is_current);
  const { data, error } = await g.admin.from(UNITS).insert({
    tenant_id: g.tenantId, seller_key: sellerKey, environment, is_current: !hasCurrent, status: "draft", step: "csr",
    invoice_types: invoiceTypes, location: text(body.location, 120) ?? seller.address.city, industry: text(body.industry, 120),
    vat_number: seller.vat_number, created_by: g.userId,
  }).select(UNIT_PUBLIC_COLUMNS).single();
  if (error) return isSchemaPending(error) ? pendingResponse() : NextResponse.json({ error: "Could not create the unit." }, { status: 500 });
  const unit = data as unknown as UnitRow;
  await logUnit(g, unit, `Unit created (${environment})`, seller.name);
  return NextResponse.json({ unit: unitView(unit) }, { status: 201 });
}
