import { authorizeApi, jsonOk } from "../../_auth";
import { loadLogisticsDocForApi } from "@/lib/api/logisticsRows";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(req, "goods-receipts");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  const data = await loadLogisticsDocForApi(auth.tenantId, "goods_receipt", id);
  if (!data) return Response.json({ error: "Not found" }, { status: 404 });
  return jsonOk({ data, _links: { self: `/api/v1/goods-receipts/${id}` } });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
