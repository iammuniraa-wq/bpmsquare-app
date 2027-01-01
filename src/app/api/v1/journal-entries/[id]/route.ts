import { authorizeApi, jsonOk } from "../../_auth";
import { loadJournalEntryForApi } from "@/lib/api/financeRows";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi(req, "journal-entries");
  if ("error" in auth) return auth.error;

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Not found" }, { status: 404 });
  const data = await loadJournalEntryForApi(auth.tenantId, id);
  if (!data) return Response.json({ error: "Not found" }, { status: 404 });
  return jsonOk({ data });
}

export async function OPTIONS() {
  return new Response(null, {
    headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" },
  });
}
