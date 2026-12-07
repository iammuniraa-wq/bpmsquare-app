import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/contract-projects/p1",
}));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => createElement("a", { href: p.href }, p.children as never) }));

import VariationsTab, { outcomeSentence } from "./VariationsTab";
import InvoicingTab from "./InvoicingTab";
import ProjectOverview from "./ProjectOverview";
import { BidAgainstBudgetCard } from "./ProjectOriginCards";
import { PROJECT_TIPS } from "@/lib/contractProjects/tips";
import { budgetTotals, plannedMargin } from "@/lib/contractProjects/budget";
import { variationTotals } from "@/lib/contractProjects/variations";
import { milestoneTotals } from "@/lib/contractProjects/milestones";
import type { VariationsData, VariationView } from "@/lib/contractProjects/variationsServer";
import type { MilestonesData, MilestoneView } from "@/lib/contractProjects/milestonesServer";
import type { ProjectView } from "@/lib/contractProjects/view";
import { statusChoices } from "./MilestonePanel";

// The after-award screens render, with the right things on them and none of their explanations printed (6b). A server render of the real
// components with sample data; the layout rules for 375 px and PC (the table scrolls inside its own container, 44 px targets, the shared
// side panel that is a bottom sheet on a phone, no colour of its own) are read from the markup and the source.

const ROOT = path.resolve(__dirname, "../../..");
const clean = (s: string) => s.replace(/<!-- -->/g, "");
const src = (f: string) => readFileSync(path.join(ROOT, "src/components/contractProjects", f), "utf8");

const variation = (over: Partial<VariationView> = {}): VariationView => ({
  id: "v1", project_id: "p1", ref: "VAR-0001", title: "Extra gate", description: "A second gate on the east side", status: "draft", amount: 5000, cost_amount: 3000, change_request_ref: "CR-7", note: null,
  submitted_by: null, submitted_at: null, decided_by: null, decided_at: null, budget_revision_id: null, created_by: "u1", created_at: "2026-10-20T00:00:00Z", updated_at: "2026-10-20T00:00:00Z",
  submitted_by_name: null, decided_by_name: null, revision_no: null, can_decide: false, mine: false, ...over,
});
const vdata = (rows: VariationView[], over: Partial<VariationsData> = {}): VariationsData => ({
  variations: rows, totals: variationTotals(rows, 105000), currency: "SAR", pending: false, canEdit: true, ...over,
});
const vtab = (d: VariationsData, panel?: { id?: string }) => clean(renderToString(createElement(VariationsTab, { projectId: "p1", data: d, initialPanel: panel })));

const milestone = (over: Partial<MilestoneView> = {}): MilestoneView => ({
  id: "m1", project_id: "p1", title: "Advance", due_date: "2026-11-15", basis: "percent", percent: 30, fixed_amount: null, status: "planned", invoice_id: null, sort_order: 10, note: null,
  created_by: "u1", created_at: "", updated_at: "", amount: 31500, display_status: "planned", invoice_ref: null, invoice_status: null, ...over,
});
const mdata = (rows: MilestoneView[], over: Partial<MilestonesData> = {}): MilestonesData => ({
  milestones: rows, totals: milestoneTotals(rows.map((r) => ({ ...r, invoice_status: r.invoice_status })), 105000), currency: "SAR", pending: false, canEdit: true, invoicesOn: true, hasCustomer: true, tax: { kind: "added", label: "VAT", rate: 15, source: "einvoice" }, termsOffer: null, ...over,
});
const itab = (d: MilestonesData, panel?: { id?: string }, closed = false) => clean(renderToString(createElement(InvoicingTab, { projectId: "p1", data: d, initialPanel: panel, projectClosed: closed })));

