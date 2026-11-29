import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDb } from "@/lib/inbox/testing/memoryDb";
import { messyWorkbook } from "@/lib/tender/boq/testing/workbooks";

// GCC tender deals, slice 3c-1: estimates that price the BOQ, against the real routes and an in-memory database. The questions asked
// are the ones that matter for money and for another workspace: every id is looked up in the caller's workspace and deal, the cost is
// worked out on the server from the estimate as it is now, an output is never given out above 100 percent, a changed estimate is
// flagged and re-priced only on purpose, and a workspace without the edition meets a 404 that reads no table.

const state = vi.hoisted(() => ({
  db: null as unknown as MemoryDb,
  tenantId: "t1",
  features: {} as Record<string, boolean>,
  owned: {} as Record<string, boolean>,
  user: { id: "u1", email: "me@t1.test" },
  canEdit: true,
  canCreate: true,
  canViewEstimates: true,
  changes: [] as { objectType: string; action: string; changes?: { field: string; from: unknown; to: unknown }[] }[],
  created: [] as Record<string, unknown>[],
  buildError: null as null | { status: number; error: string },
}));

const T1 = "t1";
const T2 = "t2";
const OPP = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const OPP_STD = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const OPP_OTHER = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";
const OPP_TWO = "cccccccc-cccc-4ccc-8ccc-ccccccccccc4";
const EST = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01";
const EST_TWO = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02";
const EST_FOREIGN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee03";
const EST_SMALL = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee04";
const TPL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01";
const LN_PIPE = "11111111-1111-4111-8111-111111111111";
const LN_CREW = "22222222-2222-4222-8222-222222222222";
const LN_HAUL = "33333333-3333-4333-8333-333333333333";
const LN_SMALL = "44444444-4444-4444-8444-444444444444";

vi.mock("@/lib/supabase-server", () => ({
  createAdminSupabase: () => ({ from: (t: string) => state.db.from(t), auth: state.db.auth, storage: state.db.storage }),
  getAuthUser: async () => state.user,
  requireTenantUser: async () => ({ tenantId: state.tenantId, userId: state.user.id, role: "member", supabase: { from: (t: string) => state.db.from(t) } }),
}));
vi.mock("@/lib/tenant", () => ({
  tenantHasFeature: async (_s: unknown, _t: string, key: string) => !!state.features[key],
  getTenant: async () => ({ config: {}, features: state.features }),
}));
vi.mock("@/lib/permissions", () => ({
  resolvePermissions: async () => ({}),
  canViewWorkcenter: (_p: unknown, wc: string) => (wc === "estimates" ? state.canViewEstimates : true),
  canEditWorkcenter: () => state.canEdit,
  canCreateWorkcenter: () => state.canCreate,
}));
vi.mock("@/lib/objectFeatures", async (orig) => ({ ...(await orig<typeof import("@/lib/objectFeatures")>()), tenantOwnsObject: async (_t: string, o: string) => !!state.owned[o] }));
vi.mock("@/lib/tenantClock", () => ({ tenantToday: async () => "2026-10-26", tenantTimezone: async () => "Asia/Riyadh" }));
vi.mock("@/lib/changeLog", () => ({
  diffForLog: () => [], diffLineItems: () => [],
  logChange: async (_c: unknown, p: (typeof state.changes)[number]) => { state.changes.push(p); },
}));
// The estimate itself is made by the ordinary estimate route (tested in estimates.tender.routes.test.ts); here it is a stand-in that
// records what it was asked and makes the row the real one would.
vi.mock("@/app/api/estimates/route", () => ({
  POST: async (req: Request) => {
    const b = (await req.json()) as Record<string, unknown>;
    state.created.push(b);
    if (state.buildError) return Response.json({ error: state.buildError.error }, { status: state.buildError.status });
    const id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee99";
    state.db.rows("estimates").push({ id, tenant_id: state.tenantId, opportunity_id: b.opportunity_id ?? null, ref: "EST-0099", name: b.name, status: "draft", template_id: b.template_id, params: b.params ?? {}, margin_pct: 0, totals: { cost_total: 0, price: 0 }, standard_quote_id: null, created_at: "2026-10-26T08:00:00.000Z", updated_at: "2026-10-26T08:00:00.000Z" });
    return Response.json({ id, ref: "EST-0099" }, { status: 201 });
  },
}));

import { NextRequest } from "next/server";
import { GET as boqGet, POST as boqPost } from "./[id]/boq/route";
import { POST as pricePost } from "./[id]/boq/price/route";
import { GET as estGet, POST as estPost } from "./[id]/tender/estimates/links/route";
import { DELETE as linkDelete, PATCH as linkPatch } from "./[id]/tender/estimates/links/[linkId]/route";
import { POST as buildPost } from "./[id]/tender/estimates/build/route";
import { GET as allocateGet } from "./[id]/tender/estimates/allocate/route";
import { POST as repricePost } from "./[id]/tender/estimates/reprice/route";
import { GET as missingGet } from "./[id]/tender/estimates/missing/route";
import { GET as tabGet } from "./[id]/tender/estimates/route";
import { PATCH as estimatePatch } from "@/app/api/estimates/[id]/route";
import { computePricedFromCatalogue, starterCatalogue } from "@/lib/estimator/starterCatalogue";
import { WASTEWATER_PLANT_STARTER } from "@/lib/estimator/starterTemplatesWastewater";
import { estimateTenderContext } from "@/lib/tender/estimates/context";

const url = () => new URL("http://internal.invalid/x");
const ctx = (id = OPP, extra: Record<string, string> = {}) => ({ params: Promise.resolve({ id, linkId: "", ...extra }) });
const get = (q = "") => new NextRequest(new URL(`http://internal.invalid/x${q}`), { method: "GET" });
const json = (method: string, body: unknown) => new NextRequest(url(), { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const upload = (buf: Buffer) => {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(buf)], "client boq.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  return new NextRequest(url(), { method: "POST", body: form });
};

const links = () => state.db.rows("tender_boq_estimate_links");
const boqRow = (item: string) => state.db.rows("tender_boq_lines").find((b) => b.opportunity_id === OPP && b.item_no === item)!;
const dealLine = (item: string) => state.db.rows("opportunity_lines").find((l) => l.id === boqRow(item).line_id)!;
const estRow = (id = EST) => state.db.rows("estimates").find((e) => e.id === id)!;
let totalsSeq = 0;
/** The person finished a build-up: it now holds one cost line of this size, saved after the link was made. */
const estimateTotals = (estimateId: string, cost: number) => {
  totalsSeq += 1;
  state.db.rows("estimate_lines").push({ id: `55555555-5555-4555-8555-${String(totalsSeq).padStart(12, "0")}`, tenant_id: T1, estimate_id: estimateId, sort_order: 1, code: "x", description: "Everything", uom: "m", qty: 1, waste_pct: 0, unit_cost: cost, cost_total: cost, component: "materials", product_id: null, source: "rule", wbs_code: "1.1", custom_data: null, updated_at: "2026-10-26T09:00:00.000Z" });
  estRow(estimateId).updated_at = "2026-10-26T09:00:00.000Z";
};
const snapshot = () => JSON.stringify([state.db.rows("opportunity_lines"), state.db.rows("tender_boq_lines"), links(), state.db.rows("estimates"), state.db.rows("estimate_lines")]);
const link = (item: string, over: Record<string, unknown> = {}) => ({ boq_id: boqRow(item).id as string, estimate_id: EST, output: "total", basis: "total", share_pct: 100, ...over });
async function price(items: unknown[], extra: Record<string, unknown> = {}, id = OPP) {
  const res = await estPost(json("POST", { items, ...extra }), ctx(id));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> & { error?: string; code?: string; repriced?: { boq_id: string; to_rate: number; cost: number }[]; failed?: unknown[] } };
}

const NEW_TABLES = ["tender_boq_estimate_links"];

