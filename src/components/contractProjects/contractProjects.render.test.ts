import { describe, it, expect, vi } from "vitest";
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

import ProjectOverview from "./ProjectOverview";
import ProjectKpiStrip from "./ProjectKpiStrip";
import { pillar } from "@/lib/theme";
import BudgetGrid from "./BudgetGrid";
import RevisionsPanel from "./RevisionsPanel";
import HandoverPanel from "./HandoverPanel";
import ApprovalControls from "./ApprovalControls";
import ContractProjectBanner from "./ContractProjectBanner";
import { budgetTotals, diffRevisions, marginView } from "@/lib/contractProjects/budget";
import { allocationView } from "@/lib/contractProjects/allocation";
import { projectPath } from "@/lib/contractProjects/path";
import ProjectPathBar from "./ProjectPathBar";
import BudgetOrdered from "./BudgetOrdered";
import { costText, costTyped } from "./AllocationTable";
import type { BuyoutData } from "./buyout/types";
import { PROJECT_TIPS } from "@/lib/contractProjects/tips";
import type { ProjectView } from "@/lib/contractProjects/view";
import type { BudgetLine } from "@/lib/contractProjects/types";

// The contract project screens render, with the right things on them and none of their explanations printed (6b). A server render of
// the real components with sample data; the layout rules (one column under 900 px, the grid scrolling inside its own container, 44 px
// targets) are read from the markup and the source.

const ROOT = path.resolve(__dirname, "../../..");
const strip = (s: string) => s.replace(/<!-- -->/g, "");

const line = (over: Partial<BudgetLine> = {}): BudgetLine => ({
  id: "i1", line_key: "k1", line_no: 1, resource_code: "11", cost_code: "32 31 13", wbs: "1.1", description: "Chain link fence", qty: 100, unit: "m", unit_cost: 120, amount: 12000,
  cost_known: true, source_ref: null, reserve: false, committed: null, actual: null, allocated: true, client_rate: null, client_amount: null, source_line_id: null, ...over,
});
const lines = [
  line(), line({ id: "i2", line_key: "k2", line_no: 2, resource_code: "31", cost_code: null, description: "Labour", unit_cost: 250, qty: 40, amount: 10000 }),
  line({ id: "i3", line_key: "k3", line_no: 3, resource_code: "11", description: "Gate", qty: 1, unit_cost: 800, amount: 800, reserve: true }),
];
const rev = (over: Record<string, unknown> = {}) => ({ id: "r0", project_id: "p1", rev_no: 0, status: "draft", justification_code: null, justification_text: null, created_by: "u1", created_at: "2026-10-26T00:00:00Z", approved_by: null, approved_at: null, locked_at: null, total: 22800, created_by_name: "Sara", approved_by_name: null, ...over });
const totals = budgetTotals(lines);

const view = (over: Partial<ProjectView> = {}): ProjectView => ({
  project: { id: "p1", tenant_id: "t", ref: "CPR-0001", name: "ARB-1 Fence", account_id: "a", source_opportunity_id: "o1", status: "draft", contract_value: 30000, currency: "SAR", planned_start: "2026-11-01", planned_end: "2027-03-01", manager_id: null, erp_system: null, erp_id: null, custom_data: null, handover_sent_at: null, allocation_basis: "line", created_by: "u1", created_at: "", updated_at: "" },
  account_name: "Aramco", manager_name: "A. Nasser", source: { id: "o1", ref: "OPP-1", title: "ARB-1" },
  revisions: [rev()] as ProjectView["revisions"], revision: rev() as ProjectView["revision"], lines, totals, margin: marginView(30000, totals, null), compare: null,
  allocation: allocationView({ allocation_basis: "line", contract_value: 30000 }, lines, [], null), packages: [], packagesPending: false, packagesTreePending: false,
  resources: [{ code: "11", name: "Material", revenue_side: false }, { code: "31", name: "Man Power", revenue_side: false }, { code: "91", name: "Revenue", revenue_side: true }],
  justifications: [{ code: "scope_change", name: "Scope change" }, { code: "other", name: "Other" }],
  approval: { pending: null, canDecide: false, askBlocked: null, history: [] }, canEdit: true, needsApprovalUpdate: false,
  marginFloor: null, path: projectPath({ status: "draft", handover_sent_at: null }, false), ...over,
});

