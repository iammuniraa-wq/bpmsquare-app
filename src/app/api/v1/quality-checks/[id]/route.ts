import { authorizeApi, jsonOk } from "../../_auth";
import { createAdminSupabase } from "@/lib/supabase-server";

// One quality check. Scope "quality_checks" (explicit scope only). No photo, signature or person.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(req, "quality_checks");
  if ("error" in auth) return auth.error;
  const { tenantId } = auth;
  const { id } = await params;
  const admin = createAdminSupabase();
  const { data, error } = await admin
    .from("quality_checks")
    .select("id, ref, template_name, stage, status, outcome, check_date, project_id, project_label, place_label, source_ref, rfi_status, custom_data, created_at, updated_at")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) return Response.json({ error: "Could not read it" }, { status: 500 });
  if (!data) return Response.json({ error: "Not found" }, { status: 404 });
  const { data: subjects } = await admin.from("quality_subjects").select("label, element_item_id, piece_no, outcome").eq("tenant_id", tenantId).eq("owner_type", "check").eq("owner_id", id).order("position");
  const self = `/api/v1/quality-checks/${id}`;
  return jsonOk({ data: { ...data, subjects: subjects ?? [], _links: { self } }, _links: { self } });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
