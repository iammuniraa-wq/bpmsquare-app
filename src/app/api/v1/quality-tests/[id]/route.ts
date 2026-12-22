import { authorizeApi, jsonOk } from "../../_auth";
import { createAdminSupabase } from "@/lib/supabase-server";

// One test sample. Scope "quality_tests" (explicit scope only). No photo, signature or person.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(req, "quality_tests");
  if ("error" in auth) return auth.error;
  const { tenantId } = auth;
  const { id } = await params;
  const admin = createAdminSupabase();
  const { data, error } = await admin
    .from("quality_test_samples")
    .select("id, ref, mix_ref, cast_date, specimen, required_mpa, status, project_id, project_label, custom_data, created_at, ages, specimens_per_age, diameter_mm, height_mm, side_mm, slump_mm, concrete_temp_c, air_temp_c, shift, note")
    .eq("id", id)
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) return Response.json({ error: "Could not read it" }, { status: 500 });
  if (!data) return Response.json({ error: "Not found" }, { status: 404 });
  const { data: results } = await admin.from("quality_test_results").select("age_days, specimen_no, tested_on, weight_g, load_kn, strength_mpa, density_kg_m3").eq("tenant_id", tenantId).eq("sample_id", id).order("age_days").order("specimen_no");
  const self = `/api/v1/quality-tests/${id}`;
  return jsonOk({ data: { ...data, results: results ?? [], _links: { self } }, _links: { self } });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
