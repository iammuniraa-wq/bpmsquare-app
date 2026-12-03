import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Opportunity, OpportunityLine } from "@/lib/types";
import { tenderStages } from "@/lib/tender/rules";
import { submissionCheck, suggestKind } from "@/lib/tender/technical/rules";
import type { BidAction, BidFile, BidPerson, BidSetup, RegisterEntry, Requirement, ScheduleActivity, TechnicalWorkspace } from "@/lib/tender/technical/types";
import { BID_PENDING_LINE, BID_TIPS } from "@/lib/tender/technical/tips";
import type { TenderView } from "@/lib/tender/views";

// The screens of a technical bid, rendered on the server with the real components: not chosen, empty, filled, pending and read-only, and
// the tender page with the module off and on.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/pipeline/x",
}));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown; className?: string }) => createElement("a", { href: p.href, className: p.className }, p.children as never) }));

import OpportunityDetailClient from "@/app/(app)/pipeline/[id]/OpportunityDetailClient";
import BidOverview from "./BidOverview";
import BreakdownTab from "./BreakdownTab";
import TechnicalBidTab from "./TechnicalBidTab";
import SubmissionPanel, { type CommercialFacts } from "./SubmissionPanel";
import SuggestionsSection, { assignPlan } from "./SuggestionsSection";
import RequirementsView from "./RequirementsView";
import { changedFields } from "./RequirementPanel";
import { runPool, uploadProblem } from "./uploads";
import { filterRequirements, previewStages, previewTabs } from "./view";
import type { BidStore } from "./useBidWorkspace";
import type { ReadyWorkspace } from "./Gate";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const clean = (h: string) => h.replace(/<!-- -->/g, "");
const OPP = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const TODAY = "2026-10-26";

const setup = (over: Partial<BidSetup> = {}): BidSetup => ({
  opportunity_id: OPP, ask: "both", size: "complex", pass_mark: 60, supervision_people: 3, ai_reading: false, ai_allowed_by: null, ai_allowed_at: null,
  files_checked_by: null, files_checked_at: null, override_reason: null, override_by: null, override_at: null, technical_result: "pending", technical_result_at: null, ...over,
});
const requirement = (id: string, over: Partial<Requirement> = {}): Requirement => ({
  id, opportunity_id: OPP, title: `Method statement ${id}`, points: 20, mandatory: false, department: "Engineering", owner_user_id: "u2", due_date: "2026-11-05", status: "todo",
  answer_note: null, source_file_id: null, source_ref: null, source_page: null, sort_order: 0, created_at: "2026-10-02T00:00:00Z", updated_at: "2026-10-02T00:00:00Z", ...over,
});
const file = (id: string, over: Partial<BidFile> = {}): BidFile => ({
  id, opportunity_id: OPP, kind: "client", requirement_id: null, name: `${id}.pdf`, doc_type: null, addendum_no: null, mime: "application/pdf", size_bytes: 2_097_152, pages: 12,
  state: "not_read", state_note: null, summary: null, ask_hint: null, created_at: "2026-10-02T00:00:00Z", ...over,
});
const action = (id: string, over: Partial<BidAction> = {}): BidAction => ({
  id, opportunity_id: OPP, kind: "task", title: `Task ${id}`, detail: null, status: "suggested", owner_user_id: null, department: "Engineering", due_date: null, points: null,
  mandatory: false, source_file_id: "spec", source_page: 4, source_quote: "The bidder shall submit a plan", source_checked: true, requirement_id: null, created_via: "ai",
  created_at: "2026-10-03T00:00:00Z", ...over,
});
const people: BidPerson[] = [
  { user_id: "u1", name: "Sara Khan", department: "Sales", on_team: true },
  { user_id: "u2", name: "Omar Ali", department: "Engineering", on_team: true },
];
const activity: ScheduleActivity = { id: "s1", opportunity_id: OPP, name: "Mobilisation", start_week: 1, weeks: 4, people: 12, man_hours: 1920, equipment: "Crane", source: "planner", sort_order: 0 };
const risk: RegisterEntry = { id: "r1", opportunity_id: OPP, kind: "risk", title: "Long lead valves", department: "Procurement", status: "todo", cover: "Early order", likelihood: "high", impact: "medium", amount: 25000, owner_user_id: "u2", sort_order: 0 };

