import { describe, expect, it } from "vitest";
import { cleanProposal, cleanReviewedLines, matchAccount, READ_SCHEMA, tenderDescription, toBoqLines } from "./proposal";

const FILES = ["booklet.pdf", "boq.xlsx"];
const raw = {
  language: "ar",
  tender: {
    title: { value: "Penetration testing services", file: "booklet.pdf", page: 1, quote: "تقديم اختبار الاختراق" },
    tender_no: { value: "B/61/2026", file: "booklet.pdf", page: 1, quote: null },
    issuer: { value: "Ministry of Hajj and Umrah", file: "nowhere.pdf", page: 1, quote: null },
    portal: { value: "etimad", file: null, page: null, quote: null },
    closing_at: { value: "not a date", file: null, page: null, quote: null },
    bid_bond_pct: { value: 1, file: "booklet.pdf", page: 27, quote: null },
    bid_bond_amount: null, currency: { value: "sar", file: null, page: null, quote: null }, scope: null,
  },
  boq: {
    found: true, truncated: false, note: null,
    lines: [
      { item_no: "1", description: "أمن الإنترنت أو الشبكة أو الحاسوب", description_en: "Internet, network or computer security", uom: "ساعة", qty: 3000, rate: null, details: "1,000 hours a year for 3 years", file: "booklet.pdf", page: 42 },
      { item_no: "2", description: "", description_en: null, uom: null, qty: 5, rate: null, details: null, file: null, page: null },
      { item_no: "3", description: "Bad qty", description_en: null, uom: null, qty: -1, rate: null, details: null, file: null, page: null },
    ],
  },
  terms: [{ label: "Questions", value: "Within 4 days of publication", file: "booklet.pdf", page: 25 }],
  missing: ["The closing date is not in the documents."],
};

describe("cleanProposal", () => {
  const p = cleanProposal(raw, FILES);
  it("keeps sourced values and drops unknown files and bad dates", () => {
    expect(p.tender.tender_no?.value).toBe("B/61/2026");
    expect(p.tender.issuer?.file).toBeNull();
    expect(p.tender.closing_at).toBeNull();
    expect(p.tender.currency?.value).toBe("SAR");
    expect(p.tender.portal?.value).toBe("etimad");
  });
  it("keeps only valid lines", () => {
    expect(p.boq.lines).toHaveLength(1);
    expect(p.boq.lines[0]).toMatchObject({ qty: 3000, uom: "ساعة", page: 42 });
  });
  it("survives garbage", () => {
    const g = cleanProposal("nonsense", FILES);
    expect(g.boq.lines).toEqual([]);
    expect(g.tender.title).toBeNull();
  });
});

describe("toBoqLines", () => {
  const lines = cleanProposal(raw, FILES).boq.lines;
  it("names a line in the chosen language and keeps the other and the source", () => {
    const ar = toBoqLines(lines, "original")[0];
    expect(ar.description).toBe("أمن الإنترنت أو الشبكة أو الحاسوب");
    expect(ar.details).toContain("Internet, network or computer security");
    expect(ar.details).toContain("Source: booklet.pdf, page 42");
    expect(ar.client_data).toMatchObject({ Source: "booklet.pdf, page 42" });
    expect(ar.key).toBeTruthy();
    const en = toBoqLines(lines, "english")[0];
    expect(en.description).toBe("Internet, network or computer security");
    expect(en.details).toContain("أمن");
  });
});

describe("cleanReviewedLines", () => {
  it("refuses an empty, oversized or broken list", () => {
    expect(cleanReviewedLines([])).toBeNull();
    expect(cleanReviewedLines([{ description: "", qty: 1 }])).toBeNull();
    expect(cleanReviewedLines("x")).toBeNull();
    expect(cleanReviewedLines([{ description: "Hours", qty: 10 }])).toHaveLength(1);
  });
});

describe("matchAccount", () => {
  const accounts = [{ id: "a", name: "Ministry of Hajj & Umrah" }, { id: "b", name: "Saudi Aramco" }];
  it("matches ignoring case, punctuation and 'the'", () => {
    expect(matchAccount(accounts, "the saudi aramco")?.id).toBe("b");
    expect(matchAccount(accounts, "Ministry of Hajj Umrah")?.id).toBe("a");
    expect(matchAccount(accounts, "Unknown")).toBeNull();
    expect(matchAccount(accounts, "")).toBeNull();
  });
});

describe("tenderDescription", () => {
  it("carries the bid bond, terms, gaps and the files", () => {
    const d = tenderDescription(cleanProposal(raw, FILES), FILES);
    expect(d).toContain("Bid bond: 1% of the offer");
    expect(d).toContain("Questions: Within 4 days of publication (booklet.pdf, page 25)");
    expect(d).toContain("The closing date is not in the documents.");
    expect(d).toContain("Read from: booklet.pdf, boq.xlsx");
  });
});

describe("READ_SCHEMA", () => {
  it("is closed at every object level", () => {
    const walk = (n: unknown): void => {
      if (!n || typeof n !== "object") return;
      const o = n as Record<string, unknown>;
      if (o.type === "object") expect(o.additionalProperties).toBe(false);
      Object.values(o).forEach(walk);
    };
    walk(READ_SCHEMA);
  });
});

describe("READ_SCHEMA unions", () => {
  it("has no anyOf or type arrays (the model service refuses many of them)", () => {
    const json = JSON.stringify(READ_SCHEMA);
    expect(json).not.toContain("anyOf");
    expect(json).not.toMatch(/"type":\[/);
  });
  it("empty and zero answers clean to null", () => {
    const p = cleanProposal({
      language: "ar",
      tender: { title: { value: "", file: "", page: 0, quote: "" }, portal: { value: "unknown", file: "", page: 0, quote: "" }, bid_bond_pct: { value: 0, file: "", page: 0, quote: "" } },
      boq: { found: true, truncated: false, note: "", lines: [{ item_no: "", description: "x", description_en: "", uom: "", qty: 1, rate: 0, details: "", file: "", page: 0 }] },
      terms: [], missing: [],
    }, ["a.pdf"]);
    expect(p.tender.title).toBeNull();
    expect(p.tender.portal).toBeNull();
    expect(p.tender.bid_bond_pct).toBeNull();
    expect(p.boq.note).toBeNull();
    expect(p.boq.lines[0]).toMatchObject({ item_no: null, description_en: null, uom: null, rate: null, details: null, file: null, page: null });
  });
});
