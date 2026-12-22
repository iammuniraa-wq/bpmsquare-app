import { NextResponse, type NextRequest } from "next/server";
import { pieceState, type PieceState } from "@/lib/quality/pieceState";
import { isUuid } from "@/lib/quality/writes";
import { answer, failureResponse, loadPieceEvents, loadQualitySettings, openQualityRequest, readFailed, refuse } from "@/lib/quality/server";

// GET /api/quality/piece-states?element_item_ids=a,b  (at most 200) -> { states: { [element_item_id]: { [piece_no]: { state, reasons } } } }
// Read only, view grant. A piece with nothing recorded is not listed.
// ?skus=a,b instead keys the answer by item code (the contract project's item list holds no ids).

export async function GET(request: NextRequest) {
  const gate = await openQualityRequest();
  if (!gate.ok) return answer(gate);
  const { admin, tenantId } = gate.req;
  const sp = request.nextUrl.searchParams;
  let ids = [...new Set((sp.get("element_item_ids") ?? "").split(",").filter(isUuid))];
  const skus = [...new Set((sp.get("skus") ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (ids.length > 200 || skus.length > 200) return refuse("At most 200 items at a time", 400);
  try {
    const states: Record<string, Record<string, { state: PieceState; reasons: string[] }>> = {};
    const codeOf = new Map<string, string>();
    if (skus.length) {
      const { data, error } = await admin.from("element_items").select("id, sku").eq("tenant_id", tenantId).in("sku", skus);
      if (error) readFailed(error, "items");
      for (const i of (data ?? []) as { id: string; sku: string }[]) codeOf.set(i.id, i.sku);
      ids = [...codeOf.keys()];
    }
    if (ids.length) {
      const [events, { settings }] = await Promise.all([loadPieceEvents(admin, tenantId, ids), loadQualitySettings(admin, tenantId)]);
      for (const [key, list] of events) {
        const [itemId, pieceNo] = key.split("|");
        (states[codeOf.get(itemId) ?? itemId] ??= {})[pieceNo] = pieceState(list, { holdOnFailedTest: settings.holdOnFailedTest });
      }
    }
    return NextResponse.json({ states });
  } catch (e) {
    return failureResponse(e);
  }
}