const workspace = (over: Partial<TechnicalWorkspace> = {}): TechnicalWorkspace => ({
  pending: false, setup: setup(), can_edit: true, ai_available: true, currency: "SAR", requirements: [], actions: [], files: [], activities: [], register: [], people, departments: ["Engineering", "Sales"], ...over,
});
const filled = (over: Partial<TechnicalWorkspace> = {}) => workspace({
  requirements: [requirement("a", { mandatory: true, due_date: "2026-10-20" }), requirement("b", { status: "ready", owner_user_id: "u1" })],
  actions: [action("t1"), action("t2", { source_checked: false }), action("f1", { kind: "fact", status: "open", title: "Clarifications close", due_date: "2026-11-02" })],
  files: [file("spec", { state: "read", summary: "Scope of the works" }), file("annex"), file("ans", { kind: "answer", requirement_id: "b", name: "plan.docx" })],
  activities: [activity], register: [risk], ...over,
});
const store = (data: TechnicalWorkspace | null): BidStore => ({ data, loadError: "", reload: async () => {}, apply: () => {} });

const html = (c: unknown, props: object) => clean(renderToString(createElement(c as never, props as never)));
const noop = () => {};
const TABS = ["overview", "breakdown", "boq", "costing", "technical", "bid", "interactions", "room", "competitors"];
const overview = (data: TechnicalWorkspace | null, props: Record<string, unknown> = {}) => html(BidOverview, { opportunityId: OPP, store: store(data), pending: false, availableTabs: TABS, today: TODAY, closingDay: "2026-11-15", onGo: noop, ...props });
const breakdown = (data: TechnicalWorkspace | null, section: string, props: Record<string, unknown> = {}) => html(BreakdownTab, { opportunityId: OPP, store: store(data), today: TODAY, mayAllowAi: true, onNotice: noop, layout: "table", focus: { tab: "breakdown", section, n: 1 }, ...props });
const technical = (data: TechnicalWorkspace | null, view = "requirements", props: Record<string, unknown> = {}) => html(TechnicalBidTab, { opportunityId: OPP, store: store(data), currentUserId: "u1", today: TODAY, layout: "table", focus: { tab: "technical", view, n: 1 }, ...props });
const facts: CommercialFacts = { hasBoq: true, lines: 4, unpriced: 2, approvedGo: true, guarantee: { recorded: true, submitted: false } };
const submission = (data: TechnicalWorkspace, props: Record<string, unknown> = {}) => html(SubmissionPanel, {
  opportunityId: OPP, store: store(data), mayOverride: true, today: TODAY, commercial: facts, onGo: noop,
  initialCheck: submissionCheck({ setup: data.setup, requirements: data.requirements, files: data.files, actions: data.actions }), ...props,
});
const guides = (h: string) => new Set([...h.matchAll(/data-guide="(tender\.bid\.[a-z_]+)"/g)].map((m) => m[1].slice("tender.bid.".length)));
const buttonFor = (h: string, guide: string) => h.match(new RegExp(`<button\\b[^>]*data-guide="tender\\.bid\\.${guide}"[^>]*>`))?.[0] ?? "";

