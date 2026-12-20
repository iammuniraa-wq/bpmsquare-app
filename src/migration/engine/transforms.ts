import type { Scalar, TransformId } from "../contract";

// The clean-ups an AI proposal may choose from. Fixed functions on one value: nothing from outside is ever run on client data.

const text = (v: Scalar): string => (v === null || v === undefined ? "" : typeof v === "string" ? v.trim() : String(v));
const out = (s: string): Scalar => (s === "" ? null : s);

const BOX = /(?:p\.?\s*o\.?\s*box|post\s*box|\bbox|ص\s*\.?\s*ب\.?|صندوق\s*(?:ال)?بريد)\s*[:#.\-]?\s*(\d{2,10})/i;

function phone(v: string, country: string): string {
  const first = v.split(/[\/,;]| or /i)[0].trim();
  const plus = first.startsWith("+");
  let d = first.replace(/\D/g, "");
  if (!d) return "";
  const cc = country.replace(/\D/g, "");
  if (plus) return `+${d}`;
  if (d.startsWith("00")) return `+${d.slice(2)}`;
  if (cc && d.startsWith(cc) && d.length > cc.length + 6) return `+${d}`;
  if (cc && d.startsWith("0")) d = d.slice(1);
  return cc ? `+${cc}${d}` : d;
}

function postcode(v: string, digits: number): string {
  const n = Math.min(Math.max(digits || 5, 3), 10);
  const rest = v.replace(BOX, " ");
  const m = rest.match(new RegExp(`(?<!\\d)\\d{${n}}(?!\\d)`));
  return m ? m[0] : "";
}

/** The value after the clean-up; null when nothing is left. */
export function applyTransform(id: TransformId | null | undefined, v: Scalar, param?: string | null): Scalar {
  if (!id) return v;
  const s = text(v);
  switch (id) {
    case "digits": return out(s.replace(/\D/g, ""));
    case "first_of_list": return out(s.split(/[\/,;\n]/)[0].trim());
    case "phone": return out(phone(s, param ?? ""));
    case "po_box": return out(s.match(BOX)?.[1] ?? "");
    case "postcode": return out(postcode(s, Number(param)));
    case "tax_id_15": {
      const d = s.replace(/[\s-]/g, "");
      return /^3\d{13}3$/.test(d) ? d : null;
    }
    case "upper": return out(s.toUpperCase());
    case "lower": return out(s.toLowerCase());
    case "yes_no": {
      const l = s.toLowerCase();
      if (["yes", "y", "true", "1", "ja", "oui", "نعم"].includes(l)) return "Yes";
      if (["no", "n", "false", "0", "nein", "non", "لا"].includes(l)) return "No";
      return out(s);
    }
  }
}

export const TRANSFORM_WORD: Record<TransformId, string> = {
  digits: "Digits only", first_of_list: "First of several values", phone: "Phone in international form", po_box: "P.O. box number",
  postcode: "Postcode", tax_id_15: "VAT number (15 digits, 3…3)", upper: "Capitals", lower: "Small letters", yes_no: "Yes or No",
};