beforeEach(async () => {
  state.db = new MemoryDb({
    tenants: [{ id: T1, config: {} }, { id: T2, config: {} }],
    opportunities: [
      { id: OPP_STD, tenant_id: T1, ref: "OPP-1", title: "Standard deal", account_id: "acc", stage: "qualify", outcome: "open", owner_id: "u1", team: [], amount: 0 },
      { id: OPP, tenant_id: T1, ref: "OPP-2", title: "Pipeline package 4", account_id: "acc", stage: "estimating", outcome: "open", owner_id: "u1", team: [], amount: 0, probability: 25 },
      { id: OPP_TWO, tenant_id: T1, ref: "OPP-4", title: "Another tender", account_id: "acc", stage: "estimating", outcome: "open", owner_id: "u1", team: [], amount: 0 },
      { id: OPP_OTHER, tenant_id: T2, ref: "OPP-9", title: "Someone else's tender", account_id: "acc2", stage: "estimating", outcome: "open", owner_id: "u9", team: [], amount: 0 },
    ],
    opportunity_tenders: [
      { opportunity_id: OPP, tenant_id: T1, tender_no: "ARB-1", reminders_sent: [], addenda_count: 0, created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" },
      { opportunity_id: OPP_TWO, tenant_id: T1, tender_no: "ARB-2", reminders_sent: [], addenda_count: 0, created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" },
      { opportunity_id: OPP_OTHER, tenant_id: T2, tender_no: "ZZ-1", reminders_sent: [], addenda_count: 0, created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" },
    ],
    opportunity_lines: [],
    estimate_templates: [
      { id: TPL, tenant_id: T1, name: "Pipe run", description: "Pipes", is_active: true, inputs: [{ key: "length_m", label: "Length", type: "number", unit: "m", min: 1, max: 5000, default: 10 }] },
      { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02", tenant_id: T1, name: "Retired", description: null, is_active: false, inputs: [] },
    ],
    estimates: [
      { id: EST, tenant_id: T1, opportunity_id: OPP, ref: "EST-0007", name: "Pipe run, route 4", status: "draft", template_id: TPL, margin_pct: 0, totals: { cost_total: 5006, price: 5006 }, standard_quote_id: null, created_at: "2026-10-20T08:00:00.000Z", updated_at: "2026-10-20T08:00:00.000Z" },
      { id: EST_SMALL, tenant_id: T1, opportunity_id: OPP, ref: "EST-0008", name: "Survey", status: "draft", template_id: null, margin_pct: 0, totals: { cost_total: 300, price: 300 }, standard_quote_id: null, created_at: "2026-10-21T08:00:00.000Z", updated_at: "2026-10-21T08:00:00.000Z" },
      { id: EST_TWO, tenant_id: T1, opportunity_id: OPP_TWO, ref: "EST-0009", name: "Other tender's estimate", status: "draft", template_id: null, margin_pct: 0, totals: { cost_total: 111, price: 111 }, standard_quote_id: null, created_at: "2026-10-21T08:00:00.000Z", updated_at: "2026-10-21T08:00:00.000Z" },
      { id: EST_FOREIGN, tenant_id: T2, opportunity_id: OPP_OTHER, ref: "EST-0001", name: "Theirs", status: "draft", template_id: null, margin_pct: 0, totals: { cost_total: 9, price: 9 }, standard_quote_id: null, created_at: "2026-10-21T08:00:00.000Z", updated_at: "2026-10-21T08:00:00.000Z" },
    ],
    estimate_lines: [
      { id: LN_PIPE, tenant_id: T1, estimate_id: EST, sort_order: 1, code: "pipe_110", description: "HDPE pipe 110mm", uom: "m", qty: 120, waste_pct: 5, unit_cost: 31, cost_total: 3906, component: "materials", product_id: null, source: "rule", wbs_code: "1.1", custom_data: { group: "Supply" }, updated_at: "2026-10-20T08:00:00.000Z" },
      { id: LN_CREW, tenant_id: T1, estimate_id: EST, sort_order: 2, code: "lay_crew", description: "Laying crew", uom: "day", qty: 10, waste_pct: 0, unit_cost: 60, cost_total: 600, component: "labour", product_id: null, source: "rule", wbs_code: "2.1", custom_data: { group: "Installation" }, updated_at: "2026-10-20T08:00:00.000Z" },
      { id: LN_HAUL, tenant_id: T1, estimate_id: EST, sort_order: 3, code: "haulage", description: "Haulage to site", uom: "trip", qty: 5, waste_pct: 0, unit_cost: 100, cost_total: 500, component: "transport", product_id: null, source: "rule", wbs_code: "2.2", custom_data: { group: "Installation" }, updated_at: "2026-10-20T08:00:00.000Z" },
      { id: LN_SMALL, tenant_id: T1, estimate_id: EST_SMALL, sort_order: 1, code: "survey", description: "Route survey", uom: "ls", qty: 1, waste_pct: 0, unit_cost: 300, cost_total: 300, component: "other", product_id: null, source: "manual", wbs_code: "1.1", custom_data: null, updated_at: "2026-10-21T08:00:00.000Z" },
    ],
    tender_boq_estimate_links: [],
  });
  state.tenantId = T1;
  state.features = { pipeline: true, gcc_tender: true, rfq: true };
  state.owned = { estimates: true };
  state.canEdit = true; state.canCreate = true; state.canViewEstimates = true;
  state.changes = []; state.created = []; state.buildError = null;
  vi.spyOn(console, "error").mockImplementation(() => {});

  const file = await messyWorkbook({
    rows: [
      ["1.1", "Supply and install gate valve 100mm DN100", "no", 4, "cc1"],
      ["1.2", "Survey of the route", "ls", 1, "cc2"],
      ["1.3", "HDPE pipe 110mm, laid in trench", "m", 120, "cc3"],
      ["1.4", "Mobilisation", "lot", 1, "cc4"],
    ],
  });
  expect((await boqPost(upload(file), ctx())).status).toBe(200);
});

describe("the gate", () => {
  const every = async (id = OPP) => {
    const b = boqRow("1.3").id as string;
    return [
      (await estGet(get(), ctx(id))).status,
      (await estGet(get(`?estimate=${EST}&boq=${b}`), ctx(id))).status,
      (await estPost(json("POST", { items: [link("1.3")] }), ctx(id))).status,
      (await linkDelete(json("DELETE", {}), ctx(id, { linkId: "99999999-9999-4999-8999-999999999999" }))).status,
      (await linkPatch(json("PATCH", { reviewed: true }), ctx(id, { linkId: "99999999-9999-4999-8999-999999999999" }))).status,
      (await buildPost(json("POST", { boq_id: b, template_id: TPL }), ctx(id))).status,
      (await allocateGet(get(`?estimate=${EST}`), ctx(id))).status,
      (await repricePost(json("POST", { all_stale: true }), ctx(id))).status,
      (await missingGet(get(), ctx(id))).status,
      (await tabGet(get(), ctx(id))).status,
    ];
  };

  it("a workspace without the tender edition meets a 404 on every route and no new table is read or written", async () => {
    state.features.gcc_tender = false;
    const touched: string[] = [];
    const orig = state.db.from.bind(state.db);
    vi.spyOn(state.db, "from").mockImplementation((t: string) => { touched.push(t); return orig(t); });
    const before = snapshot();
    expect(await every()).toEqual(Array(10).fill(404));
    expect(touched.filter((t) => NEW_TABLES.includes(t) || t === "estimates" || t === "estimate_lines")).toEqual([]);
    expect(snapshot()).toBe(before);
  });

  it("a standard deal, another workspace's deal and an id that is not a deal are the same 404", async () => {
    const before = snapshot();
    expect(await every(OPP_STD)).toEqual(Array(10).fill(404));
    expect(await every(OPP_OTHER)).toEqual(Array(10).fill(404));
    expect(await every("not-an-id")).toEqual(Array(10).fill(404));
    expect(snapshot()).toBe(before);
  });

  it("without the estimator module, or without the Estimates view, there is nothing to see", async () => {
    state.owned.estimates = false;
    expect(await every()).toEqual(Array(10).fill(404));
    state.owned.estimates = true; state.canViewEstimates = false;
    expect(await every()).toEqual(Array(10).fill(404));
  });

  it("a view-only person reads but cannot write; creating needs the create right", async () => {
    state.canEdit = false;
    expect((await estGet(get(), ctx())).status).toBe(200);
    const statuses = [
      (await estPost(json("POST", { items: [link("1.3")] }), ctx())).status,
      (await repricePost(json("POST", { all_stale: true }), ctx())).status,
    ];
    expect(statuses).toEqual([403, 403]);
    state.canEdit = true; state.canCreate = false;
    expect((await buildPost(json("POST", { boq_id: boqRow("1.3").id, template_id: TPL }), ctx())).status).toBe(403);
    expect(links()).toEqual([]);
  });

  it("a tender that has no BOQ yet cannot be linked", async () => {
    const res = await estPost(json("POST", { items: [{ boq_id: "99999999-9999-4999-8999-999999999999", estimate_id: EST_TWO, output: "total", basis: "total", share_pct: 100 }] }), ctx(OPP_TWO));
    expect(res.status).toBe(404);
  });
});

describe("price from estimate", () => {
  it("works the cost out on the server: the whole estimate over the BOQ quantity, plus the markup, on the line, the BOQ row and the link", async () => {
    const r = await price([link("1.3")], { markup_pct: 10 });
    expect(r.status).toBe(200);
    expect(r.body.repriced).toHaveLength(1);
    // 5,006 over 120 m = 41.7167 a metre at cost; 10 percent on top = 45.89.
    expect(dealLine("1.3")).toMatchObject({ rate: 45.89, amount: 5506.8 });
    expect(boqRow("1.3")).toMatchObject({ price_source: "estimate", price_source_ref: "EST-0007", unit_cost: 41.7167, markup_pct: 10, price_as_of: "2026-10-26", stale_accepted: false });
    expect(links()).toHaveLength(1);
    expect(links()[0]).toMatchObject({ tenant_id: T1, opportunity_id: OPP, estimate_id: EST, output: "total", basis: "total", share_pct: 100, applied_cost: 41.7167, estimate_updated_at: "2026-10-20T08:00:00.000Z" });
    expect(links()[0].applied_at).toBeTruthy();
    expect(state.changes.some((c) => c.objectType === "opportunity_tenders" && c.changes?.some((x) => x.field === "BOQ rate source" && String(x.to).startsWith("estimate")))).toBe(true);
  });

  it("a cost, rate, source or tenant in the request is ignored: only the estimate, the part, the basis and the share count", async () => {
    const r = await price([{ ...link("1.3"), applied_cost: 1, unit_cost: 1, cost: 1, rate: 1, price_source: "supplier", tenant_id: T2, cost_per_unit: 1 }], { markup_pct: 0, unit_cost: 1, rate: 1 });
    expect(r.status).toBe(200);
    expect(boqRow("1.3")).toMatchObject({ price_source: "estimate", unit_cost: 41.7167 });
    expect(dealLine("1.3").rate).toBe(41.72);
    expect(links()[0].tenant_id).toBe(T1);
    expect(links()[0].applied_cost).toBe(41.7167);
  });

  it("a share takes part of the cost, and a per-unit basis takes the estimate line's own cost per unit", async () => {
    await price([link("1.3", { share_pct: 50 })]);
    expect(boqRow("1.3").unit_cost).toBe(20.8583);
    // Picking a part from the same estimate replaces the earlier link: the costs do not add up (rehearsal 2026-11-26, 326 + 78 per m3).
    const r = await price([link("1.3", { output: `line:${LN_PIPE}`, basis: "per_unit", share_pct: 100 })]);
    expect(r.body.replaced).toBe(1);
    expect(links()).toHaveLength(1);
    expect(links()[0]).toMatchObject({ output: `line:${LN_PIPE}`, basis: "per_unit" });
    expect(boqRow("1.3").unit_cost).toBe(32.55);
  });

  it("the same line, estimate and part again updates the share instead of making a second link", async () => {
    await price([link("1.3", { share_pct: 100 })]);
    await price([link("1.3", { share_pct: 40 })]);
    expect(links()).toHaveLength(1);
    expect(links()[0].share_pct).toBe(40);
    expect(boqRow("1.3").unit_cost).toBe(16.6867);
  });

  it("the same link twice in one request, or a bad basis, share or output, is refused and nothing is written", async () => {
    const before = snapshot();
    for (const items of [
      [link("1.3"), link("1.3")],
      [link("1.3", { basis: "per_line" })],
      [link("1.3", { share_pct: 0 })],
      [link("1.3", { share_pct: 120 })],
      [link("1.3", { output: "line:not-an-id" })],
      [link("1.3", { output: "everything" })],
      [],
    ]) {
      const r = await price(items as unknown[]);
      expect(r.status, JSON.stringify(items)).toBe(422);
    }
    expect(snapshot()).toBe(before);
  });

  it("a part of the estimate that is not there, a per-unit basis on the whole estimate and a BOQ line with no quantity are 422", async () => {
    state.db.rows("opportunity_lines").find((l) => l.id === boqRow("1.4").line_id)!.qty = 0;
    const before = snapshot();
    expect((await price([link("1.3", { output: "line:55555555-5555-4555-8555-555555555555" })])).status).toBe(422);
    expect((await price([link("1.3", { output: "wbs:9" })])).status).toBe(422);
    expect((await price([link("1.3", { basis: "per_unit" })])).status).toBe(422);
    expect((await price([link("1.4")])).status).toBe(422);
    expect(snapshot()).toBe(before);
  });

  it("an estimate of another workspace, of another deal, or one that does not exist is a 404, even next to a valid link", async () => {
    const before = snapshot();
    for (const estimate_id of [EST_FOREIGN, EST_TWO, "99999999-9999-4999-8999-999999999999", "nope"]) {
      const r = await price([link("1.3"), link("1.1", { estimate_id })]);
      expect(r.status, estimate_id).toBe(estimate_id === "nope" ? 422 : 404);
    }
    expect(snapshot()).toBe(before);
  });

  it("a BOQ line of another deal or workspace is a 404, and nothing is linked", async () => {
    state.db.rows("tender_boq_lines").push({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddd01", tenant_id: T2, opportunity_id: OPP_OTHER, line_id: null, row_no: 1, item_no: "9", item_key: "9", file_description: "x", removed_in_revision: false });
    state.db.rows("tender_boq_lines").push({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddd02", tenant_id: T1, opportunity_id: OPP_TWO, line_id: null, row_no: 1, item_no: "9", item_key: "9", file_description: "x", removed_in_revision: false });
    const before = snapshot();
    for (const boq_id of ["dddddddd-dddd-4ddd-8ddd-dddddddddd01", "dddddddd-dddd-4ddd-8ddd-dddddddddd02"]) {
      expect((await price([link("1.3"), link("1.3", { boq_id })])).status, boq_id).toBe(404);
    }
    expect(snapshot()).toBe(before);
  });

  it("never gives out more than 100 percent of a part: two lines at 60 percent are refused together, a second request is refused against the first", async () => {
    const before = snapshot();
    const both = await price([link("1.3", { share_pct: 60 }), link("1.1", { share_pct: 60 })]);
    expect(both.status).toBe(409);
    expect(both.body.code).toBe("over_allocated");
    expect(snapshot()).toBe(before);

    expect((await price([link("1.3", { share_pct: 60 })])).status).toBe(200);
    const second = await price([link("1.1", { share_pct: 41 })]);
    expect(second.status).toBe(409);
    expect(links()).toHaveLength(1);
    expect((await price([link("1.1", { share_pct: 40 })])).status).toBe(200);
    expect(links()).toHaveLength(2);
    // Lowering a share on the first makes room.
    expect((await price([link("1.3", { share_pct: 50 }), link("1.1", { share_pct: 50 })])).status).toBe(200);
  });

  it("a per-unit link takes nothing out of the pool", async () => {
    expect((await price([link("1.3", { share_pct: 100 })])).status).toBe(200);
    expect((await price([link("1.1", { output: `line:${LN_PIPE}`, basis: "per_unit", share_pct: 100 }), link("1.2", { output: `line:${LN_PIPE}`, basis: "per_unit", share_pct: 100 })])).status).toBe(200);
  });

  it("the old price route cannot be made to say a rate came from an estimate", async () => {
    const res = await pricePost(json("POST", { line: boqRow("1.3").id, source: "estimate", ref: "EST-0007" }), ctx());
    expect(res.status).toBe(422);
    expect(boqRow("1.3").price_source ?? null).toBeNull();
  });

  it("the cost behind an estimate rate stays out of the priced file's data and the answer sheet", async () => {
    await price([link("1.3")], { markup_pct: 10 });
    const { exportPriced, exportAnswerSheet } = await import("@/lib/tender/boq/server");
    const ExcelJS = (await import("exceljs")).default;
    const gate = await (await import("@/lib/tender/estimates/server")).openEstimatesRequest(OPP, "view");
    expect(gate.ok).toBe(true);
    if (!gate.ok) return;
    const texts: string[] = [];
    for (const out of [await exportAnswerSheet(gate.req), await exportPriced(gate.req)]) {
      expect(out.ok).toBe(true);
      if (!out.ok) continue;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(out.buffer as unknown as ArrayBuffer);
      wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => { texts.push(String(cell.value instanceof Object && "result" in cell.value ? cell.value.result : cell.value)); })));
    }
    const all = texts.join("|");
    expect(all).toContain("45.89");
    expect(all).not.toMatch(/41\.7167|41\.72|5006|EST-0007/);
  });
});

describe("what the screens read", () => {
  it("the Prices tab state lists the estimates with their lines, missing costs and links, and flags nothing that is current", async () => {
    await price([link("1.3")]);
    const s = await (await estGet(get(), ctx())).json();
    expect(s.pending).toBe(false);
    expect(s.rfq_enabled).toBe(true);
    expect(s.estimates.map((e: { ref: string }) => e.ref).sort()).toEqual(["EST-0007", "EST-0008"]);
    expect(s.links).toHaveLength(1);
    expect(s.links[0]).toMatchObject({ estimate_ref: "EST-0007", output_label: "Whole estimate", stale: false, waiting: false, broken: false, needs_review: false });
    expect(JSON.stringify(s)).not.toMatch(/tenant_id|EST-0009|EST-0001/);
  });

  it("an estimate's outputs come with the cost per unit each gives that line, at 100 percent", async () => {
    const r = await (await estGet(get(`?estimate=${EST}&boq=${boqRow("1.3").id}`), ctx())).json();
    const total = r.outputs.find((o: { key: string }) => o.key === "total");
    expect(total).toMatchObject({ cost: 5006, per_unit_total: 41.7167, per_unit_line: null });
    const pipe = r.outputs.find((o: { key: string }) => o.key === `line:${LN_PIPE}`);
    expect(pipe).toMatchObject({ cost: 3906, per_unit_total: 32.55, per_unit_line: 32.55 });
    expect(r.outputs.map((o: { key: string }) => o.key)).toContain("wbs:2");
  });

  it("asking for another deal's estimate is a 404", async () => {
    for (const e of [EST_TWO, EST_FOREIGN]) expect((await estGet(get(`?estimate=${e}&boq=${boqRow("1.3").id}`), ctx())).status).toBe(404);
  });

  it("the Estimates tab lists this deal's estimates and the active templates, and nothing of the other deal's", async () => {
    const t = await (await tabGet(get(), ctx())).json();
    expect(t.estimates.map((e: { ref: string }) => e.ref).sort()).toEqual(["EST-0007", "EST-0008"]);
    expect(t.templates.map((x: { name: string }) => x.name)).toEqual(["Pipe run"]);
    expect(t).toMatchObject({ can_create: true, rfq_enabled: true });
    expect(t.estimates.find((e: { ref: string }) => e.ref === "EST-0007")).toMatchObject({ cost_total: 5006, price: 5006, template_name: "Pipe run", line_count: 3 });
  });

  it("while migration 0227 is pending the tab says so and nothing crashes", async () => {
    state.db.missingColumns.estimates = new Set(["opportunity_id"]);
    const t = await (await tabGet(get(), ctx())).json();
    expect(t.pending).toBe(true);
    expect(t.estimates).toEqual([]);
    state.db.missingColumns.estimates = new Set();
    state.db.missing.add("tender_boq_estimate_links");
    const res = await price([link("1.3")]);
    expect(res.status).toBe(503);
    expect(String(res.body.error)).toMatch(/0227/);
    expect((await boqGet(get(), ctx())).status).toBe(200);
  });
});

describe("estimate changed, re-price", () => {
  const edit = (cost: number) => {
    const l = state.db.rows("estimate_lines").find((x) => x.id === LN_HAUL)!;
    l.cost_total = cost; l.unit_cost = cost / 5;
    estRow().updated_at = "2026-10-26T09:00:00.000Z";
  };

  it("an estimate saved after the line was priced marks the link stale; nothing is re-priced by itself", async () => {
    await price([link("1.3")]);
    const rate = dealLine("1.3").rate;
    edit(1500);
    const s = await (await estGet(get(), ctx())).json();
    expect(s.links[0].stale).toBe(true);
    expect(s.estimates.find((e: { ref: string }) => e.ref === "EST-0007").stale_links).toBe(1);
    expect(dealLine("1.3").rate).toBe(rate);
  });

  it("Re-price picks up the new cost and clears the flag; a line that is current is left alone", async () => {
    await price([link("1.3")]);
    edit(1500);
    const r = await (await repricePost(json("POST", { all_stale: true }), ctx())).json();
    expect(r.repriced).toHaveLength(1);
    // 6,006 over 120 = 50.05 at cost; the markup rule of the BOQ price sources (15 percent unless the workspace sets another) is on top.
    expect(boqRow("1.3").unit_cost).toBe(50.05);
    expect(dealLine("1.3").rate).toBe(57.56);
    expect((await (await estGet(get(), ctx())).json()).links[0].stale).toBe(false);
    expect((await repricePost(json("POST", { all_stale: true }), ctx())).status).toBe(422);
  });

  it("re-pricing keeps the line's markup, and a typed markup replaces it", async () => {
    await price([link("1.3")], { markup_pct: 20 });
    edit(1500);
    await repricePost(json("POST", { all_stale: true }), ctx());
    expect(dealLine("1.3").rate).toBe(60.06);
    await repricePost(json("POST", { boq_ids: [boqRow("1.3").id], markup_pct: 25 }), ctx());
    expect(dealLine("1.3").rate).toBe(62.56);
    expect(boqRow("1.3").markup_pct).toBe(25);
  });

  it("an output that is gone is reported and the rate is kept, not zeroed", async () => {
    await price([link("1.3", { output: `line:${LN_HAUL}`, basis: "per_unit" })]);
    const rate = dealLine("1.3").rate;
    state.db.tables.estimate_lines = state.db.rows("estimate_lines").filter((l) => l.id !== LN_HAUL);
    estRow().updated_at = "2026-10-26T09:00:00.000Z";
    const s = await (await estGet(get(), ctx())).json();
    expect(s.links[0]).toMatchObject({ broken: true, stale: true });
    const r = await (await repricePost(json("POST", { all_stale: true }), ctx())).json();
    expect(r.repriced).toEqual([]);
    expect(r.failed).toHaveLength(1);
    expect(dealLine("1.3").rate).toBe(rate);
  });

  it("only this deal's links are re-priced: an id from another deal does nothing", async () => {
    await price([link("1.3")]);
    edit(1500);
    const other = "99999999-9999-4999-8999-999999999999";
    expect((await repricePost(json("POST", { link_ids: [other], boq_ids: [other] }), ctx())).status).toBe(422);
    expect(boqRow("1.3").unit_cost).toBe(41.7167);
  });

  it("a revised BOQ that changes the quantity also makes the link stale, because the same cost now works out to another cost per unit", async () => {
    await price([link("1.3")]);
    expect((await (await estGet(get(), ctx())).json()).links[0].stale).toBe(false);
    dealLine("1.3").qty = 150;
    expect((await (await estGet(get(), ctx())).json()).links[0].stale).toBe(true);
    const r = await (await repricePost(json("POST", { all_stale: true }), ctx())).json();
    expect(r.repriced).toHaveLength(1);
    // 5,006 over 150 m.
    expect(boqRow("1.3").unit_cost).toBe(33.3733);
    expect((await (await estGet(get(), ctx())).json()).links[0].stale).toBe(false);
  });

  it("the state says when the bid is already in", async () => {
    state.db.rows("opportunities").find((o) => o.id === OPP)!.stage = "submitted";
    expect((await (await estGet(get(), ctx())).json()).bid_locked).toBe(true);
    state.db.rows("opportunities").find((o) => o.id === OPP)!.stage = "estimating";
    expect((await (await estGet(get(), ctx())).json()).bid_locked).toBe(false);
  });
});

describe("unlinking and review", () => {
  it("unlinking the only link of a line the file gave no rate leaves it unpriced, with the source cleared", async () => {
    await price([link("1.3")], { markup_pct: 10 });
    const id = links()[0].id as string;
    const res = await linkDelete(json("DELETE", {}), ctx(OPP, { linkId: id }));
    expect(res.status).toBe(200);
    expect(links()).toEqual([]);
    expect(dealLine("1.3")).toMatchObject({ rate: 0, amount: 0 });
    expect(boqRow("1.3")).toMatchObject({ price_source: null, price_source_ref: null, price_as_of: null, unit_cost: null, markup_pct: null });
    const s = await (await boqGet(get(), ctx())).json();
    expect(s.lines.find((l: { item_no: string }) => l.item_no === "1.3")).toMatchObject({ priced: false, price_source: null });
    expect(state.changes.flatMap((c) => c.changes ?? []).some((x) => x.field === "BOQ rate source" && x.from === "estimate" && x.to === null)).toBe(true);
  });

  it("unlinking the only link of a line the file did price puts the file's rate and source back", async () => {
    boqRow("1.3").file_rate = 39.5;
    await price([link("1.3")], { markup_pct: 10 });
    expect(boqRow("1.3").price_source).toBe("estimate");
    await linkDelete(json("DELETE", {}), ctx(OPP, { linkId: links()[0].id as string }));
    expect(dealLine("1.3")).toMatchObject({ rate: 39.5, amount: 4740 });
    expect(boqRow("1.3")).toMatchObject({ price_source: "boq_rate", unit_cost: null, markup_pct: null });
    expect(String(boqRow("1.3").price_source_ref)).toContain("xlsx");
  });

  it("a line another source priced since the link was made is left alone when the link goes", async () => {
    await price([link("1.3")]);
    boqRow("1.3").price_source = "supplier";
    boqRow("1.3").price_source_ref = "RFQ-0004 · Gulf Pipes";
    const rate = dealLine("1.3").rate;
    await linkDelete(json("DELETE", {}), ctx(OPP, { linkId: links()[0].id as string }));
    expect(dealLine("1.3").rate).toBe(rate);
    expect(boqRow("1.3")).toMatchObject({ price_source: "supplier", price_source_ref: "RFQ-0004 · Gulf Pipes" });
  });

  it("unlinking one of two re-prices the line from the other", async () => {
    await price([link("1.3", { share_pct: 50 }), link("1.3", { output: `line:${LN_PIPE}`, basis: "per_unit" })]);
    const first = links().find((l) => l.output === "total")!;
    await linkDelete(json("DELETE", {}), ctx(OPP, { linkId: first.id as string }));
    expect(boqRow("1.3").unit_cost).toBe(32.55);
  });

  it("another deal's or workspace's link cannot be removed or marked reviewed", async () => {
    links().push({ id: "99999999-9999-4999-8999-999999999991", tenant_id: T2, opportunity_id: OPP_OTHER, boq_line_id: "x", estimate_id: EST_FOREIGN, output: "total", basis: "total", share_pct: 100 });
    links().push({ id: "99999999-9999-4999-8999-999999999992", tenant_id: T1, opportunity_id: OPP_TWO, boq_line_id: "y", estimate_id: EST_TWO, output: "total", basis: "total", share_pct: 100 });
    for (const linkId of ["99999999-9999-4999-8999-999999999991", "99999999-9999-4999-8999-999999999992", "not-an-id"]) {
      expect((await linkDelete(json("DELETE", {}), ctx(OPP, { linkId }))).status, linkId).toBe(404);
      expect((await linkPatch(json("PATCH", { reviewed: true }), ctx(OPP, { linkId }))).status, linkId).toBe(404);
    }
    expect(links()).toHaveLength(2);
  });

  it("marking reviewed clears the review mark and nothing else", async () => {
    await price([link("1.3")]);
    links()[0].needs_review = true;
    links()[0].review_note = "RFQ-0004 was awarded";
    const rate = dealLine("1.3").rate;
    expect((await linkPatch(json("PATCH", { reviewed: true }), ctx(OPP, { linkId: links()[0].id as string }))).status).toBe(200);
    expect(links()[0]).toMatchObject({ needs_review: false, review_note: null });
    expect(dealLine("1.3").rate).toBe(rate);
    expect((await linkPatch(json("PATCH", { reviewed: false }), ctx(OPP, { linkId: links()[0].id as string }))).status).toBe(422);
  });
});

describe("build up this rate", () => {
  it("makes the estimate through the ordinary route with the deal and the line's quantity, and keeps a waiting link", async () => {
    const res = await buildPost(json("POST", { boq_id: boqRow("1.3").id, template_id: TPL }), ctx());
    expect(res.status).toBe(201);
    const j = await res.json();
    expect(j).toMatchObject({ ok: true, ref: "EST-0099" });
    expect(state.created).toHaveLength(1);
    expect(state.created[0]).toMatchObject({ template_id: TPL, opportunity_id: OPP, params: { length_m: 120 }, name: "1.3 HDPE pipe 110mm, laid in trench" });
    expect(String(state.created[0].notes)).toContain("120 m");
    expect(links()).toHaveLength(1);
    expect(links()[0]).toMatchObject({ estimate_id: j.estimate_id, boq_line_id: boqRow("1.3").id, output: "total", basis: "total", share_pct: 100 });
    expect(links()[0].applied_at ?? null).toBeNull();
    // Not priced yet: the line only gets a rate when the person comes back and uses the total.
    expect(dealLine("1.3").rate).toBe(0);
    const s = await (await estGet(get(), ctx())).json();
    expect(s.links.find((l: { estimate_id: string }) => l.estimate_id === j.estimate_id)).toMatchObject({ waiting: true, stale: false });
  });

  it("on return the line is priced from the estimate's total divided by the quantity", async () => {
    const j = await (await buildPost(json("POST", { boq_id: boqRow("1.3").id, template_id: TPL }), ctx())).json();
    // The person finished the estimate: 6,000 for the 120 m.
    state.db.rows("estimate_lines").push({ id: "55555555-5555-4555-8555-555555555555", tenant_id: T1, estimate_id: j.estimate_id, sort_order: 1, code: "x", description: "Everything", uom: "m", qty: 120, waste_pct: 0, unit_cost: 50, cost_total: 6000, component: "materials", product_id: null, source: "rule", wbs_code: "1.1", custom_data: null, updated_at: "2026-10-26T09:00:00.000Z" });
    estRow(j.estimate_id).updated_at = "2026-10-26T09:00:00.000Z";
    const r = await (await repricePost(json("POST", { link_ids: [links()[0].id] }), ctx())).json();
    expect(r.repriced).toHaveLength(1);
    expect(boqRow("1.3")).toMatchObject({ price_source: "estimate", unit_cost: 50, markup_pct: 15 });
    expect(dealLine("1.3").rate).toBe(57.5);
  });

  it("a build-up whose quantity was filled in automatically is priced without a confirmation, and says nothing", async () => {
    const j = await (await buildPost(json("POST", { boq_id: boqRow("1.3").id, template_id: TPL }), ctx())).json();
    estimateTotals(j.estimate_id, 6000);
    const s = await (await estGet(get(), ctx())).json();
    expect(s.links.find((l: { estimate_id: string }) => l.estimate_id === j.estimate_id).quantity).toMatchObject({ status: "matches", measured: 120, needs_confirm: false, note: null });
    expect((await repricePost(json("POST", { link_ids: [links()[0].id] }), ctx())).status).toBe(200);
  });
});

describe("a build-up whose quantity could not be filled in (live test 2026-10-26: floor tiles, 120 m2)", () => {
  const TPL_FLOOR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb11";
  const TPL_TIGHT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb12";
  const TPL_NONE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb13";
  const room = (maxWidth: number) => [
    { key: "room_length_m", label: "Room length", type: "number", unit: "m", min: 0.5, max: 100, default: 5 },
    { key: "room_width_m", label: "Room width", type: "number", unit: "m", min: 0.5, max: maxWidth, default: Math.min(3.5, maxWidth) },
    { key: "cutout_length_m", label: "L-shape: corner length", type: "number", unit: "m", min: 0, max: 99, default: 0 },
    { key: "cutout_width_m", label: "L-shape: corner width", type: "number", unit: "m", min: 0, max: 99, default: 0 },
    { key: "tile_length_mm", label: "Tile length", type: "number", unit: "mm", min: 100, max: 1200, default: 600 },
  ];
  const tpl = (id: string, inputs: unknown[]) => state.db.rows("estimate_templates").push({ id, tenant_id: T1, name: "Floor tiles (illustrative)", description: null, is_active: true, inputs });
  let boq: string;
  const buildFloor = async (template: string) => {
    const j = await (await buildPost(json("POST", { boq_id: boq, template_id: template }), ctx())).json();
    estimateTotals(j.estimate_id, 1905.6);
    return j as { estimate_id: string };
  };
  beforeEach(() => {
    tpl(TPL_FLOOR, room(100)); tpl(TPL_TIGHT, room(0.8)); tpl(TPL_NONE, [{ key: "finish", label: "Finish", type: "select", default: "a" }]);
    boq = boqRow("1.4").id as string;
    boqRow("1.4").file_uom = "m2";
    dealLine("1.4").qty = 120;
    dealLine("1.4").uom = "m2";
  });

  it("a floor in m2 and a template with a room length and width gets a rectangle of exactly that area, inside the ranges", async () => {
    const j = await buildFloor(TPL_FLOOR);
    expect(state.created[0].params).toEqual({ room_length_m: 12, room_width_m: 10 });
    const s = await (await estGet(get(), ctx())).json();
    expect(s.links.find((l: { estimate_id: string }) => l.estimate_id === j.estimate_id).quantity).toMatchObject({ status: "matches", measured: 120, needs_confirm: false });
    expect((await repricePost(json("POST", { link_ids: [links()[0].id] }), ctx())).status).toBe(200);
    // 1,905.60 over 120 m2: the rate follows the quantity the estimate was made for.
    expect(boqRow("1.4").unit_cost).toBe(15.88);
  });

  it("when no rectangle fits the ranges nothing is invented, the estimate keeps its default size and the screen says so with both numbers", async () => {
    const j = await buildFloor(TPL_TIGHT);
    expect(state.created[0].params).toEqual({});
    const s = await (await estGet(get(), ctx())).json();
    const q = s.links.find((l: { estimate_id: string }) => l.estimate_id === j.estimate_id).quantity;
    expect(q).toMatchObject({ status: "mismatch", measured: 4, boq_qty: 120, uom: "m2", needs_confirm: true });
    expect(q.note).toBe("This estimate is for 4 m2, the BOQ line is 120 m2. Make this estimate for 120 m2, then confirm.");
  });

  it("Price the line from this estimate is refused with a 409 until the quantity is confirmed, and nothing is changed", async () => {
    await buildFloor(TPL_TIGHT);
    const before = snapshot();
    const res = await repricePost(json("POST", { link_ids: [links()[0].id] }), ctx());
    expect(res.status).toBe(409);
    const j = await res.json();
    expect(j.code).toBe("quantity_unconfirmed");
    expect(j.error).toContain("Make this estimate for 120 m2, then confirm");
    expect(j.lines).toHaveLength(1);
    expect(snapshot()).toBe(before);
    expect(dealLine("1.4").rate).toBe(0);
  });

  it("a confirmation that is not a plain true does not count; true prices the line and the change history records who said so", async () => {
    await buildFloor(TPL_TIGHT);
    for (const bad of ["true", 1, "yes", null]) expect((await repricePost(json("POST", { link_ids: [links()[0].id], confirm_quantity: bad }), ctx())).status, String(bad)).toBe(409);
    const res = await repricePost(json("POST", { link_ids: [links()[0].id], confirm_quantity: true }), ctx());
    expect(res.status).toBe(200);
    expect((await res.json()).repriced).toHaveLength(1);
    expect(boqRow("1.4")).toMatchObject({ price_source: "estimate", unit_cost: 15.88 });
    const logged = state.changes.flatMap((c) => c.changes ?? []).find((c) => c.field.startsWith("Estimate quantity confirmed for"));
    expect(logged).toMatchObject({ from: 4, to: "120 m2" });
  });

  it("a template with nothing to read a quantity from is 'not filled in automatically' and asks too", async () => {
    await buildFloor(TPL_NONE);
    expect(state.created[0].params).toEqual({});
    const s = await (await estGet(get(), ctx())).json();
    expect(s.links[0].quantity).toMatchObject({ status: "unknown", measured: null, needs_confirm: true, note: "The quantity was not filled in automatically. Make this estimate for 120 m2, then confirm." });
    const res = await repricePost(json("POST", { link_ids: [links()[0].id] }), ctx());
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("The quantity was not filled in automatically. Make this estimate for 120 m2, then confirm.");
  });

  it("the bulk re-price meets the same rule for a waiting build-up, and a confirmed call prices it", async () => {
    await buildFloor(TPL_NONE);
    expect((await repricePost(json("POST", { all_stale: true }), ctx())).status).toBe(409);
    expect(links()[0].applied_at ?? null).toBeNull();
    expect((await repricePost(json("POST", { all_stale: true, confirm_quantity: true }), ctx())).status).toBe(200);
    expect(links()[0].applied_at).toBeTruthy();
  });

  it("an estimate the person then makes for the right quantity is accepted without being asked again", async () => {
    const j = await buildFloor(TPL_TIGHT);
    estRow(j.estimate_id).params = { room_length_m: 12, room_width_m: 0.8 };
    expect((await repricePost(json("POST", { link_ids: [links()[0].id] }), ctx())).status).toBe(409);
    // 12 x 10 = 120, and 12.1 x 10 = 121 is inside the 1 percent the rule allows; 12.5 x 10 = 125 is not.
    estRow(j.estimate_id).params = { room_length_m: 12.5, room_width_m: 10 };
    expect((await repricePost(json("POST", { link_ids: [links()[0].id] }), ctx())).status).toBe(409);
    estRow(j.estimate_id).params = { room_length_m: 12.1, room_width_m: 10 };
    expect((await repricePost(json("POST", { link_ids: [links()[0].id] }), ctx())).status).toBe(200);
  });

  it("an award never prices a build-up that has not been confirmed; it is reported, the rate stays", async () => {
    const j = await buildFloor(TPL_NONE);
    const { repriceBoqLines } = await import("@/lib/tender/estimates/server");
    const opp = state.db.rows("opportunities").find((o) => o.id === OPP)!;
    const res = await repriceBoqLines({ admin: { from: (t: string) => state.db.from(t) } as never, tenantId: T1, userId: "u1", opp: opp as never }, [boq], { markReview: true, reviewNote: "RFQ-1 was awarded" });
    expect(res.repriced).toEqual([]);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0].reason).toContain("not filled in automatically");
    expect(dealLine("1.4").rate).toBe(0);
    expect(j.estimate_id).toBeTruthy();
  });

  it("a view-only person, another deal and an id that is not a line meet the same gate as before", async () => {
    await buildFloor(TPL_TIGHT);
    state.canEdit = false;
    expect((await repricePost(json("POST", { link_ids: [links()[0].id], confirm_quantity: true }), ctx())).status).toBe(403);
    state.canEdit = true;
    expect((await repricePost(json("POST", { link_ids: [links()[0].id], confirm_quantity: true }), ctx(OPP_TWO))).status).toBe(422);
    expect(links()[0].applied_at ?? null).toBeNull();
  });
});

describe("build up this rate, refusals", () => {
  it("refuses a template that is not this workspace's, an inactive one's missing line and a line with no quantity; nothing is made", async () => {
    const b = boqRow("1.3").id;
    expect((await buildPost(json("POST", { boq_id: b, template_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb99" }), ctx())).status).toBe(404);
    expect((await buildPost(json("POST", { boq_id: "dddddddd-dddd-4ddd-8ddd-dddddddddd09", template_id: TPL }), ctx())).status).toBe(404);
    expect((await buildPost(json("POST", { boq_id: "nope", template_id: TPL }), ctx())).status).toBe(422);
    state.db.rows("opportunity_lines").find((l) => l.id === boqRow("1.4").line_id)!.qty = 0;
    expect((await buildPost(json("POST", { boq_id: boqRow("1.4").id, template_id: TPL }), ctx())).status).toBe(422);
    expect(state.created).toHaveLength(0);
    expect(links()).toEqual([]);
  });

  it("when the estimate cannot be made the answer says why and no link is left", async () => {
    state.buildError = { status: 422, error: "This template has problems and cannot be used yet." };
    const res = await buildPost(json("POST", { boq_id: boqRow("1.3").id, template_id: TPL }), ctx());
    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain("template");
    expect(links()).toEqual([]);
  });

  it("if the link cannot be saved the new estimate is taken back out", async () => {
    state.db.missing.add("tender_boq_estimate_links");
    const res = await buildPost(json("POST", { boq_id: boqRow("1.3").id, template_id: TPL }), ctx());
    expect(res.status).toBe(503);
    expect(state.db.rows("estimates").some((e) => e.id === "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee99")).toBe(false);
  });
});

describe("allocate to BOQ", () => {
  it("proposes by wording and by spreading, with shares that add up, and reads nothing from another deal", async () => {
    const m = await (await allocateGet(get(`?estimate=${EST}&mode=match&by=amount`), ctx())).json();
    expect(m.estimate.ref).toBe("EST-0007");
    expect(m.rows.map((r: { boq_id: string }) => r.boq_id)).toContain(boqRow("1.3").id);
    const hit = m.rows.find((r: { boq_id: string }) => r.boq_id === boqRow("1.3").id);
    expect(hit).toMatchObject({ output: `line:${LN_PIPE}`, share_pct: 100, output_cost: 3906 });
    const s = await (await allocateGet(get(`?estimate=${EST}&mode=spread&by=quantity&output=total`), ctx())).json();
    expect(Math.round(s.rows.reduce((t: number, r: { share_pct: number }) => t + r.share_pct, 0) * 100)).toBe(10000);
    expect(s.outputs[0]).toMatchObject({ key: "total", cost: 5006 });
    for (const e of [EST_TWO, EST_FOREIGN]) expect((await allocateGet(get(`?estimate=${e}`), ctx())).status).toBe(404);
    expect((await allocateGet(get(`?estimate=${EST}&mode=spread&output=wbs:9`), ctx())).status).toBe(422);
    expect((await allocateGet(get(), ctx())).status).toBe(422);
  });

  it("applying a spread prices every ticked line in one step and leaves the unallocated cost unlinked", async () => {
    const s = await (await allocateGet(get(`?estimate=${EST}&mode=spread&by=quantity&output=total`), ctx())).json();
    const ticked = s.rows.filter((r: { boq_id: string }) => r.boq_id !== boqRow("1.4").id);
    const items = ticked.map((r: { boq_id: string; share_pct: number }) => ({ boq_id: r.boq_id, estimate_id: EST, output: "total", basis: "total", share_pct: r.share_pct * 0.5 }));
    const res = await price(items);
    expect(res.status).toBe(200);
    expect(res.body.repriced).toHaveLength(items.length);
    expect(links().every((l) => l.estimate_id === EST)).toBe(true);
    const given = links().reduce((t, l) => t + Number(l.share_pct), 0);
    expect(given).toBeLessThanOrEqual(50.01);
    // Half the cost is still free: the estimate's own state says so.
    const next = await (await allocateGet(get(`?estimate=${EST}&mode=spread&by=quantity&output=total`), ctx())).json();
    expect(next.existing).toHaveLength(items.length);
  });
});

describe("missing costs", () => {
  it("lists the estimate lines with no cost or an old one, as RFQ starting lines that carry only wording, unit and quantity", async () => {
    state.db.rows("estimate_lines").push({ id: "66666666-6666-4666-8666-666666666666", tenant_id: T1, estimate_id: EST, sort_order: 9, code: "valve", description: "Gate valve DN100", uom: "no", qty: 4, waste_pct: 0, unit_cost: null, cost_total: null, component: "materials", product_id: null, source: "manual", wbs_code: "1.2", custom_data: null, updated_at: "2026-10-26T08:00:00.000Z" });
    const m = await (await missingGet(get(), ctx())).json();
    expect(m.rfq_enabled).toBe(true);
    expect(m.valid_days).toBe(180);
    expect(m.estimates).toHaveLength(1);
    expect(m.estimates[0]).toMatchObject({ id: EST, count: 1, origin_label: "Estimate EST-0007 (Tender OPP-2)" });
    expect(m.estimates[0].lines[0]).toMatchObject({ source_line_id: "66666666-6666-4666-8666-666666666666", description: "Gate valve DN100", uom: "no", qty: 4, hint: "no cost yet" });
    expect(JSON.stringify(m.estimates[0].lines)).not.toMatch(/cost_total|unit_cost|3906|5006/);
  });

  it("uses the workspace's price validity", async () => {
    const line = state.db.rows("estimate_lines").find((l) => l.id === LN_SMALL)!;
    line.updated_at = "2026-08-01T00:00:00.000Z";
    expect((await (await missingGet(get(), ctx())).json()).estimates).toEqual([]);
    state.db.rows("tenants").find((t) => t.id === T1)!.config = { rfq: { price_valid_days: 60 } };
    const m = await (await missingGet(get(), ctx())).json();
    expect(m.valid_days).toBe(60);
    expect(m.estimates.map((e: { id: string }) => e.id)).toEqual([EST_SMALL]);
  });

  it("a quoted estimate is locked, so it has nothing to raise", async () => {
    state.db.rows("estimate_lines").find((l) => l.id === LN_SMALL)!.unit_cost = null;
    state.db.rows("estimate_lines").find((l) => l.id === LN_SMALL)!.cost_total = null;
    expect((await (await missingGet(get(), ctx())).json()).estimates).toHaveLength(1);
    estRow(EST_SMALL).standard_quote_id = "99999999-9999-4999-8999-999999999999";
    expect((await (await missingGet(get(), ctx())).json()).estimates).toHaveLength(0);
  });
});

// Rehearsal of the tender flow on a 43-line BOQ, 2026-11-26.
describe("rehearsal fixes", () => {
  const TPL_PLANT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb21";
  const EST_PLANT = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee21";
  const plantLine = (n: number, wbs: string, group: string, cost: number) => ({
    id: `7777777${n}-7777-4777-8777-777777777777`, tenant_id: T1, estimate_id: EST_PLANT, sort_order: n, code: `p${n}`, description: `Plant part ${n}`, uom: "m3", qty: 10, waste_pct: 0,
    unit_cost: cost / 10, cost_total: cost, component: "materials", product_id: null, source: "rule", wbs_code: wbs, custom_data: { group }, updated_at: "2026-10-20T08:00:00.000Z",
  });
  const plantWaiting = () => {
    state.db.rows("estimate_templates").push({ id: TPL_PLANT, tenant_id: T1, name: "Plant civil package", description: null, is_active: true, inputs: [{ key: "excavation_m3", label: "Excavation", type: "number", unit: "m³", min: 1, max: 1000000, default: 500 }] });
    state.db.rows("estimates").push({ id: EST_PLANT, tenant_id: T1, opportunity_id: OPP, ref: "EST-0021", name: "Plant", status: "draft", template_id: TPL_PLANT, params: {}, margin_pct: 0, totals: { cost_total: 6000, price: 6000 }, standard_quote_id: null, created_at: "2026-10-20T08:00:00.000Z", updated_at: "2026-10-20T08:00:00.000Z" });
    state.db.rows("estimate_lines").push(plantLine(1, "1.1", "Earthworks", 1000), plantLine(2, "2.1", "Concrete", 4000), plantLine(3, "3.1", "Testing", 1000));
    links().push({ id: "99999999-9999-4999-8999-999999999931", tenant_id: T1, opportunity_id: OPP, boq_line_id: boqRow("1.3").id, estimate_id: EST_PLANT, output: "total", basis: "total", share_pct: 100, applied_cost: null, applied_at: null, estimate_updated_at: null, needs_review: false, review_note: null });
  };

  describe("defect 1: an estimate that prices several parts is not applied whole to one line", () => {
    it("the state says so, and a re-price of the waiting link is a 409 that changes nothing", async () => {
      plantWaiting();
      const s = await (await estGet(get(), ctx())).json();
      expect(s.links[0]).toMatchObject({ estimate_id: EST_PLANT, waiting: true, several_parts: true });
      const before = snapshot();
      const res = await repricePost(json("POST", { link_ids: ["99999999-9999-4999-8999-999999999931"], confirm_quantity: true }), ctx());
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "several_parts", error: "This estimate prices several parts: pick the part that prices this line." });
      expect(snapshot()).toBe(before);
    });

    it("the bulk re-price skips it and says why, and prices the rest", async () => {
      plantWaiting();
      const only = await repricePost(json("POST", { all_stale: true, confirm_quantity: true }), ctx());
      expect(only.status).toBe(409);
      expect(dealLine("1.3").rate).toBe(0);
      await price([link("1.2", { estimate_id: EST_SMALL })]);
      edit(EST_SMALL, 600);
      const mixed = await (await repricePost(json("POST", { all_stale: true, confirm_quantity: true }), ctx())).json();
      expect(mixed.repriced).toHaveLength(1);
      expect(mixed.failed.some((f: { reason: string }) => f.reason.includes("several parts"))).toBe(true);
      expect(dealLine("1.3").rate).toBe(0);
    });

    it("picking a part prices the line from that part and removes the waiting link of the same estimate", async () => {
      plantWaiting();
      const r = await price([link("1.3", { estimate_id: EST_PLANT, output: "wbs:2" })], { markup_pct: 0 });
      expect(r.status).toBe(200);
      expect(r.body.replaced).toBe(1);
      expect(links()).toHaveLength(1);
      expect(links()[0]).toMatchObject({ output: "wbs:2", estimate_id: EST_PLANT });
      expect(boqRow("1.3").unit_cost).toBe(33.3333);
    });

    it("a build-up whose template names the quantity input still offers Apply: the state does not call it several parts", async () => {
      const j = await (await buildPost(json("POST", { boq_id: boqRow("1.3").id, template_id: TPL }), ctx())).json();
      state.db.rows("estimate_lines").push({ ...plantLine(1, "1.1", "A", 1000), estimate_id: j.estimate_id, id: "88888888-8888-4888-8888-888888888881" }, { ...plantLine(2, "2.1", "B", 2000), estimate_id: j.estimate_id, id: "88888888-8888-4888-8888-888888888882" });
      const s = await (await estGet(get(), ctx())).json();
      expect(s.links.find((l: { estimate_id: string }) => l.estimate_id === j.estimate_id)).toMatchObject({ waiting: true, several_parts: false });
    });
  });

  const edit = (estimateId: string, cost: number) => {
    const row = state.db.rows("estimate_lines").find((l) => l.estimate_id === estimateId)!;
    row.cost_total = cost; row.unit_cost = cost / Number(row.qty || 1);
    estRow(estimateId).updated_at = "2026-10-26T09:00:00.000Z";
  };

  describe("defect 2: a part picked for a line replaces what the same estimate gave it", () => {
    it("whole estimate, then a part: one link, the part's cost, nothing added on top", async () => {
      await price([link("1.3")], { markup_pct: 0 });
      expect(boqRow("1.3").unit_cost).toBe(41.7167);
      const r = await price([link("1.3", { output: "wbs:2" })], { markup_pct: 0 });
      expect(r.body.replaced).toBe(1);
      expect(links()).toHaveLength(1);
      expect(links()[0].output).toBe("wbs:2");
      expect(boqRow("1.3").unit_cost).toBe(9.1667);
      expect(dealLine("1.3").rate).toBe(9.17);
    });

    it("the replacement is written to the change history, once, with the line and what was replaced", async () => {
      await price([link("1.3")]);
      state.changes = [];
      await price([link("1.3", { output: "wbs:2" })]);
      const entry = state.changes.flatMap((c) => c.changes ?? []).find((x) => String(x.field).startsWith("BOQ estimate link"));
      expect(entry).toMatchObject({ from: "EST-0007 · whole estimate", to: "replaced by the part picked" });
      expect(String(entry!.field)).toContain("1.3");
    });

    it("another estimate adds to the line, and the share of each is its own", async () => {
      await price([link("1.3", { share_pct: 50 })], { markup_pct: 0 });
      await price([link("1.3", { estimate_id: EST_SMALL })], { markup_pct: 0 });
      expect(links()).toHaveLength(2);
      expect(boqRow("1.3").unit_cost).toBe(23.3583);
      const s = await (await estGet(get(), ctx())).json();
      expect(new Set(s.links.map((l: { estimate_id: string }) => l.estimate_id)).size).toBe(2);
    });

    it("replacing frees the share: the old link no longer counts against the 100 percent of its part", async () => {
      await price([link("1.3", { share_pct: 80 })]);
      expect((await price([link("1.4", { share_pct: 40 })])).status).toBe(409);
      expect((await price([link("1.3", { share_pct: 50 })])).status).toBe(200);
      expect((await price([link("1.4", { share_pct: 40 })])).status).toBe(200);
    });

    it("a replacement that cannot be priced changes nothing, the old link stays", async () => {
      await price([link("1.3")]);
      const before = snapshot();
      const bad = await price([link("1.3", { output: "wbs:9" })]);
      expect(bad.status).toBe(422);
      expect(snapshot()).toBe(before);
    });

    it("another line's link to the same estimate is not touched", async () => {
      await price([link("1.3", { share_pct: 30 }), link("1.4", { share_pct: 30 })]);
      await price([link("1.3", { output: "wbs:2" })]);
      expect(links().filter((l) => l.boq_line_id === boqRow("1.4").id)).toHaveLength(1);
    });

    it("unlinking an estimate that was replaced or added removes only that link, re-prices from the others, and is written to the history", async () => {
      await price([link("1.3", { share_pct: 50 })], { markup_pct: 0 });
      await price([link("1.3", { estimate_id: EST_SMALL })], { markup_pct: 0 });
      const small = links().find((l) => l.estimate_id === EST_SMALL)!;
      state.changes = [];
      const res = await linkDelete(json("DELETE", {}), ctx(OPP, { linkId: small.id as string }));
      expect(res.status).toBe(200);
      expect(links()).toHaveLength(1);
      expect(boqRow("1.3").unit_cost).toBe(20.8583);
      expect(state.changes.some((c) => c.objectType === "opportunity_tenders" && c.changes?.some((x) => x.field === "BOQ estimate link"))).toBe(true);
    });

    it("a foreign estimate's link is a 404 and nothing is removed", async () => {
      await price([link("1.3")]);
      state.tenantId = T2; state.features = { pipeline: true, gcc_tender: true };
      const res = await linkDelete(json("DELETE", {}), ctx(OPP_OTHER, { linkId: links()[0].id as string }));
      expect(res.status).toBe(404);
      expect(links()).toHaveLength(1);
    });
  });

  describe("defect 3: Apply and Price from estimate use the same markup", () => {
    it("the workspace default (15 percent) when nothing else is set, for a re-price as for a pick", async () => {
      const a = await price([link("1.3")]);
      expect(a.status).toBe(200);
      expect(boqRow("1.3").markup_pct).toBe(15);
      expect(dealLine("1.3").rate).toBe(47.97);
    });

    it("the workspace's own default when it set one, and a row's own markup wins over it", async () => {
      state.db.rows("tenants").find((t) => t.id === T1)!.config = { tender: { default_markup_pct: 22 } };
      await price([link("1.3")]);
      expect(boqRow("1.3").markup_pct).toBe(22);
      boqRow("1.3").markup_pct = 8;
      edit(EST, 7000);
      await repricePost(json("POST", { all_stale: true }), ctx());
      expect(boqRow("1.3").markup_pct).toBe(8);
    });
  });

  describe("defect 4: the quantity is declared by the template, and the banner goes once the person has set it", () => {
    it("a template that declares the BOQ unit gets the line's quantity in the declared input, even beside other inputs in that unit", async () => {
      const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb22";
      state.db.rows("estimate_templates").push({ id, tenant_id: T1, name: "Excavation", description: null, is_active: true, inputs: [
        { key: "exc_m3", label: "Volume to excavate", type: "number", unit: "m³", min: 0.1, max: 1000000, default: 500, boq_units: ["m3"] },
        { key: "backfill_m3", label: "Volume put back", type: "number", unit: "m³", min: 0, max: 1000000, default: 350 },
      ] });
      boqRow("1.3").file_uom = "m3";
      dealLine("1.3").qty = 62400; dealLine("1.3").uom = "m3";
      const j = await (await buildPost(json("POST", { boq_id: boqRow("1.3").id, template_id: id }), ctx())).json();
      expect(state.created[0].params).toEqual({ exc_m3: 62400 });
      const s = await (await estGet(get(), ctx())).json();
      expect(s.links.find((l: { estimate_id: string }) => l.estimate_id === j.estimate_id).quantity).toMatchObject({ status: "matches", measured: 62400, needs_confirm: false, note: null });
    });

    it("with nothing to read the banner shows, and goes once a number was changed from its default; the confirmation is still asked", async () => {
      plantWaiting();
      const q = async () => (await (await estGet(get(), ctx())).json()).links[0].quantity;
      expect(await q()).toMatchObject({ status: "unknown", needs_confirm: true });
      expect((await q()).note).toContain("not filled in automatically");
      estRow(EST_PLANT).params = { excavation_m3: 62400 };
      const after = await q();
      expect(after).toMatchObject({ status: "unknown", needs_confirm: true, note: null });
    });
  });

  describe("defect 5: the template offered and the concrete grade", () => {
    it("the Estimates tab hands the picker each template's trade, keywords and inputs so the line can pick one", async () => {
      state.db.rows("estimate_templates").find((t) => t.id === TPL)!.keywords = ["pipe", "hdpe"];
      state.db.rows("estimate_templates").find((t) => t.id === TPL)!.trade = "pipework";
      const j = await (await tabGet(get(), ctx())).json();
      const t = j.templates.find((x: { id: string }) => x.id === TPL);
      expect(t).toMatchObject({ name: "Pipe run", trade: "pipework", keywords: ["pipe", "hdpe"] });
      expect(t.inputs[0]).toMatchObject({ key: "length_m", unit: "m" });
    });

    it("a grade named in the line is chosen in the estimate's grade choice", async () => {
      const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb23";
      state.db.rows("estimate_templates").push({ id, tenant_id: T1, name: "Reinforced concrete", description: null, is_active: true, inputs: [
        { key: "concrete_m3", label: "Concrete", type: "number", unit: "m³", min: 0.1, max: 1000000, default: 100, boq_units: ["m3"] },
        { key: "concrete_grade", label: "Grade", type: "select", default: "c30", options: [{ key: "c25", label: "C25", value: 25 }, { key: "c30", label: "C30", value: 30 }, { key: "c35", label: "C35", value: 35 }] },
      ] });
      dealLine("1.3").description = "Reinforced concrete C35 in raft foundations";
      boqRow("1.3").file_uom = "m3"; dealLine("1.3").uom = "m3";
      await buildPost(json("POST", { boq_id: boqRow("1.3").id, template_id: id }), ctx());
      expect(state.created[0].params).toEqual({ concrete_m3: 120, concrete_grade: "c35" });
    });
  });

  describe("defect 6: the state carries what the BOQ list needs to say Re-price", () => {
    it("a link whose estimate changed is stale and not waiting, so the row shows the chip", async () => {
      await price([link("1.3")]);
      edit(EST, 7000);
      const s = await (await estGet(get(), ctx())).json();
      expect(s.links[0]).toMatchObject({ boq_id: boqRow("1.3").id, stale: true, waiting: false, broken: false });
    });
  });
});

describe("a closed tender: no estimate is applied, replaced, unlinked or re-priced", () => {
  it.each(["won", "lost", "dropped"])("%s: 409 with the reason, and nothing is written", async (outcome) => {
    await price([link("1.3")]);
    const id = links()[0].id as string;
    Object.assign(state.db.rows("opportunities").find((o) => o.id === OPP)!, { outcome, stage: "awarded" });
    const before = snapshot();
    const answers = [
      await estPost(json("POST", { items: [link("1.2", { estimate_id: EST_SMALL })] }), ctx()),
      await linkDelete(json("DELETE", {}), ctx(OPP, { linkId: id })),
      await repricePost(json("POST", { link_ids: [id] }), ctx()),
      await pricePost(json("POST", { all: true, markup_pct: 10 }), ctx()),
    ];
    for (const res of answers) {
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe(`The tender is ${outcome}, so its prices cannot be changed. Reopen the deal to change them.`);
    }
    expect(snapshot()).toBe(before);
  });
});

describe("2026-11-29: a template that prices several parts", () => {
  const TPL_WW = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb07";
  const EST_WW = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee07";
  const WW = WASTEWATER_PLANT_STARTER;
  /** Row 1.4 of the uploaded BOQ becomes the demo line. */
  const demoLine = (description: string, uom: string, qty: number) => {
    const b = boqRow("1.4");
    b.file_description = description; b.file_uom = uom; b.file_qty = qty;
    const l = dealLine("1.4");
    l.description = description; l.uom = uom; l.qty = qty;
    return b.id as string;
  };
  const seedEstimate = (params: Record<string, unknown> = {}) => {
    const r = computePricedFromCatalogue({ geometry: WW.geometry, inputs: WW.inputs, rates: WW.rates, rules: WW.rules }, params, starterCatalogue());
    state.db.rows("estimates").push({ id: EST_WW, tenant_id: T1, opportunity_id: OPP, ref: "EST-0005", name: "Plant civil", status: "draft", template_id: TPL_WW, params: r.params, margin_pct: 0, totals: { cost_total: r.summary.cost_total, price: r.summary.cost_total }, standard_quote_id: null, created_at: "2026-10-22T08:00:00.000Z", updated_at: "2026-10-22T08:00:00.000Z" });
    r.lines.forEach((l, i) => state.db.rows("estimate_lines").push({
      id: `77777777-7777-4777-8777-${String(i + 1).padStart(12, "0")}`, tenant_id: T1, estimate_id: EST_WW, sort_order: l.sort_order, code: l.code, description: l.description, uom: l.uom, qty: l.qty, waste_pct: l.waste_pct,
      unit_cost: l.unit_cost, cost_total: l.cost_total, component: l.component, product_id: null, source: "rule", wbs_code: l.wbs_code, custom_data: { group: l.group }, updated_at: "2026-10-22T08:00:00.000Z",
    }));
    return r;
  };
  beforeEach(() => {
    state.db.rows("estimate_templates").push({ id: TPL_WW, tenant_id: T1, name: "Civil package", description: "x", is_active: true, inputs: WW.inputs, rates: WW.rates, rules: WW.rules });
  });

  it("Build up this rate fills the part the line belongs to from the BOQ line, at margin 0, and says what it filled", async () => {
    const id = demoLine("Soil replacement", "M3", 2500);
    const res = await buildPost(json("POST", { boq_id: id, template_id: TPL_WW, margin_pct: 20 }), ctx());
    expect(res.status).toBe(201);
    const j = await res.json();
    expect(state.created[0]).toMatchObject({ template_id: TPL_WW, opportunity_id: OPP, margin_pct: 0 });
    expect(state.created[0].params).toEqual({ repl_area_m2: 2500, backfill_m3: 0, import_fill_m3: 0 });
    expect(j.filled).toContain("Poor soil to replace, plan area 2,500");
    expect(j.filled).toContain("Imported fill for backfill 0");
    // The link still waits: the whole of a several-part estimate is never one line's cost.
    expect(links()[0].applied_at ?? null).toBeNull();
  });

  it("HDPE membrane and the tank test fill their own part; a line that reads like no part fills nothing and keeps the warning", async () => {
    await buildPost(json("POST", { boq_id: demoLine("HDPE membrane 2.0 mm", "M2", 4000), template_id: TPL_WW }), ctx());
    expect(state.created[0].params).toEqual({ hdpe_area_m2: 4000, hdpe_thk: "t20" });
    state.db.tables.tender_boq_estimate_links = [];
    await buildPost(json("POST", { boq_id: demoLine("Water-tightness test, tanks", "EA", 8), template_id: TPL_WW }), ctx());
    expect(state.created[1].params).toEqual({ tanks_n: 8 });
    state.db.tables.tender_boq_estimate_links = [];
    const j = await (await buildPost(json("POST", { boq_id: demoLine("Mobilisation", "lot", 1), template_id: TPL_WW }), ctx())).json();
    expect(state.created[2].params).toEqual({});
    expect(j.filled ?? null).toBeNull();
  });

  it("the estimate page says what was filled while it still holds, names the suggested part, and says so when nothing was filled", async () => {
    const id = demoLine("Soil replacement", "M3", 2500);
    seedEstimate({ repl_area_m2: 2500, backfill_m3: 0, import_fill_m3: 0 });
    links().push({ id: "99999999-9999-4999-8999-000000000001", tenant_id: T1, opportunity_id: OPP, boq_line_id: id, estimate_id: EST_WW, output: "total", basis: "total", share_pct: 100, applied_cost: null, applied_at: null, estimate_updated_at: null, needs_review: false, review_note: null });
    const admin = { from: (t: string) => state.db.from(t) } as never;
    const read = async () => (await estimateTenderContext(admin, T1, state.features, {}, { id: EST_WW, ref: "EST-0005", standard_quote_id: null, opportunity_id: OPP }))!.links[0];
    const first = await read();
    expect(first).toMatchObject({ waiting: true, several_parts: true, unit_cost: null });
    expect(first.filled).toContain("Poor soil to replace, plan area 2,500");
    expect(first.suggested_part).toBe("2 · 31 23 23 Soil replacement and fill");
    // The person changes a filled value: the line no longer claims it.
    estRow(EST_WW).params = { ...(estRow(EST_WW).params as object), backfill_m3: 900 };
    expect((await read()).filled ?? null).toBeNull();
    // So does a changed depth: the area is still 2,500 m2 but the part is no longer 2,500 m3.
    estRow(EST_WW).params = { ...(estRow(EST_WW).params as object), backfill_m3: 0, repl_depth_m: 2 };
    expect((await read()).filled ?? null).toBeNull();
    estRow(EST_WW).params = { ...(estRow(EST_WW).params as object), repl_depth_m: 1 };
    expect((await read()).filled).toContain("Poor soil to replace");
  });

  it("Price from estimate lists the suggested part first, marked, and applies nothing until it is clicked", async () => {
    const id = demoLine("Soil replacement", "M3", 2500);
    seedEstimate();
    const res = await estGet(get(`?estimate=${EST_WW}&boq=${id}`), ctx());
    const j = await res.json();
    expect(j.outputs[0]).toMatchObject({ kind: "wbs", suggested: true });
    expect(j.outputs[0].label).toContain("Soil replacement and fill");
    expect(j.outputs.filter((o: { suggested?: boolean }) => o.suggested)).toHaveLength(1);
    expect(j.outputs.some((o: { label: string }) => /overhead/i.test(o.label))).toBe(false);
    expect(links()).toHaveLength(0);
    expect(dealLine("1.4").rate).toBe(0);
  });

  it("the whole of a several-part estimate cannot be applied to one line, by the picker or by a direct call; its part can", async () => {
    const id = demoLine("Soil replacement", "M3", 2500);
    seedEstimate({ backfill_m3: 0, import_fill_m3: 0 });
    const before = snapshot();
    const whole = await price([{ boq_id: id, estimate_id: EST_WW, output: "total", basis: "total", share_pct: 100 }]);
    expect(whole.status).toBe(409);
    expect(whole.body.code).toBe("several_parts");
    expect(snapshot()).toBe(before);

    const part = await price([{ boq_id: id, estimate_id: EST_WW, output: "wbs:2", basis: "total", share_pct: 100 }], { markup_pct: 15 });
    expect(part.status).toBe(200);
    // 171,000 of soil replacement plus its 17,100 of the overhead, over 2,500 m3; 15 percent markup on the BOQ line.
    expect(boqRow("1.4")).toMatchObject({ price_source: "estimate", unit_cost: 75.24, markup_pct: 15 });
    expect(dealLine("1.4").rate).toBe(86.53);
    expect(dealLine("1.4").amount).toBe(216325);
  });

  it("the overhead group cannot price a line", async () => {
    const id = demoLine("Soil replacement", "M3", 2500);
    seedEstimate();
    const r = await price([{ boq_id: id, estimate_id: EST_WW, output: "wbs:12", basis: "total", share_pct: 100 }]);
    expect(r.status).toBe(422);
    expect(r.body.error).toContain("Overhead is already shared");
    expect(links()).toHaveLength(0);
  });
});

describe("2026-11-29: the whole chain, with the real save: save an applied estimate, the BOQ line says re-price, re-price takes the new cost", () => {
  const TPL_CIV = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb08";
  const EST_CIV = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee08";
  const save = async (body: Record<string, unknown>) => (await estimatePatch(json("PATCH", body), { params: Promise.resolve({ id: EST_CIV }) })).status;
  const tick = () => new Promise((r) => setTimeout(r, 15));
  const linkState = async () => (await (await estGet(get(), ctx())).json()).links.find((l: { estimate_id: string }) => l.estimate_id === EST_CIV);

  beforeEach(async () => {
    state.db.rows("estimate_templates").push({
      id: TPL_CIV, tenant_id: T1, name: "Dig and fill", description: "x", version: 1, is_active: true, quote_granularity: "group",
      inputs: [
        { key: "dig_m3", label: "Volume to dig", type: "number", unit: "m3", default: 100, min: 0, max: 100000 },
        { key: "soil", label: "Soil", type: "select", default: "sand", options: [{ key: "sand", label: "Sand", value: 1 }, { key: "rock", label: "Rock", value: 2.5 }] },
        { key: "fill_m3", label: "Volume to fill", type: "number", unit: "m3", default: 50, min: 0, max: 100000 },
      ],
      rates: [{ key: "dig_rate", label: "Dig", unit: "per m3", value: 10 }, { key: "fill_rate", label: "Fill", unit: "per m3", value: 20 }, { key: "ovh", label: "Overhead", unit: "fraction", value: 0.1 }],
      rules: [
        { code: "dig", group: "Excavation", description: "Digging", uom: "m3", qty: "dig_m3 * soil", component: "other", cost: { kind: "rate", rate: "dig_rate" } },
        { code: "fil", group: "Backfill", description: "Filling", uom: "m3", qty: "fill_m3", component: "other", cost: { kind: "rate", rate: "fill_rate" } },
        { code: "ovh", group: "Overhead", description: "Overhead", uom: "cost", qty: "sub_excavation + sub_backfill", component: "overhead", cost: { kind: "rate", rate: "ovh" } },
      ],
    });
    state.db.rows("estimates").push({ id: EST_CIV, tenant_id: T1, opportunity_id: OPP, ref: "EST-0010", name: "Dig", status: "draft", template_id: TPL_CIV, template_version: 1, params: {}, margin_pct: 0, totals: null, standard_quote_id: null, account_id: null, contact_id: null, currency: null, created_at: "2026-10-22T08:00:00.000Z", updated_at: "2026-10-22T08:00:00.000Z" });
    // The first real save computes the lines: 100 m3 of sand at 10 = 1,000; 50 m3 of fill at 20 = 1,000; overhead 10 percent = 200.
    expect(await save({ params: { dig_m3: 100, soil: "sand", fill_m3: 50 } })).toBe(200);
  });

  it("the saved estimate is 2,200 at margin 0, and its Excavation part is 1,100 with its share of the overhead", async () => {
    expect(estRow(EST_CIV)).toMatchObject({ margin_pct: 0 });
    expect((estRow(EST_CIV).totals as { cost_total: number; price: number })).toMatchObject({ cost_total: 2200, price: 2200 });
    const j = await (await estGet(get(`?estimate=${EST_CIV}&boq=${boqRow("1.3").id}`), ctx())).json();
    const outs = j.outputs as { key: string; kind: string; cost: number }[];
    expect(outs.find((o) => o.key === "total")!.cost).toBe(2200);
    expect(outs.filter((o) => o.kind === "wbs").map((o) => o.cost)).toEqual([1100, 1100]);
  });

  it("changing the soil to rock and SAVING marks the applied line; re-price takes the new cost with its overhead and clears the mark", async () => {
    const applied = await price([{ boq_id: boqRow("1.3").id, estimate_id: EST_CIV, output: "wbs:1", basis: "total", share_pct: 100 }], { markup_pct: 15 });
    expect(applied.status).toBe(200);
    // 1,100 over 120 m.
    expect(boqRow("1.3").unit_cost).toBe(9.1667);
    expect(dealLine("1.3").rate).toBe(10.54);
    expect(await linkState()).toMatchObject({ waiting: false, stale: false });

    await tick();
    expect(await save({ params: { dig_m3: 100, soil: "rock", fill_m3: 50 }, margin_pct: 0 })).toBe(200);
    // Nothing is re-priced by itself, and the line now says so.
    expect(dealLine("1.3").rate).toBe(10.54);
    expect(await linkState()).toMatchObject({ stale: true });
    expect((await (await tabGet(get(), ctx())).json()).estimates.find((e: { id: string }) => e.id === EST_CIV).stale_links).toBe(1);

    const r = await (await repricePost(json("POST", { link_ids: [(await linkState()).id] }), ctx())).json();
    expect(r.repriced).toHaveLength(1);
    // Rock: 250 m3 at 10 = 2,500; overhead 350 on 3,500, so 250 of it is the Excavation part's: 2,750 over 120 m.
    expect(boqRow("1.3").unit_cost).toBe(22.9167);
    expect(dealLine("1.3").rate).toBe(26.35);
    expect(await linkState()).toMatchObject({ stale: false });
  });

  it("an edit that is NOT saved changes nothing on the BOQ: no mark, no new cost (what the practice run most likely saw)", async () => {
    await price([{ boq_id: boqRow("1.3").id, estimate_id: EST_CIV, output: "wbs:1", basis: "total", share_pct: 100 }]);
    await tick();
    // The person looks at rock on the estimate page (a live preview) and leaves without Save changes: no request reaches the server.
    expect(await linkState()).toMatchObject({ stale: false });
    expect((await repricePost(json("POST", { all_stale: true }), ctx())).status).toBe(422);
  });

  it("a line applied before parts carried overhead keeps its rate until a person re-prices it; it is marked, never changed by itself", async () => {
    await price([{ boq_id: boqRow("1.3").id, estimate_id: EST_CIV, output: "wbs:1", basis: "total", share_pct: 100 }], { markup_pct: 15 });
    // As it was stored before: 1,000 over 120 m, no overhead.
    const l = links().find((x) => x.estimate_id === EST_CIV)!;
    l.applied_cost = 8.3333;
    boqRow("1.3").unit_cost = 8.3333;
    dealLine("1.3").rate = 9.58;
    expect(await linkState()).toMatchObject({ stale: true });
    expect(dealLine("1.3").rate).toBe(9.58);
    await repricePost(json("POST", { all_stale: true }), ctx());
    expect(boqRow("1.3").unit_cost).toBe(9.1667);
    expect(dealLine("1.3").rate).toBe(10.54);
  });
});