describe("not chosen", () => {
  it("asks what kind of bid it is, with nothing preselected and nothing to save yet", () => {
    const out = overview(workspace({ setup: null }));
    for (const g of ["kind", "kind_technical", "kind_commercial", "kind_both", "size_simple", "size_complex", "kind_save"]) expect(guides(out), g).toContain(g);
    expect(out).toContain("What kind of bid is this?");
    expect(out).not.toContain('aria-pressed="true"');
    expect(buttonFor(out, "kind_save")).toContain("disabled");
    expect(guides(out)).not.toContain("kind_preview");
    expect(guides(out)).not.toContain("cockpit");
  });

  it("marks what the documents point to as Suggested and previews its tabs and stages", () => {
    const files = [file("itt", { ask_hint: "both" })];
    expect(suggestKind(files, [], []).ask).toBe("both");
    const out = overview(workspace({ setup: null, files }));
    expect(out).toContain("Suggested");
    expect(out).toContain("itt.pdf points to technical and commercial.");
    expect(guides(out)).toContain("kind_preview");
    expect(guides(out)).toContain("pass_mark");
    expect(out).toContain("Two envelopes at submission");
    expect(buttonFor(out, "kind_save")).not.toContain("disabled");
  });

  it("a preview follows the choice", () => {
    expect(previewTabs("technical", "simple", TABS)).toEqual(["Overview", "Technical bid", "Submission", "Interactions"]);
    expect(previewTabs("commercial", "simple", TABS)).toEqual(["Overview", "Bill of quantities", "Costing", "Bid", "Interactions"]);
    expect(previewTabs("both", "complex", TABS)).toEqual(["Overview", "Bid breakdown", "Bill of quantities", "Costing", "Technical bid", "Submission", "Interactions", "Room", "Competitors"]);
    expect(previewStages("technical", "simple")).toEqual(["Go decision", "Prepare bid", "Approval", "Submit", "Technical result"]);
    expect(previewStages("commercial", "complex")[0]).toBe("Breakdown");
  });

  it("a reader is told it is not chosen, and the tabs say where to choose it", () => {
    const out = overview(workspace({ setup: null, can_edit: false }));
    expect(out).toContain("The kind of bid has not been chosen.");
    expect(guides(out).size).toBe(0);
    expect(technical(workspace({ setup: null }))).toContain("Choose it on the Overview tab.");
  });
});

describe("pending", () => {
  it("every screen shows the pending line and no control", () => {
    const data = workspace({ pending: true, setup: null });
    for (const out of [overview(data), breakdown(data, "documents"), technical(data), submission(data, { initialCheck: null }), overview(null, { pending: true })]) {
      expect(out).toContain(BID_PENDING_LINE);
      expect([...guides(out)]).toEqual(["pending"]);
    }
  });

  it("while the workspace is on its way, it says so", () => {
    expect(overview(null)).toContain("Loading the technical bid...");
    expect(technical(null)).toContain("Loading the technical bid...");
  });
});

describe("empty", () => {
  const data = workspace();
  it("the requirements view says so and offers to add one", () => {
    const out = technical(data);
    expect(out).toContain("No requirement is listed yet");
    expect(guides(out)).toContain("add_requirement");
    for (const v of ["view_requirements", "view_schedule", "view_review"]) expect(guides(out), v).toContain(v);
  });

  it("a simple bid has the requirements alone, with no switch", () => {
    const out = technical(workspace({ setup: setup({ size: "simple" }) }), "schedule");
    expect(guides(out)).not.toContain("view_schedule");
    expect(guides(out)).toContain("add_requirement");
  });

  it("every part of the breakdown has an empty state", () => {
    expect(breakdown(data, "facts")).toContain("No key facts yet.");
    expect(breakdown(data, "suggestions")).toContain("No suggestions waiting");
    expect(breakdown(data, "actions")).toContain("Nothing assigned or added yet.");
    expect(guides(breakdown(data, "documents"))).toContain("upload");
  });
});

