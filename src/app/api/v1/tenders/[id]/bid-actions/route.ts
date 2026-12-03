import { authorizeApi } from "../../../_auth";
import { enrichedList } from "../../../_list";
import { createAdminSupabase } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { TENDER_ACTION_FIELDS, loadActionRowsForApi } from "@/lib/tender/technical/apiRows";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The bid breakdown, one row per line found or added: kind, status ('suggested' means nobody has accepted it yet), owner and due date.
// The text quoted from the client's documents is not on it. Nothing yet, or migration 0264 pending, is an empty list.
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

  const rows = await loadActionRowsForApi(admin, tenantId, id);
  return enrichedList(req, rows, TENDER_ACTION_FIELDS, { self: `/api/v1/tenders/${id}/bid-actions` });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
