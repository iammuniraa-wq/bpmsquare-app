import { authorizeApi, jsonOk } from "../../../_auth";
import { createAdminSupabase } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { loadReadinessForApi } from "@/lib/tender/technical/apiRows";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Where the technical bid of one tender stands: the kind of bid, requirement and point counts, and what still blocks the submission, by
// the same rules the screen uses. The reason written to override a block is internal and is not returned.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(req, "tenders");
  if ("error" in auth) return auth.error;
  const { tenantId } = auth;

  const admin = createAdminSupabase();
  if (!(await tenantHasFeature(admin, tenantId, "pipeline")) || !(await tenantHasFeature(admin, tenantId, "technical_bid"))) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const { id } = await params;
  if (!UUID.test(id)) return Response.json({ error: "Not found" }, { status: 404 });
  const { data: tender } = await admin.from("opportunity_tenders").select("opportunity_id").eq("opportunity_id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!tender) return Response.json({ error: "Not found" }, { status: 404 });

  const summary = await loadReadinessForApi(admin, tenantId, id);
  if (!summary) return Response.json({ error: "Not found" }, { status: 404 });
  return jsonOk({
    data: { ...summary, _links: { tender: `/api/v1/tenders/${id}`, requirements: `/api/v1/tenders/${id}/requirements` } },
    _links: { self: `/api/v1/tenders/${id}/bid-readiness` },
  });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