describe("filled", () => {
  it("the Overview shows the chosen kind and the cockpit", () => {
    const out = overview(filled());
    expect(out).toContain("Technical and commercial · Complex");
    for (const g of ["kind_line", "kind_change", "cockpit", "attention", "key_dates", "team"]) expect(guides(out), g).toContain(g);
    expect(out).toContain("Method statement a is late");
    expect(out).toContain("Clarifications close");
    expect(out).toContain("Omar Ali");
  });

  it("requirements show the score, the pass mark and what is late", () => {
    const out = technical(filled());
    expect(out).toContain("20 of 40 points ready");
    expect(out).toContain("Pass mark 60");
    expect(out).toContain(">Late<");
    expect(guides(out)).toContain("requirements");
    expect(filterRequirements(filled().requirements, "late", "u1", TODAY).map((r) => r.id)).toEqual(["a"]);
    expect(filterRequirements(filled().requirements, "mine", "u1", TODAY).map((r) => r.id)).toEqual(["b"]);
  });

  it("one requirement opens with Save and Mark ready, and only what changed is sent", () => {
    const data = filled() as ReadyWorkspace;
    const out = html(RequirementsView, { opportunityId: OPP, store: store(data), workspace: data, currentUserId: "u1", today: TODAY, cards: true, initialOpen: "a" });
    for (const g of ["requirement", "requirement_save", "mark_ready", "requirement_delete", "answer_upload"]) expect(guides(out), g).toContain(g);
    const before = data.requirements[0];
    expect(changedFields(before, { title: before.title, owner_user_id: "u2", due_date: before.due_date, status: "ready", points: 20, mandatory: true, department: "Engineering", answer_note: null })).toEqual({ status: "ready" });
  });

  it("documents: coverage, upload, and reading only once AI reading is allowed", () => {
    const off = breakdown(filled(), "documents");
    for (const g of ["coverage", "upload", "drop", "documents", "allow_ai"]) expect(guides(off), g).toContain(g);
    expect(guides(off)).not.toContain("read_all");
    expect(off).toContain("AI reading is off");
    const on = breakdown(filled({ setup: setup({ ai_reading: true, ai_allowed_by: "u1", ai_allowed_at: "2026-10-20T08:00:00Z" }) }), "documents");
    expect(guides(on)).toContain("read_all");
    expect(on).toContain("Allowed by Sara Khan on 20 Oct, for this tender only.");
    expect(on).toContain("Turn off");
  });

  it("allowing AI is for the owner or an admin; anyone who can edit may turn it off", () => {
    const off = breakdown(filled(), "documents", { mayAllowAi: false });
    expect(guides(off)).not.toContain("allow_ai");
    expect(off).toContain("Only the deal owner or an admin can allow it.");
    expect(guides(breakdown(filled({ setup: setup({ ai_reading: true }) }), "documents", { mayAllowAi: false }))).toContain("allow_ai");
  });

  it("suggestions show their source and mark a quote that was not found", () => {
    const out = breakdown(filled(), "suggestions");
    for (const g of ["suggestions", "suggestion", "select_all", "assign", "dismiss", "owner", "source", "source_open"]) expect(guides(out), g).toContain(g);
    expect(out).toContain("spec.pdf, page 4");
    expect(out).toContain("Check the page");
    expect(out).toContain(`/api/opportunities/${OPP}/technical/files/spec#page=4`);
    expect(buttonFor(out, "assign")).toContain("disabled");
  });

  it("assigning needs an owner for everything but a key fact", () => {
    const plan = assignPlan([action("x"), action("y", { department: "Legal" }), action("z", { kind: "fact", department: null })], {}, people);
    expect(plan).toEqual({ ids: ["x"], owners: { x: "u2" }, keep: ["z"], missing: 1 });
    const data = filled({ actions: [action("y", { department: "Legal" })] }) as ReadyWorkspace;
    const out = html(SuggestionsSection, { opportunityId: OPP, store: store(data), workspace: data, onNotice: noop, initialSelected: ["y"] });
    expect(out).toContain("Pick an owner for 1 selected item.");
    expect(buttonFor(out, "assign")).toContain("disabled");
  });

  it("schedule: tiles and a chart with a title on each week", () => {
    const out = technical(filled(), "schedule");
    for (const g of ["schedule_tiles", "supervision", "manpower", "add_activity", "activities"]) expect(guides(out), g).toContain(g);
    expect(out).toContain("<svg");
    expect(out.match(/<title>/g)?.length).toBeGreaterThanOrEqual(4);
    expect(out).toContain("Mobilisation");
  });

  it("internal review says it is internal", () => {
    const out = technical(filled(), "review");
    for (const g of ["internal_only", "add_risk", "add_deviation", "add_review"]) expect(guides(out), g).toContain(g);
    expect(out).toContain("Long lead valves");
  });
});

