import { authorizeApi } from "../_auth";
import { LIST_SOURCES } from "@/lib/api/listSources";
import { enrichedList } from "../_list";

// Finance. Receipts (in) and supplier payments (out). Scope "payments", named explicitly (EXPLICIT_SCOPE_ONLY); 404 for a workspace without the module.
export async function GET(req: Request) {
  const auth = await authorizeApi(req, "payments");
  if ("error" in auth) return auth.error;

  const { searchParams } = new URL(req.url);
  const src = LIST_SOURCES.payments;
  return enrichedList(req, await src.load(auth.tenantId), src.fields, {
    self: "/api/v1/payments",
    legacyFilters: [
    { path: "direction", value: searchParams.get("direction") },
    { path: "status", value: searchParams.get("status") },
    ],
  });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
