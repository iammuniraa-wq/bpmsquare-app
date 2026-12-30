import { authorizeApi, jsonOk } from "../../_auth";
import { loadWarehousesForApi } from "@/lib/api/logisticsRows";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(req, "warehouses");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  const data = (await loadWarehousesForApi(auth.tenantId)).find((w) => (w as { id?: unknown }).id === id);
  if (!data) return Response.json({ error: "Not found" }, { status: 404 });
  return jsonOk({ data, _links: { self: `/api/v1/warehouses/${id}` } });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