describe("read-only", () => {
  const data = filled({ can_edit: false, setup: setup({ ai_reading: true }) });
  const writes = ["kind_change", "upload", "drop", "read", "read_all", "allow_ai", "assign", "dismiss", "owner", "add_fact", "add_action", "action_done", "add_requirement", "add_activity", "edit_activity", "supervision_save", "add_review", "add_risk", "add_deviation", "edit_register", "file_edit", "file_delete", "files_checked", "override"];

  it("offers no control that changes anything", () => {
    const screens = [
      overview(data), breakdown(data, "documents"), breakdown(data, "facts"), breakdown(data, "suggestions"), breakdown(data, "actions"), breakdown(data, "addenda"),
      technical(data, "requirements"), technical(data, "schedule"), technical(data, "review"), submission(data),
    ];
    for (const out of screens) for (const g of writes) expect(guides(out), g).not.toContain(g);
    expect(technical(data)).toContain("Method statement a");
  });
});

describe("submission", () => {
  it("two envelopes, what blocks, and where to fix it", () => {
    const out = submission(filled());
    for (const g of ["envelopes", "envelope_technical", "envelope_commercial", "fix_mandatory_open", "files_checked", "override", "technical_result_passed", "commercial_open"]) expect(guides(out), g).toContain(g);
    expect(out).toContain("2 of 4 BOQ lines have no price");
    expect(out).toContain("Bid guarantee not submitted");
    expect(out).toContain("Sending is blocked until the 2 blockers are cleared.");
  });

  it("a technical-only bid has one envelope, and a commercial-only bid none", () => {
    const one = submission(filled({ setup: setup({ ask: "technical" }) }));
    expect(guides(one)).toContain("envelope_technical");
    expect(guides(one)).not.toContain("envelope_commercial");
    expect(submission(filled({ setup: setup({ ask: "commercial" }) }))).toBe("");
    expect(submission(workspace({ setup: null }), { initialCheck: null })).toBe("");
  });

  it("sending anyway is for the owner or an admin, and an override is shown with its reason", () => {
    expect(guides(submission(filled(), { mayOverride: false }))).not.toContain("override");
    const out = submission(filled({ setup: setup({ override_reason: "Client agreed by phone", override_by: "u1", override_at: "2026-10-25T09:00:00Z" }) }));
    expect(out).toContain("Client agreed by phone");
    expect(guides(out)).toContain("override_clear");
  });
});

describe("uploads", () => {
  it("refuses a file over 50 MB or empty before anything is sent", () => {
    expect(uploadProblem({ name: "a.pdf", size: 52_428_801 })).toBe("Larger than 50 MB");
    expect(uploadProblem({ name: "a.pdf", size: 0 })).toBe("The file is empty");
    expect(uploadProblem({ name: "a.pdf", size: 100 })).toBeNull();
  });

  it("runs three at a time and one failure stops nothing", async () => {
    let running = 0, most = 0;
    const done: number[] = [];
    await runPool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 1));
      running -= 1;
      if (n === 2) throw new Error("no");
      done.push(n);
    });
    expect(most).toBe(3);
    expect(done.sort()).toEqual([1, 3, 4, 5, 6, 7]);
  });
});

