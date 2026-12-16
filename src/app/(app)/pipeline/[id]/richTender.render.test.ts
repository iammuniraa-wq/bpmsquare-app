import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import type { Opportunity, OpportunityLine } from "@/lib/types";
import { tenderStages } from "@/lib/tender/rules";
import type { TenderView } from "@/lib/tender/views";
import { TenantProvider } from "@/lib/tenant-context";

// The Rich tender record (docs/design/tender-revamp-rich-plan.md): the compact header, eight tabs in order, one pill, one primary button,
// no stepper, no stat strip, and the same page with Rich off keeps the old tabs and the stepper.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/pipeline/x",
}));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown; className?: string }) => createElement("a", { href: p.href, className: p.className }, p.children as never) }));

import OpportunityDetailClient from "./OpportunityDetailClient";

const clean = (h: string) => h.replace(/<!-- -->/g, "");
const OPP = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const baseOpp = { id: OPP, tenant_id: "t1", ref: "OPP-2", title: "Valves for Plant 4", account_id: "acc", contact_id: null, stage: "estimating", outcome: "open", amount: 5000, probability: 25, owner_id: "u1", team: [], source: "direct", created_at: "2026-10-01T00:00:00Z", stage_since: "2026-10-01T00:00:00Z", expected_close: null, description: null, competitor: null, closed_at: null, loss_reason: null, probability_override: null, probability_override_reason: null };
const line = (id: string) => ({ id, tenant_id: "t1", opportunity_id: OPP, sl_no: id, description: `Gate valve ${id}`, uom: "Nos", qty: 2, rate: 100, discount_pct: 0, amount: 200, product_id: null, pricing_document_id: null, rfq_line_id: null, group_id: null, group_label: null, group_type: null, break_of: null, break_qty: null, is_selected: true, show_on_pdf: true }) as unknown as OpportunityLine;
const view: TenderView = {
  tender_no: "ARB-1", issuer_name: "Aramco", issuer_account_id: null, portal: "ariba", closing_at: "2026-10-30T09:00:00.000Z", bid_bond_amount: null, bid_bond_currency: null,
  bid_bond_expiry: null, addenda_count: 0, decision: null, decision_reason: null, decided_by_name: null, decided_at: null, source_email_id: null, bond_status: "requested", bond_released_at: null, bond_released_by_name: null,
};

function page(o: { rich: boolean; stage?: string; outcome?: string; tab?: string; costing?: boolean; room?: boolean; boq?: Record<string, unknown> }) {
  const tender = {
    view, room: o.room ? { pending: false, unread: 2, isAdmin: true } : null, approval: null, accounts: [], nowIso: "2026-10-26T00:00:00Z", timezone: "Asia/Riyadh",
    bids: { versions: [], pending: false, working_total: 0, canEdit: true }, interactions: { canEdit: true },
    costing: o.costing ? { canEdit: true } : null, boq: o.boq ?? { hasBoq: true, lines: 4, unpriced: 1, stale: 0, noProduct: 0, amount: 300 },
  };
  const opp = { ...baseOpp, stage: o.stage ?? "estimating", outcome: o.outcome ?? "open" } as unknown as Opportunity & { stage_since: string };
  const tenant = { id: "t", slug: "s", name: "S", features: { next_experience: o.rich }, config: { appearance: { ui_theme: o.rich ? "nextgen2" : "classic", rich_ui: o.rich } } } as never;
  return clean(renderToString(createElement(TenantProvider, {
    tenant, userRole: "admin",
    children: createElement(OpportunityDetailClient, {
      opp, accountName: "Aramco", contacts: [], initialLines: [line("1")], linesVersion: "v1", quotes: [], stages: tenderStages(),
      members: [], products: [], pricingEnabled: false, standardQuotesEnabled: true, todayKey: "2026-10-26", currentUserId: "u1",
      activity: createElement("div", null, "CHANGE-HISTORY"), related: createElement("div", null, "RELATED-BODY"), tender, initialTab: o.tab,
    } as never),
  } as never)));
}
const tabNames = (h: string) => [...h.matchAll(/<button[^>]*role="tab"[^>]*>([^<]*)/g)].map((m) => m[1].trim());

describe("the Rich tender record", () => {
  it("has one status pill, one primary button and no stepper, no Details section, no stat strip", () => {
    const h = page({ rich: true });
    expect(h).toContain('data-rich-record="true"');
    expect([...h.matchAll(/data-guide="record\.primary"/g)]).toHaveLength(1);
    expect(h).not.toContain("Won or lost");
    expect(h).not.toContain("Next:");
    expect(h).not.toContain("tender-savebar");
    expect(h).toContain('href="/pipeline?tab=tenders" class="rich-rh__back"');
  });

  it("draws the stage bar with 6 segments", () => {
    const h = page({ rich: true });
    expect(h).toContain("Stage <b>Estimating</b> · 3 of 6");
    expect([...h.matchAll(/<li title="/g)]).toHaveLength(6);
  });

  it("shows four key facts: bid ends, bid decision, client and value", () => {
    const h = page({ rich: true });
    expect([...h.matchAll(/<dt>([^<]*)<\/dt>/g)].map((m) => m[1])).toEqual(["Bid ends", "Bid decision", "Client", "Value"]);
  });

  it("offers Price N lines as the primary while lines are unpriced", () => {
    expect(page({ rich: true })).toContain("Price 1 line");
  });

  it("lists eight tabs in order, the work first", () => {
    const h = page({ rich: true, costing: true, room: true });
    expect(tabNames(h)).toEqual(["Bill of quantities", "Costing", "Bid", "Room", "Competitors", "Related", "Activity", "Details"]);
  });

  it("leaves Costing and Room out when their modules are off", () => {
    const h = page({ rich: true });
    expect(tabNames(h)).toEqual(["Bill of quantities", "Bid", "Competitors", "Related", "Activity", "Details"]);
  });

  it("opens on the Bill of quantities, or on Bid once the tender is closed", () => {
    expect(page({ rich: true })).toContain("Loading the Bill of quantities");
    expect(page({ rich: true, stage: "awarded", outcome: "won" })).toContain('data-guide="tender.bids"');
  });

  it("sends the old Overview and Interactions names to Details and Activity", () => {
    expect(page({ rich: true, tab: "overview" })).toContain('data-guide="tender.details"');
    expect(page({ rich: true, tab: "interactions" })).toContain('data-guide="tender.activity"');
  });

  it("Details has no bottom save bar and its fields are reachable", () => {
    const h = page({ rich: true, tab: "details" });
    expect(h).toContain("Tender number");
    expect(h).toContain("Change requests");
    expect(h).toContain("Description");
    expect(h).not.toContain("bpm-form-footer");
  });

  it("Related shows what the page passes in", () => {
    expect(page({ rich: true, tab: "related" })).toContain("RELATED-BODY");
  });

  it("does not put Withdrawn or Files anywhere until they are asked for", () => {
    expect(page({ rich: true })).not.toContain("Interactions");
  });
});

describe("a workspace that is not on Rich", () => {
  it("keeps the stepper, the Details section and the old tab list", () => {
    const h = page({ rich: false, costing: true, room: true });
    expect(h).toContain("Won or lost");
    expect(h).not.toContain('data-rich-record="true"');
    expect(tabNames(h)).toEqual(["Overview", "Bill of quantities", "Costing", "Bid", "Interactions", "Room", "Competitors"]);
  });
});
