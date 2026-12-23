import { NextResponse, type NextRequest } from "next/server";
import { refInTenant } from "@/lib/tenantRef";
import { revalidateTag } from "next/cache";
import { requireTenantUser, getAuthUser } from "@/lib/supabase-server";
import { firstFreeRef, nextSeqFromRefs } from "@/lib/refSeq";
import { diffForLog, logChange } from "@/lib/changeLog";
import { emitCaseCreated } from "@/lib/events/emitters";

export async function POST(request: NextRequest) {
  let supabase, tenantId;
  try {
    ({ supabase, tenantId } = await requireTenantUser());
  } catch (e: unknown) {
    const err = e as { status: number; message: string };
    return NextResponse.json({ error: err.message }, { status: err.status });
  }

  const body = await request.json();
  const { account_id, type, equipment_label, complaint, symptom, asset_ids, assigned_to } = body;
  const cleanAssetIds: string[] = Array.isArray(asset_ids) ? asset_ids.filter(Boolean) : [];

  if (!account_id || !type || !equipment_label || !complaint) {
    return NextResponse.json(
      { error: "account_id, type, equipment_label and complaint are required" },
      { status: 400 },
    );
  }

  // Verify account belongs to this tenant
  const { data: acct } = await supabase
    .from("accounts").select("id").eq("id", account_id).eq("tenant_id", tenantId).maybeSingle();
  if (!acct) return NextResponse.json({ error: "Account not found" }, { status: 404 });
  if (!(await refInTenant(supabase, "technicians", assigned_to, tenantId))) {
    return NextResponse.json({ error: "Technician not found" }, { status: 404 });
  }

  // asset_ids comes straight from the request body -- verify each belongs to
  // this tenant before it's linked, same pattern as the invoices route uses
  // for its foreign ids. Without this, a tenant-A caller could splice in a
  // tenant-B asset id and have it fetched (with no tenant filter) wherever
  // this case's assets are displayed.
  if (cleanAssetIds.length > 0) {
    const { data: verifiedAssets } = await supabase.from("assets").select("id").in("id", cleanAssetIds).eq("tenant_id", tenantId);
    if (!verifiedAssets || verifiedAssets.length !== new Set(cleanAssetIds).size) {
      return NextResponse.json({ error: "One or more assets not found" }, { status: 404 });
    }
  }

  // Generate ref: CS-YYYY-XXXX (sequential within tenant). Highest existing
  // ref + 1 (not count + 1 -- a deleted case would otherwise make the "next"
  // ref collide with a still-existing one forever), then probe forward to a
  // genuinely free ref. See refSeq.ts for both rationales.
  const year = new Date().getFullYear();
  const { data: refRows } = await supabase
    .from("service_cases")
    .select("ref")
    .eq("tenant_id", tenantId)
    .order("intake_at", { ascending: false })
    .limit(1000);
  const seq = nextSeqFromRefs((refRows ?? []).map((r) => r.ref as string), /^CS-\d{4}-(\d+)$/);
  const ref = await firstFreeRef(supabase, "service_cases", tenantId, (s) => `CS-${year}-${String(s).padStart(4, "0")}`, seq);

  const { data, error } = await supabase
    .from("service_cases")
    .insert({
      tenant_id: tenantId,
      account_id,
      ref,
      type,
      status: "intake",
      equipment_label,
      complaint,
      symptom: symptom || null,
      asset_id: cleanAssetIds[0] ?? null,
      asset_ids: cleanAssetIds,
      assigned_to: assigned_to || null,
      intake_at: new Date().toISOString(),
      has_loaner: false,
    })
    .select("id, ref")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  revalidateTag("accounts", { expire: 0 });
  revalidateTag("cases", { expire: 0 });

  const user = await getAuthUser();
  await logChange(supabase, {
    tenantId, objectType: "cases", objectId: data.id, objectLabel: data.ref,
    action: "create", actorId: user?.id, actorEmail: user?.email,
    changes: diffForLog("cases", {}, { account_id, type, equipment_label, complaint, symptom, assigned_to }),
  });
  await emitCaseCreated(tenantId, { caseId: data.id, ref: data.ref, type, accountId: account_id, actorId: user?.id });

  return NextResponse.json(data, { status: 201 });
}
