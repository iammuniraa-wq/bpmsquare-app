import { authorizeApi } from "../_auth";
import { LIST_SOURCES } from "@/lib/api/listSources";
import { enrichedList } from "../_list";

// Finance. Posted ledger entries, newest first; lines on /:id. Scope "journal-entries", named explicitly (EXPLICIT_SCOPE_ONLY); 404 for a workspace without the module.
export async function GET(req: Request) {
  const auth = await authorizeApi(req, "journal-entries");
  if ("error" in auth) return auth.error;

  const { searchParams } = new URL(req.url);
  const src = LIST_SOURCES.journal_entries;
  return enrichedList(req, await src.load(auth.tenantId), src.fields, {
    self: "/api/v1/journal-entries",
    legacyFilters: [
    { path: "source_type", value: searchParams.get("source_type") },
    ],
  });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