describe("Overview", () => {
  const out = strip(renderToString(createElement(ProjectOverview, { view: view() })));

  it("does not repeat the key figures: they appear once, in the page header section", () => {
    expect(out).not.toContain('data-guide="cp.kpis"');
    expect(out).not.toContain("Planned margin");
    expect(out).not.toContain("from the awarded tender");
    expect(out).not.toContain("Baseline · Draft");
  });

  it("shows ONE graph, Where the budget goes: the cost types and a Margin segment, in one legend row", () => {
    expect(out).toContain("Where the budget goes");
    expect(out).toContain('data-guide="cp.bar"');
    expect(out).toContain('data-guide="cp.stack"');
    expect(out).toContain("Material");
    expect(out).toContain("Man Power");
    expect(out).toContain("Margin 24%"); // (30000 - 22800) / 30000
    expect(out).toContain("Budget SAR 22,800 of contract value SAR 30,000. The rest is your margin.");
    expect(out).toContain("Material: SAR 12,800");
    expect(out).not.toContain("Budget against contract value");
    expect(out).not.toContain("Budget by cost type");
    expect(out).not.toContain("Over by");
  });

  it("an over-allocated budget fills the bar and says Over by in red", () => {
    const over = strip(renderToString(createElement(ProjectOverview, { view: view({ project: { ...view().project, contract_value: 20000 } }) })));
    expect(over).toContain("Over by SAR 2,800");
    expect(over).not.toContain("Margin ");
  });

  it("opens with a Needs-you banner: the approval action and each thing to fix as a link, before the graph", () => {
    expect(out).toContain('data-guide="cp.needs_you"');
    expect(out.indexOf('data-guide="cp.needs_you"')).toBeLessThan(out.indexOf('data-guide="cp.bar"'));
    expect(out).toContain('data-guide="cp.approval.ask"');
    expect(out).toContain("1 line without a cost code");
    expect(out).toContain("/contract-projects/p1?tab=budget");
    expect(out).toContain(">Fix<");
    expect(out).not.toContain("estimated cost");
    expect(out).not.toContain('data-guide="cp.attention"');
  });

  it("omits the banner altogether (not an empty card) when nothing is waiting for this person", () => {
    const fixed = lines.map((l) => ({ ...l, cost_code: "32 31 13" }));
    const quiet = strip(renderToString(createElement(ProjectOverview, { view: view({ lines: fixed, totals: budgetTotals(fixed), canEdit: false }) })));
    expect(quiet).not.toContain("cp.needs_you");
    expect(quiet).not.toContain("Needs you");
  });

  it("a person who may only decide sees Approve and Reject in the banner, and nothing about asking", () => {
    const pending = { id: "ar1", revision_id: "r0", rev_no: 0, status: "pending" as const, reason: null, requested_by_name: "Sara", requested_at: "2026-10-26T00:00:00Z", decided_by_name: null, decided_at: null, comment: null, mine: false };
    const waiting = strip(renderToString(createElement(ProjectOverview, { view: view({ revision: rev({ status: "pending" }) as ProjectView["revision"], approval: { pending, canDecide: true, askBlocked: null, history: [] } }) })));
    expect(waiting).toContain("cp.approval.approve");
    expect(waiting).toContain("cp.approval.reject");
    expect(waiting).not.toContain("cp.approval.ask");
  });

  it("keeps the project details folded away, with a one-line summary, and prints none of the explanations", () => {
    expect(out).toContain("Project details");
    expect(out).toContain("A. Nasser · 01 Nov 2026");
    expect(out).not.toContain("Planned end");
    expect(out).not.toContain("Customer");
    for (const tip of [PROJECT_TIPS.whereBudgetGoes, PROJECT_TIPS.plannedMargin, PROJECT_TIPS.erpId]) expect(out).not.toContain(tip);
    expect(out).toContain("About Where the budget goes");
  });

  it("the tender it came from is the page header's back link, not a card or a Details row", () => {
    expect(out).not.toContain("Came from");
    expect(out).not.toContain("/pipeline/o1");
    const page = readFileSync(path.join(ROOT, "src/app/(app)/contract-projects/[id]/page.tsx"), "utf8");
    expect(page).toContain("sourceType === \"tender\" && view.source ? { href: ROUTES.pipelineDetail(view.source.id)");
    expect(page).toContain("backHref={back.href}");
    expect(page).toContain("`Tender ${view.source.ref ?? view.source.title}`");
    expect(page).toContain("from bid v${origin.bid.version_no}");
  });

  it("a project from a tender whose budget is still 0 puts Fill from tender costs first in Needs you", () => {
    const fromTender = lines.map((l, i) => ({ ...l, source_line_id: `d${i}`, allocated: false, amount: 0, unit_cost: 0 }));
    const zero = budgetTotals(fromTender);
    const o = strip(renderToString(createElement(ProjectOverview, { view: view({ lines: fromTender, totals: zero, margin: marginView(30000, zero, null) }) })));
    expect(o).toContain("The budget is 0");
    expect(o).toContain(">Fill from tender costs<");
    expect(o.indexOf("Fill from tender costs")).toBeLessThan(o.indexOf("lines not allocated"));
    expect(readFileSync(path.join(ROOT, "src/components/contractProjects/ProjectOverview.tsx"), "utf8")).toContain('key: "fill"');
    // Not once a cost is in, not for a person who cannot edit, not on a project made by hand.
    expect(out).not.toContain("Fill from tender costs");
    expect(strip(renderToString(createElement(ProjectOverview, { view: view({ lines: fromTender, totals: zero, canEdit: false }) })))).not.toContain("Fill from tender costs");
    const byHand = fromTender.map((l) => ({ ...l, source_line_id: null }));
    expect(strip(renderToString(createElement(ProjectOverview, { view: view({ lines: byHand, totals: budgetTotals(byHand) }) })))).not.toContain("Fill from tender costs");
  });

  it("costs copied from a tender whose resource type nobody chose read as Not classified, never silently as Material", () => {
    const filled = [
      line({ id: "t1", line_key: "k1", source_line_id: "d1", resource_code: "11", amount: 9000, client_amount: 20000 }),
      line({ id: "t2", line_key: "k2", source_line_id: "d2", resource_code: "11", amount: 5000, client_amount: 5000 }),
    ];
    const o = strip(renderToString(createElement(ProjectOverview, { view: view({ lines: filled, totals: budgetTotals(filled) }) })));
    expect(o).toContain("Not classified 46.7%"); // 14,000 of 30,000
    expect(o).toContain("Not classified: SAR 14,000");
    expect(o).not.toContain("Material");
    expect(o).toContain("About Not classified");
    expect(o).not.toContain(PROJECT_TIPS.notClassified);
    // Once a person has set another resource type on a line, the breakdown is theirs.
    const sorted = [filled[0], { ...filled[1], resource_code: "31" }];
    const chosen = strip(renderToString(createElement(ProjectOverview, { view: view({ lines: sorted, totals: budgetTotals(sorted) }) })));
    expect(chosen).toContain("Material 30%");
    expect(chosen).toContain("Man Power 16.7%");
    expect(chosen).not.toContain("Not classified");
  });

  it("a project with no lines says where to add them", () => {
    const empty = strip(renderToString(createElement(ProjectOverview, { view: view({ lines: [], totals: budgetTotals([]), margin: marginView(30000, budgetTotals([]), null) }) })));
    expect(empty).toContain("Add budget lines on the Budget tab");
  });
});

