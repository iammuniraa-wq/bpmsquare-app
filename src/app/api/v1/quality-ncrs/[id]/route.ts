import { authorizeApi, jsonOk } from "../../_auth";
import { createAdminSupabase } from "@/lib/supabase-server";

// One NCR. Scope "quality_ncrs" (explicit scope only). No photo, signature or person.
// The cost of a defect is internal and deliberately not selected.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(req, "quality_ncrs");
  if ("error" in auth) return auth.error;
  const { tenantId } = auth;
  const { id } = await params;
  const admin = createAdminSupabase();
  const { data, error } = await admin
    .from("quality_ncrs")
    .select("id, ref, title, status, against_dept, cause, disposition, hold, project_id, project_label, correction_target, corrective_target, closed_at, custom_data, created_at, updated_at")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) return Response.json({ error: "Could not read it" }, { status: 500 });
  if (!data) return Response.json({ error: "Not found" }, { status: 404 });
  const self = `/api/v1/quality-ncrs/${id}`;
  return jsonOk({ data: { ...data, _links: { self } }, _links: { self } });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
