// What a scanned or typed code stands for. A label of ours carries `BPM1|<kind>|<value>`: business codes only, never ids.

export type ScanKind = "product" | "uom" | "bin" | "batch" | "package" | "delivery" | "receipt" | "purchase_order";

const LABEL_KIND = { I: "product", L: "bin", K: "package", B: "batch", D: "delivery" } as const;

export const labelText = (kind: keyof typeof LABEL_KIND, value: string) => `BPM1|${kind}|${value}`;

export type ParsedCode = { kind: ScanKind | null; value: string; sku?: string };

export function parseCode(raw: string): ParsedCode {
  const code = raw.trim().slice(0, 120);
  const m = /^BPM1\|([ILKBD])\|(.+)$/.exec(code);
  if (!m) return { kind: null, value: code };
  const kind = LABEL_KIND[m[1] as keyof typeof LABEL_KIND];
  if (kind !== "batch") return { kind, value: m[2] };
  const cut = m[2].indexOf("|");
  return cut < 0 ? { kind, value: m[2] } : { kind, sku: m[2].slice(0, cut), value: m[2].slice(cut + 1) };
}

/** `DN-0001-2` is package 2 of DN-0001. Null when the text has no package number. */
export function splitPackage(code: string): { ref: string; no: number } | null {
  const m = /^([A-Z][A-Z0-9]{1,9}-\d+)-(\d{1,4})$/i.exec(code);
  return m ? { ref: m[1].toUpperCase(), no: Number(m[2]) } : null;
}