describe("the tender page", () => {
  const opp = { id: OPP, tenant_id: "t1", ref: "OPP-2", title: "Valves for Plant 4", account_id: "acc", contact_id: null, stage: "estimating", outcome: "open", amount: 0, probability: 25, owner_id: "u1", team: [], source: "direct", created_at: "2026-10-01T00:00:00Z", stage_since: "2026-10-01T00:00:00Z", expected_close: null, description: null, competitor: null, closed_at: null, loss_reason: null, probability_override: null, probability_override_reason: null } as unknown as Opportunity & { stage_since: string };
  const view: TenderView = {
    tender_no: "ARB-1", issuer_name: "Aramco", issuer_account_id: null, portal: "ariba", closing_at: "2026-11-15T09:00:00.000Z", bid_bond_amount: null, bid_bond_currency: null,
    bid_bond_expiry: null, addenda_count: 0, decision: null, decision_reason: null, decided_by_name: null, decided_at: null, source_email_id: null, bond_status: "requested", bond_released_at: null, bond_released_by_name: null,
  };
  const line = { id: "1", tenant_id: "t1", opportunity_id: OPP, sl_no: "1", description: "Gate valve", uom: "Nos", qty: 2, rate: 100, discount_pct: 0, amount: 200, product_id: null, pricing_document_id: null, rfq_line_id: null, group_id: null, group_label: null, group_type: null, break_of: null, break_qty: null, is_selected: true, show_on_pdf: true } as unknown as OpportunityLine;
  const page = (extra: Record<string, unknown> = {}) => clean(renderToString(createElement(OpportunityDetailClient, {
    opp, accountName: "Aramco", contacts: [], initialLines: [line], linesVersion: "v1", quotes: [], stages: tenderStages(), members: [], products: [], pricingEnabled: false,
    standardQuotesEnabled: true, todayKey: TODAY, currentUserId: "u1", activity: createElement("div", null, "CHANGE-HISTORY"),
    tender: { view, room: null, approval: null, accounts: [], nowIso: "2026-10-26T00:00:00Z", timezone: "Asia/Riyadh", bids: { versions: [], pending: false, working_total: 0, canEdit: true }, ...extra },
  } as never)));
  const strip = (h: string) => h.slice(h.indexOf('role="tablist"'), h.indexOf('role="tablist"') + 6000);
  const withBid = (s: BidSetup | null) => page({ technical: { setup: s, pending: false, isAdmin: false, workspace: workspace({ setup: s }) } });

  it("with the module off nothing of the technical bid is on the page", () => {
    const off = page();
    expect(page({ technical: null })).toBe(off);
    expect(off).not.toContain("tender.bid.");
    expect(strip(off)).not.toContain("Bid breakdown");
    expect(strip(off)).not.toContain("Technical bid");
    expect(strip(off)).not.toContain(">Submission");
  });

  it("with the module on and nothing chosen, the tabs stay and the Overview asks", () => {
    const out = withBid(null);
    expect(out).toContain("What kind of bid is this?");
    expect(strip(out)).not.toContain("Bid breakdown");
    expect(strip(out)).not.toContain("Technical bid");
    expect(strip(out)).toContain("Bill of quantities");
  });

  it("the chosen kind decides the tabs", () => {
    const complex = strip(withBid(setup()));
    for (const label of ["Bid breakdown", "Bill of quantities", "Technical bid", "Submission"]) expect(complex, label).toContain(label);
    const only = strip(withBid(setup({ ask: "technical", size: "simple" })));
    expect(only).toContain("Technical bid");
    expect(only).not.toContain("Bid breakdown");
    expect(only).not.toContain("Bill of quantities");
    const commercial = strip(withBid(setup({ ask: "commercial", size: "simple" })));
    expect(commercial).toContain("Bill of quantities");
    expect(commercial).not.toContain("Technical bid");
    expect(commercial).not.toContain(">Submission");
  });

  it("the page reads the kind of bid only with the module on", () => {
    expect(read("src/app/(app)/pipeline/[id]/page.tsx")).toContain("tenant?.features?.technical_bid === true ? await loadSetup(");
  });
});

describe("the screen rules", () => {
  const dir = "src/components/tender/technical";
  const sources = readdirSync(path.join(ROOT, dir)).filter((f) => /\.(tsx|ts|css)$/.test(f) && !f.endsWith(".test.ts")).map((f) => ({ f, text: read(`${dir}/${f}`) }));

  it("no hex colours", () => {
    for (const { f, text } of sources) expect(text.match(/#[0-9a-fA-F]{3}\b|#[0-9a-fA-F]{6}\b/g) ?? [], f).toEqual([]);
  });

  it("every explanation is used somewhere", () => {
    const all = sources.map((s) => s.text).join("\n");
    for (const key of Object.keys(BID_TIPS)) expect(all, key).toContain(`BID_TIPS.${key}`);
  });
});
