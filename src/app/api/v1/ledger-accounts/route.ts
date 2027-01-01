import { authorizeApi } from "../_auth";
import { LIST_SOURCES } from "@/lib/api/listSources";
import { enrichedList } from "../_list";

// Finance. The chart of accounts with each balance today. Scope "ledger-accounts", named explicitly (EXPLICIT_SCOPE_ONLY); 404 for a workspace without the module.
export async function GET(req: Request) {
  const auth = await authorizeApi(req, "ledger-accounts");
  if ("error" in auth) return auth.error;

  const { searchParams } = new URL(req.url);
  const src = LIST_SOURCES.ledger_accounts;
  return enrichedList(req, await src.load(auth.tenantId), src.fields, {
    self: "/api/v1/ledger-accounts",
    legacyFilters: [
    { path: "type", value: searchParams.get("type") },
    { path: "control", value: searchParams.get("control") },
    ],
  });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
