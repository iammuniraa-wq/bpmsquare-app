import { authorizeApi } from "../_auth";
import { LIST_SOURCES } from "@/lib/api/listSources";
import { enrichedList } from "../_list";

// Finance. Open customer (ar) and supplier (ap) items. Scope "open-items", named explicitly (EXPLICIT_SCOPE_ONLY); 404 for a workspace without the module.
export async function GET(req: Request) {
  const auth = await authorizeApi(req, "open-items");
  if ("error" in auth) return auth.error;

  const { searchParams } = new URL(req.url);
  const src = LIST_SOURCES.open_items;
  return enrichedList(req, await src.load(auth.tenantId), src.fields, {
    self: "/api/v1/open-items",
    legacyFilters: [
    { path: "control", value: searchParams.get("control") },
    { path: "party_type", value: searchParams.get("party_type") },
    ],
  });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
