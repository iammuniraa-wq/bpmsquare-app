import { authorizeApi } from "../_auth";
import { LIST_SOURCES } from "@/lib/api/listSources";
import { enrichedList } from "../_list";

// Logistics. Scope "goods-receipts"; 404 for a workspace without the module. No cost columns, see src/lib/api/logisticsRows.ts.
export async function GET(req: Request) {
  const auth = await authorizeApi(req, "goods-receipts");
  if ("error" in auth) return auth.error;

  const { searchParams } = new URL(req.url);
  const src = LIST_SOURCES.goods_receipts;
  return enrichedList(req, await src.load(auth.tenantId), src.fields, {
    self: "/api/v1/goods-receipts",
    legacyFilters: [{ path: "status", value: searchParams.get("status") }],
  });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
