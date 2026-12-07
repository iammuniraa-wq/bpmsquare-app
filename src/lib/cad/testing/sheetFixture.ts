import { readFileSync } from "node:fs";
import path from "node:path";
import type { PdfTextItem } from "@/lib/drawings/pdfText";

// The text layer of the two PCBS sample sheets (V2C-IPL-1001 rev C with its second page, and its rebar sheet V2C-IPL-1001R), as the text reader
// returns it. Only strings and positions: the client's PDFs are not in the repository. Test helper only.

type Raw = Record<string, { n: number; w: number; h: number; items: [string, number, number, number, number, number][] }[]>;
const raw = JSON.parse(readFileSync(path.resolve(__dirname, "../__fixtures__/pcbs-sheets.json"), "utf8")) as Raw;

export type FixturePage = { n: number; items: PdfTextItem[] };
export function sheetFixture(name: "V2C-IPL-1001-C-EXTERNAL WALL" | "V2C-IPL-1001R"): FixturePage[] {
  return raw[name].map((p) => ({ n: p.n, items: p.items.map(([text, x, y, dx, dy, size]) => ({ page: p.n, text, x, y, dx, dy, size })) }));
}
