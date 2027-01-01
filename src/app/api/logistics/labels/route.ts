import { NextResponse, type NextRequest } from "next/server";
import { htmlToPdf } from "@/lib/pdf/htmlToPdf";
import { LABEL_SIZE, labelsHtml, type LabelKind } from "@/lib/pdf/logistics/labels";
import { bad, guard } from "@/lib/logistics/server";
import { buildLabels } from "@/lib/logistics/labelServer";

export const runtime = "nodejs";
export const maxDuration = 60;

// GET ?kind=item|bin|batch|package&ids=a,b&copies=2. For "package" the ids are delivery ids: every package of each.
export async function GET(req: NextRequest) {
  const ctx = await guard("stock");
  if (ctx instanceof NextResponse) return ctx;
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") as LabelKind | null;
  if (!kind || !(kind in LABEL_SIZE)) return bad("Choose what to print");
  const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, 200);
  const copies = Math.min(50, Math.max(1, Math.floor(Number(url.searchParams.get("copies")) || 1)));
  const labels = (await buildLabels(ctx, kind, ids)).flatMap((l) => Array.from({ length: copies }, () => l)).slice(0, 500);
  if (labels.length === 0) return bad("Nothing to print", 404);
  try {
    const pdf = await htmlToPdf(labelsHtml(kind, labels), { page: LABEL_SIZE[kind] });
    return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${kind}-labels.pdf"` } });
  } catch (e) {
    console.error("[logistics labels]", (e as Error).message);
    return bad("Could not make the PDF", 502);
  }
}