describe("Key figures (shown once, on every tab)", () => {
  const out = strip(renderToString(createElement(ProjectKpiStrip, { view: view() })));

  it("is one section with three tiles: the contract value, the budget and the planned margin", () => {
    expect(out).toContain("Key figures");
    expect(out).toContain('data-guide="cp.kpis"');
    expect(out).toContain("SAR 30,000");
    expect(out).toContain("SAR 22,800");
    expect(out).toContain("24%"); // (30000 - 22800) / 30000
    expect(out).toContain("Baseline · Draft");
    expect(out).toContain("from the awarded tender");
    expect(out).not.toContain("Lines");
    expect(out.match(/data-tone=/g)).toHaveLength(3);
    expect(out).toContain('data-tone="info"');
    expect(out).toContain('data-tone="good"'); // margin 24%, no floor set
    expect(out).toContain(`background:${pillar.blue.bg}`);
    expect(out).toContain("repeat(auto-fit, minmax(170px, 1fr))"); // wraps on a phone
    // No colour literal in the tiles themselves (the section's own chrome is the shared SettingsSection).
    const tiles = out.slice(out.indexOf('data-guide="cp.kpis"'));
    expect(Object.values(pillar).reduce((h, p) => h.split(p.base).join(""), tiles)).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("the section is open on a PC, folds away on a phone, and says the contract and margin in its summary", () => {
    const src = readFileSync(path.join(ROOT, "src/components/contractProjects/ProjectKpiStrip.tsx"), "utf8");
    expect(src).toContain('id="cp.key_figures"');
    expect(src).toContain("defaultOpen defaultOpenNarrow={false}");
    expect(src).toContain("summary={`${money(p.contract_value, cur)} · margin ");
  });

  it("the margin goes amber under the workspace floor, red when negative, and never amber without a floor", () => {
    const tone = (v: ProjectView) => strip(renderToString(createElement(ProjectKpiStrip, { view: v })));
    // The page builder reads the workspace's floor into the margin's state; the strip only draws it.
    expect(tone(view({ marginFloor: 30, margin: marginView(30000, totals, 30) }))).toContain('data-tone="warn"'); // 24% under a 30% floor
    expect(tone(view({ marginFloor: 20, margin: marginView(30000, totals, 20) }))).not.toContain('data-tone="warn"');
    expect(tone(view({ marginFloor: null, margin: marginView(30000, { total: 29000, allocatedCount: 1 }, null) }))).not.toContain('data-tone="warn"'); // 3%, no floor set
    const over = tone(view({ margin: marginView(10000, totals, null), project: { ...view().project, contract_value: 10000 } }));
    expect(over).toContain("-128%");
    expect(over).toContain('data-tone="bad"');
    const none = tone(view({ margin: marginView(0, totals, null), project: { ...view().project, contract_value: 0 } }));
    expect(none).toContain("Needs a contract value");
    expect(none).not.toContain('data-tone="good"');
  });

  it("is drawn by the page header, with the project path above it, not by the Overview tab", () => {
    const page = readFileSync(path.join(ROOT, "src/app/(app)/contract-projects/[id]/page.tsx"), "utf8");
    expect(page).toContain("<ProjectKpiStrip");
    expect(page).toContain("<ProjectPathBar");
    expect(page).not.toContain("facts={[");
  });
});

describe("Project path", () => {
  it("shows Draft, Baseline waiting, Active, Handed over and Closed with the current step marked", () => {
    const out = strip(renderToString(createElement(ProjectPathBar, { path: projectPath({ status: "active", handover_sent_at: null }, false) })));
    for (const label of ["Draft", "Baseline waiting", "Active", "Handed over", "Closed"]) expect(out).toContain(label);
    expect(out).toContain('data-step="active" data-state="current" aria-current="step"');
    expect(out).toContain('data-step="draft" data-state="done"');
    expect(out).toContain('data-step="closed" data-state="todo"');
    expect(out).toContain("About Project path");
    expect(out).toContain("overflow-x:auto"); // scrolls sideways on a phone
  });

  it("while lines still wait for a cost, the margin is the allocated lines' only and says so: never a bare percentage", () => {
    const some = [
      line({ id: "t1", line_key: "k1", amount: 9000, client_amount: 20000 }),
      line({ id: "t2", line_key: "k2", amount: 0, unit_cost: 0, allocated: false, client_amount: 5000 }),
      line({ id: "t3", line_key: "k3", amount: 0, unit_cost: 0, allocated: false, client_amount: 5000 }),
    ];
    const t = budgetTotals(some);
    const o = strip(renderToString(createElement(ProjectKpiStrip, { view: view({ lines: some, totals: t, margin: marginView(30000, t, null) }) })));
    expect(o).toContain("55%"); // (20,000 - 9,000) / 20,000 on the one allocated line
    expect(o).toContain("on 1 of 3 lines · not complete");
    expect(o).not.toContain("70%"); // (30,000 - 9,000) / 30,000 would read as the project's margin
    expect(o.match(/data-tone="good"/g)).toBeNull();
    // No client amount on the allocated lines: nothing to work a margin from, so it says Not complete.
    const hand = [line(), line({ id: "i2", line_key: "k2", amount: 0, unit_cost: 0, allocated: false })];
    const th = budgetTotals(hand);
    const oh = strip(renderToString(createElement(ProjectKpiStrip, { view: view({ lines: hand, totals: th, margin: marginView(30000, th, null) }) })));
    expect(oh).toContain("Not complete");
    expect(oh).toContain("1 of 2 lines allocated");
  });

  it("on a project with Buy-out the Budget tile says what has been ordered, and by how much it is over", () => {
    const tiles = { budget: 20000, committed: 30000, best_vs_budget: 0, needs_decision: 0, packages: 1 };
    const buyout = { group: null, tiles, packages: [], unassigned_lines: [] } as BuyoutData;
    const o = strip(renderToString(createElement(ProjectKpiStrip, { view: view(), buyoutOn: true, initialBuyout: buyout })));
    expect(o).toContain('data-guide="cp.kpis.ordered"');
    expect(o).toContain("Ordered SAR 30,000 · over by SAR 7,200"); // against the budget of SAR 22,800 in the same tile
    expect(o.match(/data-tone=/g)).toHaveLength(3); // still three tiles
    const under = strip(renderToString(createElement(BudgetOrdered, { projectId: "p1", budget: 22800, currency: "SAR", initial: { ...buyout, tiles: { ...tiles, committed: 12000 } } })));
    expect(under).toContain("Ordered SAR 12,000");
    expect(under).not.toContain("over by");
    // Nothing ordered, or no Buy-out: the line is left out.
    expect(renderToString(createElement(BudgetOrdered, { projectId: "p1", budget: 22800, currency: "SAR", initial: { ...buyout, tiles: { ...tiles, committed: 0 } } }))).toBe("");
    expect(strip(renderToString(createElement(ProjectKpiStrip, { view: view() })))).not.toContain("cp.kpis.ordered");
    // It reads the Buy-out summary's own total: nothing is summed again.
    const src = readFileSync(path.join(ROOT, "src/components/contractProjects/BudgetOrdered.tsx"), "utf8");
    expect(src).toContain("useBuyoutSummary(projectId, true, initial)");
    expect(src).toContain("data?.tiles.committed");
    expect(src).not.toMatch(/reduce\(/);
  });

  it("scrolls inside its own row: a positioned, shrinkable list, so the page never scrolls sideways (phone fix)", () => {
    const out = strip(renderToString(createElement(ProjectPathBar, { path: projectPath({ status: "active", handover_sent_at: null }, false) })));
    const list = out.match(/<ol[^>]*>/)?.[0] ?? "";
    expect(list).toContain("position:relative"); // contains the absolutely placed screen-reader spans inside each step
    expect(list).toContain("overflow-x:auto");
    expect(list).toContain("min-width:0");
    expect(out.match(/<div data-guide="cp\.path"[^>]*>/)?.[0]).toContain("min-width:0");
  });
});

describe("Settings > Contract projects on a phone", () => {
  const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

  it("keeps every settings sub-page at the phone width: the column stretches and the rows wrap instead of scrolling the page", () => {
    const css = read("src/app/globals.css");
    expect(css).toMatch(/\.bpm-settings \{ display: flex; flex-direction: column; align-items: stretch;/);
    const client = read("src/app/(app)/settings/contract-projects/ContractProjectsSettingsClient.tsx");
    const terms = read("src/app/(app)/settings/contract-projects/PaymentTermsSection.tsx");
    for (const src of [client, terms]) {
      expect(src).not.toContain("<table");
      expect(src).toContain('flexWrap: "wrap"');
      expect(src).toContain("minHeight: 44");
    }
    expect(client).toMatch(/maxWidth: 860, minWidth: 0/);
  });

  it("lays a milestone out as two lines (Due when beside Remove, on one baseline) and stacks it in one column under 780 px", () => {
    const terms = read("src/app/(app)/settings/contract-projects/PaymentTermsSection.tsx");
    expect(terms).toContain("className={s.row}");
    expect(terms).toContain("className={s.due}");
    expect(terms).toContain("className={s.remove}");
    const css = read("src/app/(app)/settings/contract-projects/PaymentTermsSection.module.css");
    expect(css).toMatch(/\.row \{[^}]*align-items: end/);
    expect(css).toMatch(/\.due \{ grid-column: 1 \/ span 2/);
    expect(css).toMatch(/\.remove \{[^}]*grid-column: 3;[^}]*min-height: 44px/);
    expect(css).toMatch(/@media \(max-width: 780px\) \{[^@]*grid-template-columns: minmax\(0, 1fr\)/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}/); // theme variables only
  });
});

describe("Approval controls", () => {
  const r = (props: Partial<Parameters<typeof ApprovalControls>[0]>) => strip(renderToString(createElement(ApprovalControls, { projectId: "p1", revisionId: "r0", revisionStatus: "draft", canEdit: true, approval: view().approval, closed: false, ...props })));
  const pending = { id: "ar1", revision_id: "r0", rev_no: 0, status: "pending" as const, reason: "Baseline budget, SAR 22,800", requested_by_name: "Sara", requested_at: "2026-10-26T00:00:00Z", decided_by_name: null, decided_at: null, comment: null, mine: false };

  it("offers Ask for approval to someone who can edit a draft, and says why not when it is blocked (printed, not hidden)", () => {
    expect(r({})).toContain("Ask for approval");
    const blocked = r({ approval: { pending: null, canDecide: false, askBlocked: "Add at least one budget line first", history: [] } });
    expect(blocked).toContain("Add at least one budget line first");
    expect(blocked).not.toContain("cp.approval.ask");
    expect(r({ canEdit: false })).not.toContain("Ask for approval");
  });

  it("shows Approve and Reject to an approver, Withdraw to the asker, and neither to anyone else", () => {
    const approver = r({ revisionStatus: "pending", approval: { pending, canDecide: true, askBlocked: null, history: [] } });
    expect(approver).toContain("Approve");
    expect(approver).toContain("cp.approval.reject");
    expect(approver).not.toContain("Withdraw the request");
    const asker = r({ revisionStatus: "pending", approval: { pending: { ...pending, mine: true }, canDecide: false, askBlocked: null, history: [] } });
    expect(asker).toContain("Withdraw the request");
    expect(asker).not.toContain("cp.approval.approve");
    const other = r({ revisionStatus: "pending", approval: { pending, canDecide: false, askBlocked: null, history: [] } });
    expect(other).toContain("An approver will decide it");
  });

  it("mode ask is only the button (or why not): the Budget tab and the draft's row on the Revisions tab use it", () => {
    const ask = r({ mode: "ask" });
    expect(ask).toContain('data-guide="cp.approval.ask"');
    expect(ask).not.toContain("Nothing is waiting");
    expect(r({ mode: "ask", blockedReason: "Save the allocation, then ask for approval" })).toContain("Save the allocation, then ask for approval");
    expect(r({ mode: "ask", blockedReason: "Save the allocation, then ask for approval" })).not.toContain("cp.approval.ask");
    expect(r({ mode: "ask", approval: { pending: null, canDecide: false, askBlocked: "The budget is 0. Allocate a cost to the lines on the Budget tab first", history: [] } })).toContain("The budget is 0");
    // Nothing at all when there is nothing to ask: a waiting revision, a viewer, a closed project, a pending migration.
    expect(r({ mode: "ask", revisionStatus: "pending", approval: { pending, canDecide: true, askBlocked: null, history: [] } })).toBe("");
    expect(r({ mode: "ask", canEdit: false })).toBe("");
    expect(r({ mode: "ask", closed: true })).toBe("");
    expect(r({ mode: "ask", approval: null })).toBe("");
  });

  it("an approved budget says it is locked; a pending 0221 migration is stated", () => {
    expect(r({ revisionStatus: "approved" })).toContain("approved and locked");
    expect(r({ approval: null })).toContain("migration 0221");
  });
});

describe("Budget (the allocation screen)", () => {
  // A project made from a won tender: the contract lines with the client's amounts, nothing allocated.
  const tenderLines = [
    line({ id: "t1", line_key: "k1", line_no: 1, wbs: "1.1", description: "Excavation in trench", qty: 100, unit_cost: 0, amount: 0, allocated: false, client_rate: 200, client_amount: 20000, source_line_id: "d1" }),
    line({ id: "t2", line_key: "k2", line_no: 2, wbs: "2.1", description: "Precast pipe 600 mm", qty: 50, unit_cost: 0, amount: 0, allocated: false, client_rate: 100, client_amount: 5000, source_line_id: "d2" }),
    line({ id: "t3", line_key: "k3", line_no: 3, wbs: "5.1", description: "Backfill", qty: 10, unit_cost: 0, amount: 0, allocated: false, client_rate: 500, client_amount: 5000, source_line_id: "d3" }),
  ];
  const base = { projectId: "p1", revision: { id: "r0", rev_no: 0, status: "draft" as const }, revisions: [{ id: "r0", rev_no: 0, status: "draft" as const }], resources: view().resources, canEdit: true, projectClosed: false, currency: "SAR", contractValue: 30000 };
  const props = (over: Record<string, unknown> = {}) => {
    const ls = (over.lines as BudgetLine[] | undefined) ?? tenderLines;
    const packages = (over.packages as import("@/lib/contractProjects/types").WorkPackageRow[] | undefined) ?? [];
    const basis = (over.basis as "line" | "package" | undefined) ?? "line";
    return { ...base, lines: ls, basis, packages, allocation: allocationView({ allocation_basis: basis, contract_value: 30000 }, ls, packages, (over.marginFloor as number | null | undefined) ?? null), ...over };
  };
  const draw = (over: Record<string, unknown> = {}) => strip(renderToString(createElement(BudgetGrid, props(over) as never)));
  const out = draw();

  it("opens with a one-line Budget header and its i", () => {
    expect(out).toContain('<h2 class="bpm-t-section">Budget</h2>');
    expect(out).toContain("About Budget");
  });

  it("starts with Allocate by, a two-option switch (BOQ line or WBS), and no cost guessed", () => {
    expect(out).toContain('data-guide="cp.alloc.toolbar"');
    expect(out).toContain("Allocate by");
    expect(out).toContain("About Allocate by");
    expect(out).toContain('role="radiogroup"');
    expect(out).toMatch(/role="radio" aria-checked="true"[^>]*>BOQ line</);
    expect(out).toMatch(/role="radio" aria-checked="false"[^>]*>WBS</);
    expect(out).not.toContain("estimated");
    for (const tip of [PROJECT_TIPS.allocateBy, PROJECT_TIPS.allocated, PROJECT_TIPS.left, PROJECT_TIPS.fill]) expect(out).not.toContain(tip);
  });

  it("three tiles: the contract value, what is allocated, and the margin so far, which says 'Not allocated yet' until a cost is typed", () => {
    expect(out).toContain('data-guide="cp.alloc.tiles"');
    for (const w of ["Contract value", "SAR 30,000", "Allocated", "0 of 3 lines", "Margin so far", "Not allocated yet", "type a cost"]) expect(out, w).toContain(w);
    expect(out).not.toMatch(/>100(\.0)?%</);
    expect(out.match(/data-tone=/g)).toHaveLength(3);
  });

  it("a table of five columns: item, description, the client's amount, the allocated cost as an input, and what is left", () => {
    for (const w of ["Item", "Description", "Client amount", "Allocated cost", "Left", "1.1", "Excavation in trench", "SAR 20,000.00"]) expect(out, w).toContain(w);
    expect(out).toContain('data-guide="cp.alloc.table"');
    expect(out).not.toContain("Cost code</span>"); // the detail of a line is in its side panel, not in the table
    expect(out).not.toContain("Reserve");
    const inputs = out.match(/<input[^>]*data-guide="cp.alloc.input"[^>]*>/g) ?? [];
    expect(inputs.length).toBe(6); // the table and the cards of 375 px
    for (const i of inputs) { expect(i).toMatch(/min-height:44px/); expect(i).toMatch(/type="text" inputMode="decimal"/i); }
    expect(out).toContain('data-guide="cp.alloc.open_line"');
  });

  it("a cost reads as money while it is not being edited (1,234.50), and is the plain number on focus", () => {
    const o = draw({ lines: [{ ...tenderLines[0], allocated: true, amount: 90650 }, { ...tenderLines[1], allocated: true, amount: 594287.2 }, tenderLines[2]] });
    expect(o).toContain('value="90,650.00"');
    expect(o).toContain('value="594,287.20"');
    expect(o).not.toContain('value="90650"');
    expect(costText("90650")).toBe("90,650.00");
    expect(costText("594287.2")).toBe("594,287.20");
    expect(costText("")).toBe("");
    expect(costText("0")).toBe("0.00");
    // What is typed stays a plain number: separators are dropped, anything else is refused.
    expect(costTyped("1,234.5")).toBe("1234.5");
    expect(costTyped("12.")).toBe("12.");
    expect(costTyped("")).toBe("");
    for (const bad of ["-5", "1e3", "1.2.3", "abc"]) expect(costTyped(bad), bad).toBeNull();
    const src = readFileSync(path.join(ROOT, "src/components/contractProjects/AllocationTable.tsx"), "utf8");
    expect(src).toContain("value={editing ? value : costText(value)}");
    expect(src).toContain("onFocus={() => setEditing(true)} onBlur={() => setEditing(false)}");
  });

  it("Ask for approval sits beside the revision selector, with the banner's blockers", () => {
    const filled = tenderLines.map((l) => ({ ...l, allocated: true, amount: 1000 }));
    const o = draw({ lines: filled, approval: { pending: null, canDecide: false, askBlocked: null, history: [] } });
    expect(o).toContain('data-guide="cp.approval.ask"');
    expect(o.indexOf('data-guide="cp.budget.revision"')).toBeLessThan(o.indexOf('data-guide="cp.approval.ask"'));
    expect(o.indexOf('data-guide="cp.approval.ask"')).toBeLessThan(o.indexOf('data-guide="cp.alloc.tiles"'));
    const blocked = draw({ approval: { pending: null, canDecide: false, askBlocked: "The budget is 0. Allocate a cost to the lines on the Budget tab first", history: [] } });
    expect(blocked).toContain("The budget is 0. Allocate a cost");
    expect(blocked).not.toContain("cp.approval.ask");
    expect(out).not.toContain("cp.approval.ask"); // not passed: not offered
    expect(draw({ lines: filled, canEdit: false, approval: { pending: null, canDecide: false, askBlocked: null, history: [] } })).not.toContain("cp.approval.ask");
    const src = readFileSync(path.join(ROOT, "src/components/contractProjects/BudgetGrid.tsx"), "utf8");
    expect(src).toContain('blockedReason={dirty ? "Save the allocation, then ask for approval" : null}');
  });

  it("under 780 px the lines are cards (the table is hidden by CSS), with the same facts", () => {
    expect(out).toContain('class="bpm-rows-table"');
    expect(out).toContain('class="bpm-rows-cards"');
    expect(out.match(/data-guide="cp\.alloc\.card"/g)).toHaveLength(3);
    const cards = out.slice(out.indexOf('data-guide="cp.alloc.cards"'));
    for (const w of ["Excavation in trench", "Client amount", "Allocated cost", "Left", "SAR 5,000.00"]) expect(cards, w).toContain(w);
    expect(cards).not.toMatch(/min-width:\s*\d{3}/);
  });

  it("what is allocated shows in the tiles, the row and the bar", () => {
    const some = [{ ...tenderLines[0], allocated: true, amount: 15000, unit_cost: 150 }, tenderLines[1], tenderLines[2]];
    const o = draw({ lines: some });
    expect(o).toContain('value="15,000.00"');
    expect(o).toContain("1 of 3 lines");
    // Two lines still wait for a cost: the margin is the allocated line's only, and says so.
    expect(o).toContain("25%"); // (20,000 - 15,000) / 20,000
    expect(o).toContain("on 1 of 3 lines · not complete");
    expect(o).not.toContain("SAR 15,000 left of SAR 30,000"); // that reads as the project's margin
    expect(o).not.toContain('data-tone="good"');
    expect(o).toContain("SAR 5,000.00"); // left on that row: 20,000 - 15,000
    expect(o).toContain("width:50%");
  });

  it("once every line has a cost the margin is the project's: contract value less the budget", () => {
    const all = [{ ...tenderLines[0], allocated: true, amount: 15000, unit_cost: 150 }, { ...tenderLines[1], allocated: true, amount: 0 }, { ...tenderLines[2], allocated: true, amount: 0 }];
    const o = draw({ lines: all });
    expect(o).toContain("3 of 3 lines");
    expect(o).toContain("50%"); // (30000 - 15000) / 30000
    expect(o).toContain("SAR 15,000 left of SAR 30,000");
    expect(o).toContain('data-tone="good"');
    expect(o).not.toContain("not complete");
  });

  it("the margin goes amber under the workspace floor, red when over-allocated", () => {
    const zero = (l: BudgetLine) => ({ ...l, allocated: true, amount: 0 });
    const heavy = [{ ...tenderLines[0], allocated: true, amount: 28000 }, zero(tenderLines[1]), zero(tenderLines[2])];
    expect(draw({ lines: heavy, marginFloor: 10 })).toContain('data-tone="warn"'); // 6.7% under a 10% floor
    expect(draw({ lines: heavy, marginFloor: null })).not.toContain('data-tone="warn"');
    const over = draw({ lines: [{ ...tenderLines[0], allocated: true, amount: 31000 }, zero(tenderLines[1]), zero(tenderLines[2])] });
    expect(over).toContain('data-tone="bad"');
    expect(over).toContain("-3.3%");
  });

  it("Fill from tender costs is offered to an editor of a project with a tender, with its i, and hidden otherwise", () => {
    const withFill = draw({ fillAvailable: true });
    expect(withFill).toContain('data-guide="cp.alloc.fill"');
    expect(withFill).toContain("Fill from tender costs");
    expect(withFill).toContain("About Fill from tender costs");
    expect(draw({ fillAvailable: false })).not.toContain("cp.alloc.fill");
    expect(draw({ fillAvailable: true, canEdit: false })).not.toContain("cp.alloc.fill");
  });

  it("the WBS has its own tab: the Budget tab no longer carries the work breakdown section", () => {
    expect(out).not.toContain("Work breakdown (WBS)");
    expect(out).not.toContain("New work package");
    expect(out).not.toContain("cp.wbs.add");
  });

  it("by WBS: a tree with an input on each bottom-level item and roll-ups on its parents", () => {
    const wp = [
      { id: "p1", code: "WP-1", name: "Earthworks", owner_employee_id: "e1", owner_name: "Sara Khan", allocated_cost: 12000, sort_order: 10, note: null, line_keys: ["k1", "k3"], parent_id: null },
      { id: "p2", code: "WP-2", name: "Pipework", owner_employee_id: null, owner_name: null, allocated_cost: null, sort_order: 20, note: null, line_keys: [], parent_id: null },
    ];
    const o = draw({ basis: "package", packages: wp, lines: [{ ...tenderLines[0], allocated: true, amount: 8000 }, tenderLines[1], { ...tenderLines[2], allocated: true, amount: 4000 }] });
    for (const w of ["WBS", "Name", "WP-1", "Earthworks", "SAR 25,000.00", "Pipework", "WBS items"]) expect(o, w).toContain(w);
    expect(o).toMatch(/role="radio" aria-checked="true"[^>]*>WBS</);
    expect(o).toContain("1 of 2 WBS items");
    expect(o.match(/<input[^>]*data-guide="cp.alloc.input"/g)).toHaveLength(4);
    expect(o).toContain('value="12,000.00"');
    expect(o).toContain("on 1 of 2 WBS items · not complete");
    expect(o).toContain("1 line is not in a WBS item");
    for (const w of ["New work package", "Work package", "work package"]) expect(o, w).not.toContain(w);
  });

  it("a line still lacking a resource type or a cost code says so under its description, in plain sight", () => {
    const o = draw({ lines: [{ ...tenderLines[0], resource_code: null, cost_code: null }, { ...tenderLines[1], cost_code: null }, tenderLines[2]] });
    expect(o).toContain("No resource type or cost code");
    expect(o).toContain("No cost code");
    expect(o.match(/data-guide="cp\.alloc\.missing"/g)).toHaveLength(4); // two lines, in the table and in the cards
  });

  it("by work package the lines stay reachable in a folded section (their details still need a person), with nothing to type", () => {
    const o = draw({ basis: "package" });
    expect(o).toContain("3 lines · costs follow the WBS");
    expect(o).toContain("Lines</span>");
  });

  it("by work package with no package yet says what to do next", () => {
    expect(draw({ basis: "package" })).toContain("No WBS yet. Add the first item on the WBS tab");
  });

  it("a baseline waiting or approved locks the basis, the inputs, Add and Save, and says why", () => {
    for (const status of ["pending", "approved", "superseded"] as const) {
      const locked = draw({ revision: { id: "r0", rev_no: 0, status }, revisions: [{ id: "r0", rev_no: 0, status }] });
      expect(locked, status).not.toContain("cp.budget.add");
      expect(locked, status).not.toContain("cp.alloc.save");
      expect(locked, status).not.toContain("cp.alloc.fill");
      expect(locked, status).toContain("cp.budget.locked");
      expect(locked.match(/<input[^>]*data-guide="cp.alloc.input"[^>]*>/g)!.every((i) => /disabled/.test(i)), status).toBe(true);
      expect(locked, status).toMatch(/role="radio" aria-checked="true" disabled/);
    }
    expect(draw({ canEdit: false })).not.toContain("cp.alloc.save");
    expect(draw({ projectClosed: true })).toContain("This project is closed");
  });

  it("an editor sees Add line and Save allocation in their places", () => {
    expect(out).toContain('data-guide="cp.budget.add"');
    // Save allocation is the page header's one Save (portalled on the client), so it is read from the source here.
    expect(readFileSync(path.join(__dirname, "BudgetGrid.tsx"), "utf8")).toContain('<HeaderSave dirty={dirty} saving={pending} saved={notice === "Allocation saved"} onSave={save} label="Save allocation" />');
    expect(draw({ basis: "package" })).not.toContain("cp.budget.add");
  });

  it("while migration 0240 is pending the switch is hidden and the WBS says so", () => {
    const o = draw({ packagesPending: true });
    expect(o).toContain("The WBS needs a database update (migration 0240)");
    expect(o).not.toContain('data-guide="cp.alloc.basis"');
  });

  it("a project saved before the allocation existed shows its costs as allocated, with no client amount and nothing to fill", () => {
    const old = [line(), line({ id: "i2", line_key: "k2", line_no: 2, description: "Labour", unit_cost: 250, qty: 40, amount: 10000 })];
    const o = draw({ lines: old, fillAvailable: false });
    expect(o).toContain("2 of 2 lines");
    expect(o).toContain('value="12,000.00"');
    expect(o).toContain("—"); // no client amount, no left
    expect(o).not.toContain("cp.alloc.fill");
  });

  it("Ordered and Spent appear, read-only, only once buy-out or the ERP has filled them", () => {
    expect(out).not.toContain("Ordered");
    expect(out).not.toContain("Spent");
    const withErp = draw({ lines: [{ ...tenderLines[0], committed: 5000, actual: 1200 }] });
    expect(withErp).toContain("Ordered");
    expect(withErp).toContain("Spent");
    expect(withErp).not.toContain("Committed");
    expect(withErp).toContain("5,000.00");
  });

  it("an empty budget says what to do next, and every control is a 44 px target", () => {
    expect(draw({ lines: [] })).toContain("No lines yet. Add the first one.");
    for (const f of ["BudgetGrid.tsx", "AllocationTable.tsx", "WbsTab.tsx", "WbsItemPanel.tsx", "LineDetailsPanel.tsx"]) {
      const s = readFileSync(path.join(ROOT, "src/components/contractProjects", f), "utf8");
      expect(s.match(/minHeight: 44/g)!.length, f).toBeGreaterThanOrEqual(3);
      expect(s, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
});

describe("Revisions", () => {
  const approved = rev({ id: "r0", status: "approved", approved_at: "2026-10-27T00:00:00Z", approved_by_name: "A. Nasser", locked_at: "2026-10-27T00:00:00Z" });
  const draft1 = rev({ id: "r1", rev_no: 1, status: "draft", justification_code: "scope_change", justification_text: "More fence", total: 23300 });
  const base = view({ revisions: [approved, draft1] as ProjectView["revisions"], revision: draft1 as ProjectView["revision"] });

  it("the draft being looked at has Ask for approval on its own row; an approved row, and a viewer, do not", () => {
    const out = strip(renderToString(createElement(RevisionsPanel, { view: base })));
    expect(out.match(/data-guide="cp\.revisions\.ask"/g)).toHaveLength(1);
    expect(out).toContain('data-guide="cp.approval.ask"');
    const blocked = strip(renderToString(createElement(RevisionsPanel, { view: { ...base, approval: { pending: null, canDecide: false, askBlocked: "Choose why this revision is being made", history: [] } } })));
    expect(blocked).toContain("Choose why this revision is being made");
    expect(blocked).not.toContain("cp.approval.ask");
    expect(strip(renderToString(createElement(RevisionsPanel, { view: { ...base, canEdit: false } })))).not.toContain("cp.approval.ask");
    const lookingAtApproved = view({ revisions: [approved, draft1] as ProjectView["revisions"], revision: approved as ProjectView["revision"] });
    expect(strip(renderToString(createElement(RevisionsPanel, { view: lookingAtApproved })))).not.toContain("cp.revisions.ask");
  });

  it("lists every revision newest first with its status, reason, total and who approved it", () => {
    const out = strip(renderToString(createElement(RevisionsPanel, { view: base })));
    expect(out.indexOf("Revision 1")).toBeLessThan(out.indexOf("Baseline"));
    expect(out).toContain("Scope change: More fence");
    expect(out).toContain("A. Nasser");
    expect(out).toContain("Waiting for approval".slice(0, 0) + "Approved");
    expect(out).toContain("/contract-projects/p1?tab=budget&amp;revision=r1");
  });

  it("shows what the revision changed against the one before it", () => {
    const changed = lines.map((l) => (l.line_key === "k1" ? { ...l, unit_cost: 130, amount: 13000 } : l)).concat(line({ id: "i9", line_key: "k9", line_no: 4, description: "Extra bay", amount: 500 }));
    const diff = diffRevisions(lines, changed);
    const out = strip(renderToString(createElement(RevisionsPanel, { view: { ...base, compare: { against: { id: "r0", rev_no: 0, status: "approved" }, diff } } })));
    expect(out).toContain('data-guide="cp.revisions.diff"');
    expect(out).toContain("Revision 1 against the baseline");
    expect(out).toContain("1 added · 0 removed · 1 changed");
    expect(out).toContain("+ Extra bay");
    expect(out).toContain("unit cost 120 → 130");
  });

  it("offers a new revision (with its reason) only after a baseline is approved and while none is open", () => {
    const only = view({ revisions: [approved] as ProjectView["revisions"], revision: approved as ProjectView["revision"] });
    const out = strip(renderToString(createElement(RevisionsPanel, { view: only })));
    expect(out).toContain('data-guide="cp.revisions.start"');
    expect(out).toContain("Scope change");
    expect(strip(renderToString(createElement(RevisionsPanel, { view: base })))).not.toContain('data-guide="cp.revisions.start"');
    const draftOnly = view();
    expect(strip(renderToString(createElement(RevisionsPanel, { view: draftOnly })))).not.toContain('data-guide="cp.revisions.start"');
    expect(strip(renderToString(createElement(RevisionsPanel, { view: { ...only, canEdit: false } })))).not.toContain('data-guide="cp.revisions.start"');
  });
});

describe("Handover", () => {
  it("offers the Excel download and a disabled Send to ePROMIS that says why in plain sight", () => {
    const out = strip(renderToString(createElement(HandoverPanel, { projectId: "p1", revisionId: "r0", revLabel: "Baseline", hasBudget: true })));
    expect(out).toContain(">Budget</h2>");
    expect(out).toContain("/api/contract-projects/p1/handover?revision=r0");
    expect(out).toContain("Download Excel");
    expect(out).toMatch(/<button[^>]*disabled[^>]*data-guide="cp.handover.send"|<button[^>]*data-guide="cp.handover.send"[^>]*disabled/);
    expect(out).toContain('data-guide="cp.handover.send_why"');
    expect(out).toContain("Sending from here is not available yet. Download the Excel file for now.");
    expect(out).toMatch(/aria-describedby="cp-handover-send-why"/);
    expect(out).not.toContain("About Send to ePROMIS");
    expect(out).not.toContain(PROJECT_TIPS.handover);
  });

  it("with no budget the download is off", () => {
    const out = strip(renderToString(createElement(HandoverPanel, { projectId: "p1", revisionId: null, revLabel: null, hasBudget: false })));
    expect(out).not.toContain("/api/contract-projects/");
    expect(out).toContain("There is no budget to hand over yet");
  });
});

describe("the strip on an awarded tender", () => {
  it("offers Create contract project, or a link once the project exists, or nothing", () => {
    const create = strip(renderToString(createElement(ContractProjectBanner, { info: { existing: null, canCreate: true }, busy: false, onCreate: () => {} })));
    expect(create).toContain("Create contract project");
    const open = strip(renderToString(createElement(ContractProjectBanner, { info: { existing: { id: "p9", ref: "CPR-0009" }, canCreate: true }, busy: false, onCreate: () => {} })));
    expect(open).toContain("/contract-projects/p9");
    expect(open).toContain("CPR-0009");
    expect(open).not.toContain("Create contract project");
    expect(strip(renderToString(createElement(ContractProjectBanner, { info: { existing: null, canCreate: false }, busy: false, onCreate: () => {} })))).toBe("");
  });
});

describe("the record page", () => {
  const page = readFileSync(path.join(ROOT, "src/app/(app)/contract-projects/[id]/page.tsx"), "utf8");
  it("has the five tabs the design names, Activity carrying the Nova timeline", () => {
    for (const id of ['id: "overview"', 'id: "budget"', 'id: "revisions"', 'id: "handover"', 'id: "activity"']) expect(page).toContain(id);
    // The ids stay (links keep working); only the words changed.
    expect(page).toContain('id: "variations", label: "Client changes"');
    expect(page).toContain('id: "invoicing", label: "Client billing"');
    expect(page).toContain('<RecordActivity objectType="contract_projects"');
  });
});

describe("a project made from a quote", () => {
  const quoteProject = (): ProjectView["project"] => ({ ...view().project, source_type: "standard_quote", source_id: "q1" });
  const quoteOrigin = { type: "standard_quote" as const, id: "q1", ref: "SQ-0041", total: 1205, estimate: { id: "e1", ref: "EST-1", name: "Beams" }, deal: { id: "o1", ref: "OPP-1", title: "Acme walls" } };
  const quoteLines = lines.map((l, i) => ({ ...l, source_line_id: `s${i}`, allocated: false, amount: 0, unit_cost: 0 }));
  const zero = budgetTotals(quoteLines);
  const v = () => view({ project: quoteProject(), quoteOrigin, lines: quoteLines, totals: zero, margin: marginView(30000, zero, null), source: { id: "o1", ref: "OPP-1", title: "Acme walls" } });

  it("says where the contract value came from, in the key figures", () => {
    const out = strip(renderToString(createElement(ProjectKpiStrip, { view: v() })));
    expect(out).toContain("from standard quote SQ-0041");
    expect(out).not.toContain("from the awarded tender");
  });

  it("the Overview has a Made from card with the quote, the estimate and the deal as links when the caller may open them", () => {
    const out = strip(renderToString(createElement(ProjectOverview, { view: v(), originLinks: { quote: true, estimate: true, deal: true } })));
    expect(out).toContain("Made from");
    expect(out).toContain('href="/standard-quotes/q1"');
    expect(out).toContain('href="/estimates/e1"');
    expect(out).toContain('href="/pipeline/o1"');
    expect(out).toContain("EST-1");
  });

  it("without the right to open them the references are plain text, not links", () => {
    const out = strip(renderToString(createElement(ProjectOverview, { view: v(), originLinks: { quote: false, estimate: false, deal: false } })));
    expect(out).toContain("SQ-0041");
    expect(out).not.toContain('href="/standard-quotes/q1"');
    expect(out).not.toContain('href="/pipeline/o1"');
  });

  it("a budget of 0 does not offer Fill from tender costs: the project has no tender", () => {
    const out = strip(renderToString(createElement(ProjectOverview, { view: v() })));
    expect(out).not.toContain("Fill from tender costs");
    expect(out).toContain("not allocated");
  });

  it("the page carries the quote's back link and no tender-only gate", () => {
    const page = readFileSync(path.join(ROOT, "src/app/(app)/contract-projects/[id]/page.tsx"), "utf8");
    expect(page).not.toContain("gcc_tender");
    expect(page).toContain("ROUTES.standardQuote(qo.id)");
    expect(page).toContain("fromTender={isTenderProject(p)}");
    expect(page).toContain("valueNote={projectSourceNote(sourceType, qo?.ref)}");
  });
});
