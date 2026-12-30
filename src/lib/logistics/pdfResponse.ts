import "server-only";
import { htmlToPdf } from "@/lib/pdf/htmlToPdf";
import { sheetHtml, type Sheet } from "@/lib/pdf/logistics/sheet";
import { bad, type LgCtx } from "./server";

export async function sheetResponse(ctx: LgCtx, sheet: Omit<Sheet, "company">): Promise<Response> {
  const { data } = await ctx.supabase.from("tenants").select("name").eq("id", ctx.tenantId).maybeSingle();
  try {
    const pdf = await htmlToPdf(sheetHtml({ ...sheet, company: (data as { name?: string } | null)?.name ?? "" }));
    return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${sheet.ref}.pdf"` } });
  } catch (e) {
    console.error("[logistics pdf]", (e as Error).message);
    return bad("Could not make the PDF", 502);
  }
}