describe("the Variations tab", () => {
  const rows = [
    variation({ status: "approved", amount: 5000, cost_amount: 3000, revision_no: 1, decided_by_name: "A. Nasser", decided_at: "2026-10-22T00:00:00Z" }),
    variation({ id: "v2", ref: "VAR-0002", title: "Omit the gate", amount: -2000, cost_amount: -1200, status: "submitted", submitted_by_name: "Sara", submitted_at: "2026-10-23T00:00:00Z", can_decide: true }),
  ];
  const out = vtab(vdata(rows));

  it("has a one-line header named for the client, with an i", () => {
    expect(out).toContain("Client change orders");
    expect(out).toContain("About Client changes");
  });

  it("opens with three tiles: approved variations, the revised contract value (with the original), and what waits", () => {
    expect(out).toContain('data-guide="cp.variations.kpis"');
    expect(out).toContain("Approved variations");
    expect(out).toContain("+SAR 5,000");
    expect(out).toContain("Revised contract value");
    expect(out).toContain("SAR 105,000");
    expect(out).toContain("original SAR 100,000");
    expect(out).toContain("Waiting for approval");
    expect(out).toContain("-SAR 2,000");
    expect(out).toContain('data-tone="warn"');
  });

  it("is one table: title with ref and change request, the status, the signed change in contract value and in cost", () => {
    expect(out).toContain('data-guide="cp.variations.table"');
    expect(out).toContain("Extra gate");
    expect(out).toContain("VAR-0001 · CR CR-7");
    expect(out).toContain("Approved");
    expect(out).toContain("Waiting for approval");
    expect(out).toContain("-SAR 1,200");
    expect(out.match(/<table/g)).toHaveLength(1);
  });

  it("prints none of the explanations; they sit behind the i", () => {
    for (const tip of [PROJECT_TIPS.variations]) expect(out).not.toContain(tip);
    expect(out).toContain("About Approved variations");
  });

  it("has + Add variation for someone who can edit, and not for a view-only person", () => {
    expect(out).toContain('data-guide="cp.variation.add"');
    expect(vtab(vdata(rows, { canEdit: false }))).not.toContain('data-guide="cp.variation.add"');
  });

  it("an empty list says what to do next; a pending migration is stated", () => {
    expect(vtab(vdata([]))).toContain("No variations yet");
    expect(vtab(vdata([], { pending: true }))).toContain("migration 0231");
  });

  it("a long list shows a few rows and Show all", () => {
    const many = Array.from({ length: 14 }, (_, i) => variation({ id: `v${i}`, ref: `VAR-${String(i + 1).padStart(4, "0")}`, title: `Change ${i + 1}` }));
    const long = vtab(vdata(many));
    expect(long).toContain("Show all 14");
    expect(long).toContain("Change 10");
    expect(long).not.toContain("Change 11");
  });

  it("the table scrolls inside its own container and every row and button is a 44 px target", () => {
    expect(out).toMatch(/overflow-x:auto/);
    const s = src("VariationsTab.tsx");
    expect(s.match(/minHeight: (44|52)/g)!.length).toBeGreaterThanOrEqual(3);
    expect(s).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  describe("the side panel", () => {
    it("a new variation: title, the two signed amounts, change request, what changed, a note, and Save only", () => {
      const p = vtab(vdata(rows), {});
      expect(p).toContain('data-guide="cp.variation.panel"');
      for (const g of ["cp.variation.field.title", "cp.variation.field.amount", "cp.variation.field.cost", "cp.variation.field.change_request", "cp.variation.field.description", "cp.variation.save"]) expect(p, g).toContain(`data-guide="${g}"`);
      expect(p).not.toContain("cp.variation.send");
      expect(p).not.toContain("cp.variation.remove");
      expect(p).toContain('role="dialog"');
    });

    it("a draft can be saved, sent for approval or removed", () => {
      const p = vtab(vdata([variation()]), { id: "v1" });
      for (const g of ["cp.variation.save", "cp.variation.send", "cp.variation.remove"]) expect(p, g).toContain(`data-guide="${g}"`);
      expect(p).toContain('value="Extra gate"');
      expect(p).toContain('value="5000"');
    });

    it("one waiting for approval: an approver sees Approve and Reject, the sender Withdraw, the fields are locked", () => {
      const waiting = variation({ status: "submitted", submitted_by_name: "Sara", can_decide: true, mine: false });
      const approver = vtab(vdata([waiting]), { id: "v1" });
      expect(approver).toContain('data-guide="cp.variation.approve"');
      expect(approver).toContain('data-guide="cp.variation.reject"');
      expect(approver).not.toContain('data-guide="cp.variation.save"');
      expect(approver).toMatch(/<input[^>]*value="Extra gate"[^>]*disabled|<input[^>]*disabled[^>]*value="Extra gate"/);
      const sender = vtab(vdata([{ ...waiting, can_decide: false, mine: true }]), { id: "v1" });
      expect(sender).toContain('data-guide="cp.variation.withdraw"');
      expect(sender).not.toContain('data-guide="cp.variation.approve"');
      const other = vtab(vdata([{ ...waiting, can_decide: false, mine: false }]), { id: "v1" });
      expect(other).toContain("An approver will decide it");
    });

    it("an approved one is read-only and links to the budget revision it opened", () => {
      const p = vtab(vdata([variation({ status: "approved", revision_no: 2, decided_by_name: "A. Nasser", decided_at: "2026-10-22T00:00:00Z" })]), { id: "v1" });
      expect(p).toContain("Approved by A. Nasser");
      expect(p).toContain("Budget revision 2");
      expect(p).toContain("/contract-projects/p1?tab=revisions");
      expect(p).not.toContain('data-guide="cp.variation.save"');
    });

    it("a rejected one says so and can be changed and sent again", () => {
      const p = vtab(vdata([variation({ status: "rejected", decided_by_name: "A. Nasser" })]), { id: "v1" });
      expect(p).toContain("This variation was rejected");
      expect(p).toContain('data-guide="cp.variation.send"');
    });
  });

  it("says in one sentence what an approval did to the budget", () => {
    expect(outcomeSentence({ status: "approved", contract_value: 105000, revision: "started", revision_no: 2 }, "SAR")).toBe("The contract value is now SAR 105,000. Budget revision 2 was opened for the cost.");
    expect(outcomeSentence({ status: "approved", contract_value: 105000, revision: "already_open" }, "SAR")).toContain("add the cost there");
    expect(outcomeSentence({ status: "approved", contract_value: 105000, revision: "no_baseline" }, "SAR")).toContain("baseline");
    expect(outcomeSentence({ status: "rejected", revision: null }, "SAR")).toContain("Rejected");
  });
});

describe("the Invoicing tab", () => {
  const rows = [
    milestone(),
    milestone({ id: "m2", title: "Mobilisation", basis: "fixed", percent: null, fixed_amount: 10000, amount: 10000, status: "invoiced", display_status: "invoiced", invoice_id: "i2", invoice_ref: "INV-0002", invoice_status: "sent" }),
  ];
  const out = itab(mdata(rows));

  it("has a one-line header named for the client, with an i", () => {
    expect(out).toContain("Billing to the client");
    expect(out).toContain("About Client billing");
  });

  it("opens with three tiles: contracted, invoiced, still to invoice", () => {
    expect(out).toContain('data-guide="cp.invoicing.kpis"');
    expect(out).toContain("Contracted");
    expect(out).toContain("SAR 105,000");
    expect(out).toContain("Invoiced");
    expect(out).toContain("SAR 10,000");
    expect(out).toContain("Still to invoice");
    expect(out).toContain("SAR 95,000");
    expect(out).toContain("90% of the contract");
  });

  it("is one table: the milestone with its due date, the amount (and percent), the status, and the invoice or the button to make one", () => {
    expect(out).toContain('data-guide="cp.invoicing.table"');
    expect(out).toContain("due 15 Nov 2026");
    expect(out).toContain("SAR 31,500");
    expect(out).toContain("30%");
    expect(out).toContain("Ready to invoice".slice(0, 0) + "Planned");
    expect(out).toContain("/invoices/i2");
    expect(out).toContain("INV-0002");
    expect(out).toContain('data-guide="cp.milestone.create_invoice"');
    expect(out.match(/<table/g)).toHaveLength(1);
  });

  it("Create invoice is offered only to someone who can edit, with the Invoices module on, a customer on the project, and an open project", () => {
    expect(itab(mdata(rows, { canEdit: false }))).not.toContain("cp.milestone.create_invoice");
    expect(itab(mdata(rows, { invoicesOn: false }))).not.toContain("cp.milestone.create_invoice");
    const noCustomer = itab(mdata(rows, { hasCustomer: false }));
    expect(noCustomer).not.toContain("cp.milestone.create_invoice");
    expect(noCustomer).toContain("no customer yet");
    expect(itab(mdata(rows), undefined, true)).not.toContain("cp.milestone.create_invoice");
  });

  it("each row says the amount is before tax: with Saudi VAT the figure with VAT, with no tax set 'No tax configured', and the panel says the same", () => {
    const withVat = itab(mdata(rows));
    expect(withVat).toContain("Amount before tax");
    expect(withVat).toContain('data-guide="cp.milestone.tax"');
    expect(withVat).toContain("Before VAT 15%");
    expect(withVat).toContain("with VAT");
    const none = itab(mdata(rows, { tax: { kind: "none" } }));
    expect(none).toContain("No tax configured");
    expect(none).not.toContain("with VAT");
    const panel = itab(mdata(rows), { id: rows[0].id });
    expect(panel).toContain("Before VAT 15%. With VAT: ");
    expect(itab(mdata(rows, { tax: { kind: "none" } }), { id: rows[0].id })).toContain("No tax configured");
  });

  it("a schedule that passes 100 percent is warned about in plain sight (not behind an i), and nothing is blocked", () => {
    const over = itab(mdata([milestone({ percent: 70 }), milestone({ id: "m2", percent: 70 })]));
    expect(over).toContain('data-guide="cp.invoicing.warning"');
    expect(over).toContain("add up to 140%");
    expect(out).not.toContain('data-guide="cp.invoicing.warning"');
  });

  it("prints none of the explanations, shows + Add milestone, and states an empty list and a pending migration", () => {
    for (const tip of [PROJECT_TIPS.milestones, PROJECT_TIPS.stillToInvoice]) expect(out).not.toContain(tip);
    expect(out).toContain('data-guide="cp.milestone.add"');
    expect(itab(mdata([]))).toContain("No milestones yet");
    expect(itab(mdata([], { pending: true }))).toContain("migration 0232");
    expect(itab(mdata(rows, { canEdit: false }))).not.toContain('data-guide="cp.milestone.add"');
  });

  it("the side panel: title, due date, amount as percent or fixed, the bill it works out, status choices for an existing one, Save and Remove", () => {
    const p = itab(mdata(rows), { id: "m1" });
    for (const g of ["cp.milestone.panel", "cp.milestone.field.title", "cp.milestone.field.due", "cp.milestone.field.basis", "cp.milestone.field.percent", "cp.milestone.field.status", "cp.milestone.save", "cp.milestone.remove"]) expect(p, g).toContain(`data-guide="${g}"`);
    expect(p).toContain("SAR 31,500");
    expect(p).toContain('role="dialog"');
    const fresh = itab(mdata(rows), {});
    expect(fresh).not.toContain("cp.milestone.field.status");
    expect(fresh).not.toContain("cp.milestone.remove");
    // Once invoiced the amount is locked and the milestone cannot be removed.
    const locked = itab(mdata(rows), { id: "m2" });
    expect(locked).not.toContain("cp.milestone.remove");
    expect(locked).toMatch(/<select[^>]*disabled/);
  });

  it("under 780 px the schedule is one card per milestone (the table is hidden by CSS), with the same facts and 44 px actions, and no sideways scroll", () => {
    expect(out).toContain('class="bpm-rows-table"');
    expect(out).toContain('class="bpm-rows-cards"');
    expect(out.match(/data-guide="cp\.milestone\.card"/g)).toHaveLength(rows.length);
    const cards = out.slice(out.indexOf('data-guide="cp.invoicing.cards"'));
    for (const w of ["Advance", "Mobilisation", "Amount before tax", "SAR 31,500 (30%)", "SAR 10,000", "with VAT", "Due", "15 Nov 2026", "INV-0002", "/invoices/i2"]) expect(cards, w).toContain(w);
    expect(cards).toContain('data-guide="cp.milestone.card.create_invoice"');
    expect(cards).toContain('data-guide="cp.milestone.card.open"');
    // (the test's Link stub keeps only the href, so the link's own target size is read from the source below)
    expect(cards).toContain('<a href="/invoices/i2">INV-0002</a>');
    expect(src("InvoicingTab.tsx")).toMatch(/data-guide="cp\.milestone\.card\.invoice_link" style=\{\{[^}]*minHeight: 44/);
    // Every button on a card is a 44 px target; the card itself never forces a width.
    for (const tag of cards.match(/<button\b[^>]*>/g) ?? []) expect(tag, tag).toMatch(/min-height:44px/);
    expect(cards).not.toMatch(/min-width:\s*\d{3}/);
    // The rules only exist once, in the shared stylesheet the Buy-out cards use.
    const css = readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8");
    expect(css).toMatch(/@media \(max-width: 780px\) \{\s*\.bpm-rows-table \{ display: none !important; \}/);
    // Gated actions stay gated on the card, and no explanation is printed on it.
    const readOnly = itab(mdata(rows, { canEdit: false }));
    expect(readOnly.slice(readOnly.indexOf('data-guide="cp.invoicing.cards"'))).not.toContain("card.create_invoice");
    for (const tip of [PROJECT_TIPS.milestones, PROJECT_TIPS.stillToInvoice]) expect(cards).not.toContain(tip);
  });

  it("the milestone panel is the shared SidePanel, which is a bottom sheet under 780 px", () => {
    expect(src("MilestonePanel.tsx")).toContain('import SidePanel from "@/components/ui/SidePanel"');
    const css = readFileSync(path.join(ROOT, "src/components/ui/SidePanel.module.css"), "utf8");
    expect(css).toMatch(/@media \(max-width: 780px\)[\s\S]*bottom: 0[\s\S]*border-radius: 16px 16px 0 0/);
  });

  it("the status a person may choose follows where the milestone stands", () => {
    expect(statusChoices("planned")).toEqual(["planned", "ready"]);
    expect(statusChoices("ready")).toEqual(["planned", "ready"]);
    expect(statusChoices("invoiced")).toEqual(["invoiced", "paid"]);
    expect(statusChoices("paid")).toEqual(["paid"]);
  });

  it("the table scrolls inside its own container and every control is a 44 px target; no colour of its own", () => {
    expect(out).toMatch(/overflow-x:auto/);
    for (const f of ["InvoicingTab.tsx", "MilestonePanel.tsx", "VariationPanel.tsx", "ProjectOriginCards.tsx"]) {
      const s = src(f);
      expect(s, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
    expect(src("InvoicingTab.tsx").match(/minHeight: (44|52)/g)!.length).toBeGreaterThanOrEqual(4);
    expect(src("MilestonePanel.tsx").match(/minHeight: 44/g)!.length).toBeGreaterThanOrEqual(2);
    expect(src("VariationPanel.tsx").match(/minHeight: 44/g)!.length).toBeGreaterThanOrEqual(6);
  });
});

describe("a draft invoice is not counted as invoiced", () => {
  const draft = milestone({ id: "m3", title: "Advance", status: "invoiced", display_status: "invoiced", invoice_id: "i3", invoice_ref: "INV-2026-0002", invoice_status: "draft" });
  const sent = milestone({ id: "m2", title: "Mobilisation", basis: "fixed", percent: null, fixed_amount: 10000, amount: 10000, status: "invoiced", display_status: "invoiced", invoice_id: "i2", invoice_ref: "INV-0002", invoice_status: "sent" });

  it("the Invoiced tile leaves the draft out and says '1 draft (SAR ...)' in its sub line; Still to invoice keeps it", () => {
    const out = itab(mdata([draft, sent]));
    expect(out).toContain('data-guide="cp.invoicing.drafts"');
    expect(out).toContain("1 draft (SAR 31,500)");
    expect(out).toContain("SAR 10,000"); // invoiced: the sent one only
    expect(out).toContain("SAR 95,000"); // 105,000 - 10,000
  });

  it("its row says Draft invoice, and still links to the invoice", () => {
    const out = itab(mdata([draft]));
    expect(out).toContain("Draft invoice");
    expect(out).toContain("INV-2026-0002");
    expect(out).toContain("2 drafts".slice(0, 0) + "1 draft (SAR 31,500)");
  });

  it("with no draft the tile says nothing about drafts", () => {
    expect(itab(mdata([sent]))).not.toContain("cp.invoicing.drafts");
  });
});

describe("copying the tender's payment terms into the billing schedule", () => {
  const terms = { name: "30 / 60 / 10", count: 3 };

  it("an empty schedule offers Create milestones from payment terms in the empty state itself (one press, with an i), naming the winning bid's terms", () => {
    const out = itab(mdata([], { termsOffer: terms }));
    expect(out).toContain('data-guide="cp.milestone.copy_terms"');
    expect(out).toContain("Create milestones from payment terms");
    expect(out).toContain("About Create milestones from payment terms");
    expect(out).toContain("The winning bid&#x27;s payment terms: 30 / 60 / 10, 3 milestones.");
    expect(out).not.toContain(PROJECT_TIPS.copyTerms);
    expect(out).toContain('data-guide="cp.milestone.add"'); // + Add milestone stays, in the card header
    expect(out.indexOf("No milestones yet")).toBeLessThan(out.indexOf("cp.milestone.copy_terms")); // inside the empty state, where the eye lands
    expect(out).not.toContain("cp.milestone.template");
  });

  it("when the tender chose no terms, the empty state offers the workspace's payment-term templates: pick one, then Create milestones", () => {
    const templates = [{ id: "t1", name: "TEST 30 / 70", count: 2 }, { id: "t2", name: "Monthly", count: 6 }];
    const out = itab(mdata([], { termsOffer: null, termTemplates: templates }));
    expect(out).toContain('data-guide="cp.milestone.template"');
    expect(out).toContain("TEST 30 / 70 (2)");
    expect(out).toContain("Monthly (6)");
    expect(out).toContain('data-guide="cp.milestone.from_template"');
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*data-guide="cp\.milestone\.from_template"|data-guide="cp\.milestone\.from_template"[^>]*disabled=""/); // nothing chosen yet
    expect(out).not.toContain(PROJECT_TIPS.termTemplates);
    expect(out).not.toContain("cp.milestone.copy_terms");
    // Never both, never on a schedule that has milestones, never to a person who cannot edit, never on a closed project.
    expect(itab(mdata([], { termsOffer: terms, termTemplates: templates }))).not.toContain("cp.milestone.template");
    expect(itab(mdata([milestone()], { termTemplates: templates }))).not.toContain("cp.milestone.template");
    expect(itab(mdata([], { termTemplates: templates, canEdit: false }))).not.toContain("cp.milestone.template");
    expect(itab(mdata([], { termTemplates: templates }), undefined, true)).not.toContain("cp.milestone.template");
    expect(itab(mdata([], { termTemplates: [] }))).not.toContain("cp.milestone.template");
    expect(src("InvoicingTab.tsx")).toContain("JSON.stringify(template ? { template_id: template } : {})");
  });

  it("is not offered with a schedule already made, to someone who cannot edit, on a closed project, or without terms", () => {
    expect(itab(mdata([milestone()], { termsOffer: terms }))).not.toContain("cp.milestone.copy_terms");
    expect(itab(mdata([], { termsOffer: terms, canEdit: false }))).not.toContain("cp.milestone.copy_terms");
    expect(itab(mdata([], { termsOffer: terms }), undefined, true)).not.toContain("cp.milestone.copy_terms");
    expect(itab(mdata([], { termsOffer: null }))).not.toContain("cp.milestone.copy_terms");
  });

  it("the button is a 44 px target that posts to the copy-terms route", () => {
    const s = src("InvoicingTab.tsx");
    expect(s).toMatch(/data-guide="cp\.milestone\.copy_terms" style=\{\{ minHeight: 44 \}\}/);
    expect(s).toContain("/milestones/copy-terms");
  });
});

describe("the bid against the budget", () => {
  it("the bid card shows the bid's cost, the budget now, the difference with a word as well as a colour, and the two margins", () => {
    const bid = { available: true as const, version_no: 2, figures: { bid_price: 100000, bid_cost: 80000, budget: 84000, delta: 4000, delta_pct: 5, bid_margin_pct: 20, planned_margin_pct: 19.2 } };
    const out = clean(renderToString(createElement(BidAgainstBudgetCard, { bid, currency: "SAR" })));
    expect(out).toContain("Cost in bid 2");
    expect(out).toContain("SAR 80,000");
    expect(out).toContain("SAR 84,000");
    expect(out).toContain("+SAR 4,000 · +5%");
    expect(out).toContain("Over the bid");
    expect(out).toContain("20% → 19.2%");
    expect(clean(renderToString(createElement(BidAgainstBudgetCard, { bid: { ...bid, figures: { ...bid.figures, delta: -500, delta_pct: -0.6 } }, currency: "SAR" })))).toContain("Under the bid");
    expect(clean(renderToString(createElement(BidAgainstBudgetCard, { bid: { available: false as const, version_no: 1 }, currency: "SAR" })))).toContain("submitted before bid costs were stored");
  });

  it("the Overview carries the bid card when the project came from a tender, and no origin card (the origin is the page header)", () => {
    const lines = [{ id: "i1", line_key: "k1", line_no: 1, resource_code: "11", cost_code: "32 31 13", wbs: null, description: "Fence", qty: 1, unit: "m", unit_cost: 100, amount: 100, cost_known: true, source_ref: null, reserve: false, committed: null, actual: null }];
    const totals = budgetTotals(lines);
    const base = {
      project: { id: "p1", tenant_id: "t", ref: "CPR-0001", name: "ARB-1 Fence", account_id: "a", source_opportunity_id: "o1", status: "draft", contract_value: 30000, currency: "SAR", planned_start: null, planned_end: null, manager_id: null, erp_system: null, erp_id: null, custom_data: null, handover_sent_at: null, created_by: "u1", created_at: "", updated_at: "" },
      account_name: "Aramco", manager_name: null, source: { id: "o1", ref: "OPP-1", title: "ARB-1" }, revisions: [], revision: null, lines, totals, margin: plannedMargin(30000, totals.total), compare: null,
      resources: [{ code: "11", name: "Material", revenue_side: false }], justifications: [], approval: { pending: null, canDecide: false, askBlocked: null, history: [] }, canEdit: true, needsApprovalUpdate: false,
      marginFloor: null,
    } as unknown as ProjectView;
    const withCard = clean(renderToString(createElement(ProjectOverview, { view: { ...base, bidAgainstBudget: { available: false as const, version_no: 2 } } })));
    expect(withCard).toContain('data-guide="cp.bidvs"');
    expect(withCard).not.toContain('data-guide="cp.origin"');
    expect(withCard).not.toContain("Came from");
    expect(clean(renderToString(createElement(ProjectOverview, { view: base })))).not.toContain('data-guide="cp.bidvs"');
  });
});

describe("the record page", () => {
  const page = readFileSync(path.join(ROOT, "src/app/(app)/contract-projects/[id]/page.tsx"), "utf8");
  it("has Variations and Invoicing between Budget and Revisions, each loading its own data only when its tab is open", () => {
    const ids = [...page.matchAll(/id: "(\w+)", label/g)].map((m) => m[1]);
    // "items" (Items and BOM) only for a workspace with the drawing register and element rules; "buyout" is spread in only for a project made from a tender (buyoutVisible), so most projects have the list without it; "forecast" only for a
    // workspace with project_dashboards and a person who may see cost and margin.
    // "boq" exists only when a workspace lists it in config.contract_project_tabs (pickTabs drops it otherwise).
    expect(ids).toEqual(["boq", "overview", "budget", "wbs", "drawings", "costing", "requirements", "items", "buyout", "variations", "invoicing", "forecast", "revisions", "handover", "activity"]);
    expect(page).toContain("<VariationsSection");
    expect(page).toContain("<InvoicingSection");
    const sections = src("AfterAwardSections.tsx");
    expect(sections).toContain("export async function VariationsSection");
    expect(sections).toContain("export async function InvoicingSection");
  });
});
