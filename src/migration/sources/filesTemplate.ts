// The Excel template of one object: headings on the first sheet, an example and the allowed values on the second.
import ExcelJS from "exceljs";
import type { FieldDef, ObjectId, Scalar } from "../contract";
import { OBJECT_BY_ID } from "../model/objects";

/** A cell that starts like a formula would be run by Excel: put an apostrophe in front, as the CSV files we hand out do. */
export function neutralise<T extends Scalar>(v: T): T | string {
  return typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

const ENUMS: Partial<Record<ObjectId, Record<string, string[]>>> = {
  main_accounts: { type: ["balance_sheet", "revenue", "expense", "heading", "total"] },
  items: { type: ["stock", "service"] },
};

const EXAMPLES: Record<string, Scalar> = {
  number: "10001", code: "CODE1", name: "Example name", description: "Example description", currency: "USD", group: "GROUP1", email: "name@example.com",
  phone: "+1 555 0100", country: "US", city: "Springfield", postcode: "12345", address: "1 Main Street", tax_number: "123456789", site: "MAIN", dimension: "Department", value: "010",
  dimensions: "Department=010;CostCenter=200", payment_terms: "NET30", warehouse: "MAIN", unit: "PCS", account: "1100", type: "stock", bank_number: "1234567890", swift: "ABCDUS33",
  iban: "GB29NWBK60161331926819", barcode: "5901234123457", reference: "REF-1", party: "10001", order: "SO-0001", item: "ITEM-1", batch: "LOT-1", location: "A-01-01", bank: "BANK1", tax_group: "STD",
};

function example(object: ObjectId, f: FieldDef): Scalar {
  const fixed = ENUMS[object]?.[f.id];
  if (fixed) return fixed[0];
  if (f.type === "bool") return "no";
  if (f.type === "date") return f.id === "period" ? "2026-01-01" : "2026-12-31";
  if (f.type === "number") return f.id === "line" ? 1 : 100;
  return EXAMPLES[f.id] ?? "Example";
}

const heading = (f: FieldDef): string => (f.required ? `${f.label} *` : f.label);
/** Excel sheet names: at most 31 characters, none of : \ / ? * [ ] */
const sheetName = (s: string): string => s.replace(/[:\\/?*[\]]/g, " ").slice(0, 31);

/** `added`: the object's added fields, headed with their name in the new system so an upload finds them again. */
export async function templateFile(object: ObjectId, added: { heading: string; label: string }[] = []): Promise<Uint8Array> {
  const base = OBJECT_BY_ID[object];
  if (!base) throw new Error(`Unknown object ${object}`);
  const own = new Set(base.fields.map((f) => f.label.toLowerCase()));
  const extra: FieldDef[] = added.filter((a) => !own.has(a.heading.toLowerCase())).map((a) => ({ id: `x:${a.heading}`, label: a.heading, type: "text" } as FieldDef));
  const def = { ...base, fields: [...base.fields, ...extra] };
  const labelOf = new Map(added.map((a) => [`x:${a.heading}`, a.label]));
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(sheetName(def.label));
  const head = def.fields.map(heading);
  const style = (row: ExcelJS.Row) => { row.font = { bold: true }; row.alignment = { vertical: "middle", wrapText: true }; };

  sheet.addRow(head.map(neutralise));
  style(sheet.getRow(1));
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.columns = def.fields.map((f, i) => ({ width: Math.max(14, head[i].length + 4, f.type === "text" ? 18 : 12) }));

  const help = wb.addWorksheet("Example and values");
  help.addRow(head.map(neutralise));
  style(help.getRow(1));
  help.addRow(def.fields.map((f) => neutralise(example(object, f))));
  help.addRow([]);
  help.addRow(["Field", "What is allowed"]);
  style(help.getRow(4));
  for (const f of def.fields) {
    const allowed = ENUMS[object]?.[f.id]?.join(", ")
      ?? (f.type === "bool" ? "yes or no (also 1 or 0, true or false)" : f.type === "date" ? "A date, for example 2026-12-31" : f.type === "number" ? "A number, for example 1234.50" : f.id === "dimensions" ? "Name=Value, with several separated by a semicolon" : f.max ? `Text, at most ${f.max} characters` : "Text");
    const named = labelOf.get(f.id);
    help.addRow([neutralise(f.label + (f.required ? " (required)" : "")), neutralise(named ? `${named}. Text, as the new system takes it` : allowed)]);
  }
  help.columns = def.fields.map((_, i) => ({ width: i === 0 ? 30 : i === 1 ? 44 : 20 }));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
