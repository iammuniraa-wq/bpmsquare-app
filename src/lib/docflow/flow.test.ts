import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DOC_FEATURE, DOC_KINDS, DOC_LABEL, DOC_RANK, compactChain, flowColumns, plannedNext, toneFor, type DocKind, type FlowDoc } from "./flow";

const doc = (kind: DocKind, ref: string, extra: Partial<FlowDoc> = {}): FlowDoc => ({
  key: `${kind}:${ref}`, kind, id: ref, ref, status: null, amount: null, currency: null, tone: "open", href: `/x/${ref}`, date: null, ...extra,
});
const ALL = { pipeline: true, standard_quotes: true, quotations: true, sales_orders: true, invoices: true };

describe("document flow: columns", () => {
  it("orders documents by business stage and stacks kinds of one stage in one column", () => {
    const cols = flowColumns([doc("sales_order", "SO-1"), doc("opportunity", "OPP-1", { current: true }), doc("estimate", "EST-1"), doc("rfq", "RFQ-1"), doc("email", "RFQ mail")], null);
    expect(cols.map((c) => c.docs.map((d) => d.kind))).toEqual([["email"], ["opportunity"], ["estimate", "rfq"], ["sales_order"]]);
  });

  it("puts the record itself first in its column, then the newest", () => {
    const cols = flowColumns([doc("standard_quote", "A", { date: "2026-01-01" }), doc("standard_quote", "B", { date: "2026-03-01" }), doc("standard_quote", "C", { current: true, date: "2025-01-01" })], null);
    expect(cols[0].docs.map((d) => d.ref)).toEqual(["C", "B", "A"]);
  });

  it("adds the planned step as a last, empty column", () => {
    const cols = flowColumns([doc("opportunity", "OPP-1", { current: true })], "standard_quote");
    expect(cols.at(-1)).toMatchObject({ docs: [], planned: { kind: "standard_quote", label: "Standard quote" } });
  });
});

describe("document flow: the next step", () => {
  it("after a deal comes a quote, after a quote an order, after an order an invoice", () => {
    expect(plannedNext([doc("opportunity", "D")], ALL)).toBe("standard_quote");
    expect(plannedNext([doc("opportunity", "D"), doc("standard_quote", "Q", { tone: "done" })], ALL)).toBe("sales_order");
    expect(plannedNext([doc("standard_quote", "Q"), doc("sales_order", "S")], ALL)).toBe("invoice");
  });

  it("offers nothing the workspace has not bought, and nothing after a lost deal or an invoice", () => {
    expect(plannedNext([doc("opportunity", "D")], { pipeline: true })).toBeNull();
    expect(plannedNext([doc("opportunity", "D"), doc("standard_quote", "Q")], { standard_quotes: true, invoices: true })).toBe("invoice");
    expect(plannedNext([doc("opportunity", "D", { tone: "bad" })], ALL)).toBeNull();
    expect(plannedNext([doc("sales_order", "S"), doc("invoice", "I")], ALL)).toBeNull();
    expect(plannedNext([doc("standard_quote", "Q", { tone: "bad" })], ALL)).toBeNull();
  });
});

describe("document flow: folded line and tones", () => {
  it("names one document per column, the record unlinked, and the next step as not yet", () => {
    const cols = flowColumns([doc("opportunity", "OPP-1", { current: true }), doc("standard_quote", "SQ-1"), doc("standard_quote", "SQ-2")], "sales_order");
    expect(compactChain(cols)).toEqual([
      { text: "Deal OPP-1", current: true, href: null },
      { text: "Standard quote SQ-1 +1", current: false, href: "/x/SQ-1" },
      { text: "Sales order not yet", current: false, href: null },
    ]);
  });

  it("reads won and paid as done, lost and cancelled as bad, the rest as open", () => {
    expect(toneFor("won")).toBe("done");
    expect(toneFor("paid")).toBe("done");
    expect(toneFor("lost")).toBe("bad");
    expect(toneFor("cancelled")).toBe("bad");
    expect(toneFor("sent")).toBe("open");
    expect(toneFor(null)).toBe("neutral");
  });

  it("every kind has a label, a stage and a module", () => {
    for (const k of DOC_KINDS) {
      expect(DOC_LABEL[k]).toBeTruthy();
      expect(typeof DOC_RANK[k]).toBe("number");
      expect(DOC_FEATURE[k]).toBeTruthy();
    }
  });
});

describe("document flow: wiring", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

  it("every transaction record page draws the strip", () => {
    const pages: [string, DocKind][] = [
      ["src/app/(app)/pipeline/[id]/page.tsx", "opportunity"],
      ["src/app/(app)/standard-quotes/[id]/page.tsx", "standard_quote"],
      ["src/app/(app)/quotations/[id]/page.tsx", "quotation"],
      ["src/app/(app)/sales-orders/[id]/page.tsx", "sales_order"],
      ["src/app/(app)/estimates/[id]/page.tsx", "estimate"],
      ["src/app/(app)/rfqs/[id]/page.tsx", "rfq"],
      ["src/app/(app)/purchase-orders/[id]/page.tsx", "purchase_order"],
      ["src/app/(app)/contract-projects/[id]/page.tsx", "contract_project"],
      ["src/app/(app)/invoices/[id]/page.tsx", "invoice"],
    ];
    for (const [p, kind] of pages) expect(read(p), p).toContain(`<DocumentFlowSlot kind="${kind}"`);
  });

  it("every query in the walker is scoped to the workspace", () => {
    const src = read("src/lib/docflow/server.ts");
    const froms = src.match(/\.from\(/g) ?? [];
    const scoped = src.match(/\.from\([^)]*\)\.select\([^)]*\)\.eq\("tenant_id", tenantId\)/g) ?? [];
    expect(froms.length).toBeGreaterThan(0);
    expect(scoped.length).toBe(froms.length);
  });
});
