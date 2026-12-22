import { authorizeApi } from "../_auth";
import { LIST_SOURCES } from "@/lib/api/listSources";
import { enrichedList } from "../_list";

// Quality checks (0291). Scope "quality_checks", EXPLICIT_SCOPE_ONLY. authorizeApi also answers 404 for a workspace without the Quality module.
export async function GET(req: Request) {
  const auth = await authorizeApi(req, "quality_checks");
  if ("error" in auth) return auth.error;
  const src = LIST_SOURCES.quality_checks;
  const { searchParams } = new URL(req.url);
  return enrichedList(req, await src.load(auth.tenantId), src.fields, {
    self: "/api/v1/quality-checks",
    legacyFilters: [{ path: "status", value: searchParams.get("status") }],
  });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
