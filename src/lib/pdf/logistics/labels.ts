// Warehouse labels, one page per label. Bars and QR are inline SVG; all text is escaped here.
import { code128Svg } from "@/lib/barcode/code128";
import { qrSvg } from "@/lib/qr";

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type LabelKind = "item" | "bin" | "batch" | "package";

export const LABEL_SIZE: Record<LabelKind, { widthMm: number; heightMm: number }> = {
  item: { widthMm: 50, heightMm: 25 },
  batch: { widthMm: 50, heightMm: 25 },
  bin: { widthMm: 100, heightMm: 50 },
  package: { widthMm: 100, heightMm: 150 },
};

export type Label = { title: string; lines: string[]; barcode: string; qr: string };

/** Text a bar code cannot hold (Arabic names, for one) is left to the QR code. */
function bars(text: string): string {
  try { return code128Svg(text); } catch { return ""; }
}

export function labelsHtml(kind: LabelKind, labels: Label[]): string {
  const { widthMm, heightMm } = LABEL_SIZE[kind];
  const big = kind === "package";
  const small = heightMm <= 25;
  const barMm = big ? 30 : small ? 8 : 16;
  const qrMm = big ? 40 : small ? 10 : 18;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page{size:${widthMm}mm ${heightMm}mm;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif;color:#000}
.l{width:${widthMm}mm;height:${heightMm}mm;padding:${big ? 5 : 1.5}mm;overflow:hidden;break-after:page;display:flex;flex-direction:column;justify-content:space-between}
.l:last-child{break-after:auto}.h{display:flex;justify-content:space-between;gap:2mm}.t{font-weight:700;font-size:${big ? 22 : small ? 8 : 20}pt}
.s{font-size:${big ? 13 : small ? 6 : 10}pt}.b svg{width:100%;height:${barMm}mm;display:block}.q svg{width:${qrMm}mm;height:${qrMm}mm;display:block}
.c{text-align:center;font-size:${big ? 12 : small ? 6 : 9}pt}
</style></head><body>${labels.map((l) => `<div class="l">
<div class="h"><div><div class="t" dir="auto">${esc(l.title)}</div>${l.lines.map((s) => `<div class="s" dir="auto">${esc(s)}</div>`).join("")}</div><div class="q">${qrSvg(l.qr)}</div></div>
<div><div class="b">${bars(l.barcode)}</div><div class="c">${esc(l.barcode)}</div></div>
</div>`).join("")}</body></html>`;
}
