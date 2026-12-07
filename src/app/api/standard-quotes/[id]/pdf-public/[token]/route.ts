import { NextResponse, type NextRequest } from "next/server";
import { PdfBusyError, PdfNavigationError, renderPdf } from "@/lib/pdf/renderPdf";
import { loadPublicStandardQuote } from "@/lib/standardQuotePublic";

export const runtime = "nodejs";
export const maxDuration = 60;

// Public counterpart to /api/standard-quotes/[id]/pdf: no session, reached through a signed link (lib/standardQuotePublicLink.ts).
// The token is verified against the quote id first; the headless browser then prints the token-gated print-public page.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; token: string }> }) {
  const { id, token } = await params;
  const r = await loadPublicStandardQuote(id, token);
  if (!r) return NextResponse.json({ error: "This link is invalid or has expired." }, { status: 404 });

  const printUrl = new URL(`/standard-quotes/${id}/print-public/${token}${r.frame ? "?pdf=1" : ""}`, request.nextUrl.origin).toString();
  try {
    const pdf = await renderPdf({
      source: { kind: "url", url: printUrl },
      margin: { top: "12mm", bottom: "12mm", left: "15mm", right: "15mm" },
      settle: true,
      ...(r.frame ? { frame: r.frame } : {}),
    });
    return new NextResponse(pdf, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${String(r.quote.ref).replace(/[^A-Za-z0-9._ -]+/g, "-")}.pdf"` },
    });
  } catch (e: unknown) {
    if (e instanceof PdfBusyError) return NextResponse.json({ error: e.message }, { status: 503, headers: { "Retry-After": "60" } });
    if (e instanceof PdfNavigationError) return NextResponse.json({ error: "Failed to render quote for PDF" }, { status: 502 });
    console.error("[standard-quotes/pdf-public] render failed", e);
    return NextResponse.json({ error: "PDF generation failed" }, { status: 500 });
  }
}
