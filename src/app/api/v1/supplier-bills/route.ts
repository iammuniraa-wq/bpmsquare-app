import { authorizeApi } from "../_auth";
import { LIST_SOURCES } from "@/lib/api/listSources";
import { enrichedList } from "../_list";

// Finance. Supplier bills and credits. Scope "supplier-bills", named explicitly (EXPLICIT_SCOPE_ONLY); 404 for a workspace without the module.
export async function GET(req: Request) {
  const auth = await authorizeApi(req, "supplier-bills");
  if ("error" in auth) return auth.error;

  const { searchParams } = new URL(req.url);
  const src = LIST_SOURCES.supplier_bills;
  return enrichedList(req, await src.load(auth.tenantId), src.fields, {
    self: "/api/v1/supplier-bills",
    legacyFilters: [
    { path: "status", value: searchParams.get("status") },
    { path: "kind", value: searchParams.get("kind") },
    ],
  });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
