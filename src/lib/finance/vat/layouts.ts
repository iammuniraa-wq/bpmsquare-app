import type { VatScheme } from "./schemes";

// VAT return layouts (design 11). TO CHECK AGAINST CURRENT ZATCA/FTA FORMS BEFORE RELEASE: the box texts, their order and
// which tax lines fall in each box follow the design's reading of the portal forms and have not been compared with the live
// ZATCA (KSA) or FTA (UAE VAT 201) return. The layout is data in this one file, so a correction is one edit here.
// Pure: figures come from the posted tax lines (fin_tax_lines), one sum per box.

export type TaxLine = { direction: "output" | "input"; category: string; treatment: string; taxable_base: number; vat_base: number };
export type BoxRule = { direction: "output" | "input"; categories?: string[]; treatments?: string[] };
export type Box = { id: string; label: string; rule?: BoxRule; manual?: boolean };
export type Section = { id: string; label: string; boxes: Box[] };
export type Layout = { scheme: VatScheme; sections: Section[] };

const S = (id: string, label: string, boxes: Box[]): Section => ({ id, label, boxes });
const B = (id: string, label: string, rule?: BoxRule, manual = false): Box => ({ id, label, rule, manual });

export const LAYOUT_NOTE = "Box layout to check against the current ZATCA/FTA form before release.";

export const LAYOUTS: Record<Exclude<VatScheme, "none">, Layout> = {
  ksa: {
    scheme: "ksa",
    sections: [
      S("sales", "Sales", [
        B("1", "Standard rated sales", { direction: "output", categories: ["S"], treatments: ["domestic"] }),
        B("2", "Sales to citizens (private healthcare, private education, first house)", undefined, true),
        B("3", "Zero rated domestic sales", { direction: "output", categories: ["Z"], treatments: ["domestic"] }),
        B("4", "Exports", { direction: "output", categories: ["Z"], treatments: ["export"] }),
        B("5", "Exempt sales", { direction: "output", categories: ["E"] }),
      ]),
      S("purchases", "Purchases", [
        B("7", "Standard rated domestic purchases", { direction: "input", categories: ["S"], treatments: ["domestic"] }),
        B("8", "Imports subject to VAT paid at customs", { direction: "input", treatments: ["import_customs"] }),
        B("9", "Imports subject to VAT accounted for through reverse charge", { direction: "input", treatments: ["reverse_charge"] }),
        B("10", "Zero rated purchases", { direction: "input", categories: ["Z"] }),
        B("11", "Exempt purchases", { direction: "input", categories: ["E"] }),
      ]),
    ],
  },
  uae: {
    scheme: "uae",
    sections: [
      S("sales", "VAT on sales and all other outputs", [
        B("1", "Standard rated supplies", { direction: "output", categories: ["S"], treatments: ["domestic"] }),
        B("3", "Supplies subject to the reverse charge provisions", { direction: "input", treatments: ["reverse_charge"] }),
        B("4", "Zero rated supplies", { direction: "output", categories: ["Z"] }),
        B("5", "Exempt supplies", { direction: "output", categories: ["E"] }),
        B("6", "Goods imported into the UAE", { direction: "input", treatments: ["import_customs"] }),
      ]),
      S("purchases", "VAT on expenses and all other inputs", [
        B("9", "Standard rated expenses", { direction: "input", categories: ["S"], treatments: ["domestic"] }),
        B("10", "Supplies subject to the reverse charge provisions", { direction: "input", treatments: ["reverse_charge"] }),
      ]),
    ],
  },
  bahrain: generic("bahrain"),
  oman: generic("oman"),
  generic: generic("generic"),
};

function generic(scheme: VatScheme): Layout {
  return {
    scheme,
    sections: [
      S("sales", "Output VAT", [
        B("S-out", "Standard rated", { direction: "output", categories: ["S"] }),
        B("Z-out", "Zero rated", { direction: "output", categories: ["Z"] }),
        B("E-out", "Exempt", { direction: "output", categories: ["E"] }),
      ]),
      S("purchases", "Input VAT", [
        B("S-in", "Standard rated", { direction: "input", categories: ["S"] }),
        B("Z-in", "Zero rated", { direction: "input", categories: ["Z"] }),
        B("E-in", "Exempt", { direction: "input", categories: ["E"] }),
      ]),
    ],
  };
}

export const matches = (rule: BoxRule, t: TaxLine) =>
  t.direction === rule.direction && (!rule.categories || rule.categories.includes(t.category)) && (!rule.treatments || rule.treatments.includes(t.treatment));

export type BoxFigure = { id: string; label: string; taxable: number; vat: number; manual: boolean };
export type ReturnFigures = {
  sections: { id: string; label: string; boxes: BoxFigure[]; taxable: number; vat: number }[];
  outputVat: number; inputVat: number; reverseChargeVat: number; net: number;
  outOfScope: { direction: string; taxable: number }[];
};

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The return for a period from its tax lines. Net VAT = output VAT + reverse charge VAT (self-assessed) - input VAT. */
export function computeReturn(layout: Layout, lines: TaxLine[]): ReturnFigures {
  const sections = layout.sections.map((s) => {
    const boxes = s.boxes.map((b) => {
      const hit = b.rule ? lines.filter((t) => matches(b.rule!, t)) : [];
      return { id: b.id, label: b.label, taxable: r3(hit.reduce((x, t) => x + Number(t.taxable_base), 0)), vat: r3(hit.reduce((x, t) => x + Number(t.vat_base), 0)), manual: b.manual ?? false };
    });
    return { id: s.id, label: s.label, boxes, taxable: r3(boxes.reduce((x, b) => x + b.taxable, 0)), vat: r3(boxes.reduce((x, b) => x + b.vat, 0)) };
  });
  const inScope = lines.filter((t) => t.category !== "O");
  const outputVat = r3(inScope.filter((t) => t.direction === "output").reduce((x, t) => x + Number(t.vat_base), 0));
  const inputVat = r3(inScope.filter((t) => t.direction === "input").reduce((x, t) => x + Number(t.vat_base), 0));
  const reverseChargeVat = r3(inScope.filter((t) => t.direction === "input" && t.treatment === "reverse_charge").reduce((x, t) => x + Number(t.vat_base), 0));
  const outOfScope = (["output", "input"] as const).map((d) => ({ direction: d, taxable: r3(lines.filter((t) => t.category === "O" && t.direction === d).reduce((x, t) => x + Number(t.taxable_base), 0)) })).filter((o) => o.taxable !== 0);
  return { sections, outputVat, inputVat, reverseChargeVat, net: r3(outputVat + reverseChargeVat - inputVat), outOfScope };
}
