import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { buildLines, readPdfText } from "./pdfText";

// A proof against the client's own sheets, run only when PCBS_SHEET_PDFS names them (the PDFs are the client's and are not kept in the repository).
//   PCBS_SHEET_PDFS="C:/path/main.pdf|C:/path/rebar.pdf" PCBS_DUMP="C:/tmp/out.json" npx vitest run src/lib/drawings/pdfText.local.test.ts
const paths = (process.env.PCBS_SHEET_PDFS ?? "").split("|").filter(Boolean);
describe.skipIf(paths.length === 0 || !paths.every((p) => existsSync(p)))("the plotted PCBS sheets through the text reader", () => {
  it("reads real text with positions", () => {
    const dump: Record<string, unknown> = {};
    for (const p of paths) {
      const r = readPdfText(new Uint8Array(readFileSync(p)));
      if (!r.ok) throw new Error(r.reason);
      expect(r.chars).toBeGreaterThan(500);
      dump[p] = r.pages.map((pg) => ({ n: pg.n, w: pg.width, h: pg.height, lines: buildLines(pg.items).map((l) => ({ rot: l.rot, a: Math.round(l.across), cells: l.cells.map((c) => ({ t: c.text, x: Math.round(c.x), y: Math.round(c.y), s: Math.round(c.size * 10) / 10 })) })) }));
    }
    if (process.env.PCBS_DUMP) writeFileSync(process.env.PCBS_DUMP, JSON.stringify(dump, null, 1));
    // The text layer as a test fixture (the PDFs themselves are never committed): positioned strings, the hatch marks left out.
    if (process.env.PCBS_FIXTURE_OUT) {
      const out: Record<string, unknown> = {};
      for (const p of paths) {
        const r = readPdfText(new Uint8Array(readFileSync(p)));
        if (!r.ok) continue;
        out[p.split(/[\\/]/).pop()!.replace(/\.pdf$/i, "")] = r.pages.map((pg) => ({ n: pg.n, w: pg.width, h: pg.height, items: pg.items.filter((it) => it.text !== "x").map((it) => [it.text.includes("\\") ? "[file path removed]" : it.text, Math.round(it.x * 10) / 10, Math.round(it.y * 10) / 10, Math.round(it.dx), Math.round(it.dy), Math.round(it.size * 10) / 10]) }));
      }
      writeFileSync(process.env.PCBS_FIXTURE_OUT, JSON.stringify(out));
    }
  });
});
