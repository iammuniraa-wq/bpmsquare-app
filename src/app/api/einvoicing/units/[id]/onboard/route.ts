import { NextResponse, type NextRequest } from "next/server";
import { OTP_RE, runOnboarding } from "@/lib/einvoicing/zatca/onboard";
import { logUnit, pendingResponse, sellerOf, unitOr404, zatcaAdminGuard, type ZatcaAdmin } from "@/lib/einvoicing/zatca/routeGuard";
import { UNITS } from "@/lib/einvoicing/zatca/supabaseStore";
import { sellerIssues, unitView } from "@/lib/einvoicing/zatca/units";
import { ZatcaPending, type UnitRow } from "@/lib/einvoicing/zatca/types";

// POST { otp } -> runs (or resumes) onboarding of one unit: key + CSR, compliance CSID, the sample checks, production
// CSID (design 3.3). The one-time code is used for this request only: never stored, never logged, never echoed.

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** A seller has one current unit: the one just connected takes over from the one it replaces (kept as history). */
async function makeCurrent(g: ZatcaAdmin, unit: UnitRow) {
  if (unit.is_current) return;
  await g.admin.from(UNITS).update({ is_current: false, updated_at: new Date().toISOString() }).eq("tenant_id", g.tenantId).eq("seller_key", unit.seller_key).eq("is_current", true);
  await g.admin.from(UNITS).update({ is_current: true, updated_at: new Date().toISOString() }).eq("id", unit.id).eq("tenant_id", g.tenantId);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const g = await zatcaAdminGuard();
  if ("error" in g) return g.error;
  const { id } = await params;
  try {
    const found = await unitOr404(g, id);
    if ("error" in found) return found.error;
    const seller = sellerOf(g.tenant, found.unit.seller_key);
    if (!seller) return NextResponse.json({ error: "This unit's company entity no longer exists." }, { status: 422 });
    const missing = sellerIssues(seller);
    if (missing.length) return NextResponse.json({ error: "Complete the seller's data first.", issues: missing }, { status: 422 });

    const body = (await req.json().catch(() => ({}))) as { otp?: unknown };
    const otp = typeof body.otp === "string" && OTP_RE.test(body.otp.trim()) ? body.otp.trim() : null;
    const result = await runOnboarding(g.store, id, { otp, seller, organizationUnit: found.unit.location });
    if (result.ok && result.unit) {
      await makeCurrent(g, result.unit);
      await logUnit(g, result.unit, `Connected (${result.unit.environment})`, seller.name);
    }
    const unit = (await g.store.getUnit(id)) ?? result.unit;
    return NextResponse.json({
      ok: result.ok, needsOtp: result.needsOtp, lines: result.lines, error: result.error ?? null,
      errors: result.errors ?? [], unit: unit ? unitView(unit) : null,
    }, { status: result.ok ? 200 : 422 });
  } catch (e) {
    if (e instanceof ZatcaPending) return pendingResponse();
    console.error("[zatca] onboarding failed", (e as Error).message);
    return NextResponse.json({ error: "Onboarding stopped unexpectedly. Try again." }, { status: 500 });
  }
}
