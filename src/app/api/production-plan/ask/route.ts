import { NextResponse, type NextRequest } from "next/server";
import { failureResponse, loadBoard, openPlanRequest } from "@/lib/productionPlan/server";
import { askPlan } from "@/lib/productionPlan/askServer";
import { isIsoDay } from "@/lib/productionPlan/rules";

// POST { question, week } -> AskAnswer. Reads the board and answers; nothing is ever written here. The workspace always comes from the session.

export async function POST(request: NextRequest) {
  const gate = await openPlanRequest();
  if (!gate.ok) return NextResponse.json({ error: gate.error, ...(gate.extra ?? {}) }, { status: gate.status });
  const body = (await request.json().catch(() => null)) as { question?: unknown; week?: unknown } | null;
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (question.length < 1 || question.length > 500) return NextResponse.json({ error: "Ask in 1 to 500 characters" }, { status: 400 });
  try {
    const board = await loadBoard(gate.req, { week: isIsoDay(body?.week) ? body.week : null });
    if (board.pending) return NextResponse.json({ error: "A database update is needed before the production plan can be used. Ask your administrator to apply it.", needsDatabaseUpdate: true }, { status: 503 });
    const out = await askPlan(gate.req, board, question);
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json(out.answer);
  } catch (e) {
    return failureResponse(e);
  }
}
