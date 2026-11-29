import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDb } from "@/lib/inbox/testing/memoryDb";
import { messyWorkbook } from "@/lib/tender/boq/testing/workbooks";

// Rate worksheet (docs/design/rate-worksheet.md) against the real routes and an in-memory database. The questions are the ones that
// matter for money and for another workspace: with the flag off nothing answers and nothing is read; every id is looked up in the
// caller's workspace and deal; the figures stored and applied are exact and are the figures the screen's own rule gives; a saved change
// flags the line and re-prices only on purpose; a closed tender is never re-priced.

const state = vi.hoisted(() => ({
  db: null as unknown as MemoryDb,
  tenantId: "t1",
  features: {} as Record<string, boolean>,
  owned: {} as Record<string, boolean>,
  user: { id: "u1", email: "me@t1.test" },
  canEdit: true,
  canCreate: true,
  seq: 0,
  changes: [] as { objectType: string; action: string; changes?: { field: string; from: unknown; to: unknown }[] }[],
}));

const T1 = "t1";
const T2 = "t2";
const OPP = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const OPP_STD = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const OPP_OTHER = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";
const OPP_TWO = "cccccccc-cccc-4ccc-8ccc-ccccccccccc4";
const EST_TPL = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01";
const EST_FOREIGN = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee03";
const P_LINER = "dddddddd-dddd-4ddd-8ddd-dddddddddd01";
const P_FOREIGN = "dddddddd-dddd-4ddd-8ddd-dddddddddd02";
const FOREIGN_BOQ = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99";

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
  canViewWorkcenter: () => true,
  canEditWorkcenter: () => state.canEdit,
  canCreateWorkcenter: () => state.canCreate,
  canDeleteWorkcenter: () => true,
}));
vi.mock("@/lib/objectFeatures", async (orig) => ({ ...(await orig<typeof import("@/lib/objectFeatures")>()), tenantOwnsObject: async (_t: string, o: string) => !!state.owned[o] }));
vi.mock("@/lib/tenantClock", () => ({ tenantToday: async () => "2026-11-29", tenantTimezone: async () => "Asia/Riyadh" }));
vi.mock("@/lib/changeLog", () => ({
  diffForLog: () => [], diffLineItems: () => [],
  logChange: async (_c: unknown, p: (typeof state.changes)[number]) => { state.changes.push(p); },
}));
vi.mock("@/lib/masterRef", () => ({
  insertWithMasterRef: async (admin: { from: (t: string) => { insert: (r: Record<string, unknown>) => { select: (s: string) => { single: () => Promise<unknown> } } } }, table: string, _tid: string, record: Record<string, unknown>, select: string) => {
    const ref = `EST-${String(++state.seq).padStart(4, "0")}`;
    const at = `2026-11-29T10:00:${String(state.seq).padStart(2, "0")}.000Z`;
    return admin.from(table).insert({ ...record, id: `eeeeeeee-eeee-4eee-8eee-${String(100 + state.seq).padStart(12, "0")}`, ref, created_at: at, updated_at: at }).select(select).single();
  },
}));

import { NextRequest } from "next/server";
import { POST as boqPost } from "./[id]/boq/route";
import { GET as wsGet, PUT as wsPut } from "./[id]/tender/rate-worksheet/[boqId]/route";
import { POST as wsApply } from "./[id]/tender/rate-worksheet/[boqId]/apply/route";
import { GET as wsList } from "./[id]/tender/rate-worksheet/route";
import { GET as wsLibrary } from "./[id]/tender/rate-worksheet/library/route";
import { GET as linksGet, POST as linksPost } from "./[id]/tender/estimates/links/route";
import { POST as repricePost } from "./[id]/tender/estimates/reprice/route";
import { summarise, type WsRow } from "@/lib/tender/rateWorksheet/rules";
import type { WorksheetState } from "@/lib/tender/rateWorksheet/server";

const url = (q = "") => new URL(`http://internal.invalid/x${q}`);
const ctx = (boqId: string, id = OPP) => ({ params: Promise.resolve({ id, boqId }) });
const get = (q = "") => new NextRequest(url(q), { method: "GET" });
const json = (method: string, body: unknown) => new NextRequest(url(), { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const upload = (buf: Buffer) => {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(buf)], "client boq.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  return new NextRequest(url(), { method: "POST", body: form });
};

const boqRow = (item: string) => state.db.rows("tender_boq_lines").find((b) => b.opportunity_id === OPP && b.item_no === item)!;
const boqId = (item: string) => boqRow(item).id as string;
const dealLine = (item: string) => state.db.rows("opportunity_lines").find((l) => l.id === boqRow(item).line_id)!;
const links = () => state.db.rows("tender_boq_estimate_links");
const sheets = () => state.db.rows("estimates").filter((e) => e.tenant_id === T1 && !!(e.custom_data as { rate_worksheet?: unknown } | null)?.rate_worksheet);
const linesOf = (estimateId: unknown) => state.db.rows("estimate_lines").filter((l) => l.estimate_id === estimateId).sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
const snapshot = () => JSON.stringify([state.db.rows("opportunity_lines"), state.db.rows("tender_boq_lines"), links(), state.db.rows("estimates"), state.db.rows("estimate_lines")]);

const row = (group: WsRow["group"], description: string, uom: string, qty_per_unit: number, rate: number, waste_pct = 0, product_id: string | null = null): WsRow => ({ group, description, uom, qty_per_unit, waste_pct, rate, product_id });
const C1005: WsRow[] = [
  row("materials", "HDPE liner 2.0 mm, delivered", "M2", 1, 22, 8),
  row("materials", "Welding rod", "kg", 0.02, 18),
  row("labour", "Liner crew", "hour", 0.12, 24),
  row("equipment", "Wedge welding machine", "hour", 0.05, 30),
  row("equipment", "Loader with operator", "hour", 0.01, 90),
  row("subcontract", "Seam testing, third party", "M2", 1, 1.2),
];

async function save(item: string, body: Record<string, unknown>, id = OPP) {
  const res = await wsPut(json("PUT", body), ctx(boqId(item), id));
  return { status: res.status, body: (await res.json()) as WorksheetState & { error?: string } };
}
async function apply(item: string, id = OPP) {
  const res = await wsApply(json("POST", {}), ctx(boqId(item), id));
  return { status: res.status, body: (await res.json()) as { error?: string; cost?: number; rate?: number; state?: WorksheetState } };
}
async function read(item: string) {
  const res = await wsGet(get(), ctx(boqId(item)));
  return { status: res.status, body: (await res.json()) as WorksheetState & { error?: string } };
}

beforeEach(async () => {
  state.db = new MemoryDb({
    tenants: [{ id: T1, config: { currency: "SAR" } }, { id: T2, config: {} }],
    opportunities: [
      { id: OPP_STD, tenant_id: T1, ref: "OPP-1", title: "Standard deal", account_id: "acc", stage: "qualify", outcome: "open", owner_id: "u1", team: [], amount: 0 },
      { id: OPP, tenant_id: T1, ref: "OPP-2", title: "Wastewater plant civil works", account_id: "acc", stage: "estimating", outcome: "open", owner_id: "u1", team: [], amount: 0, probability: 25 },
      { id: OPP_TWO, tenant_id: T1, ref: "OPP-4", title: "Another tender", account_id: "acc", stage: "estimating", outcome: "open", owner_id: "u1", team: [], amount: 0 },
      { id: OPP_OTHER, tenant_id: T2, ref: "OPP-9", title: "Someone else's tender", account_id: "acc2", stage: "estimating", outcome: "open", owner_id: "u9", team: [], amount: 0 },
    ],
    opportunity_tenders: [
      { opportunity_id: OPP, tenant_id: T1, tender_no: "ARB-1", reminders_sent: [], addenda_count: 0, created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" },
      { opportunity_id: OPP_TWO, tenant_id: T1, tender_no: "ARB-2", reminders_sent: [], addenda_count: 0, created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" },
      { opportunity_id: OPP_OTHER, tenant_id: T2, tender_no: "ZZ-1", reminders_sent: [], addenda_count: 0, created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" },
    ],
    opportunity_lines: [],
    estimate_templates: [{ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01", tenant_id: T1, name: "Pipe run", is_active: true, inputs: [] }],
    estimates: [
      { id: EST_TPL, tenant_id: T1, opportunity_id: OPP, ref: "EST-0900", name: "Pipe run", status: "draft", template_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01", margin_pct: 0, totals: { cost_total: 500, price: 500 }, standard_quote_id: null, custom_data: null, created_at: "2026-10-20T08:00:00.000Z", updated_at: "2026-10-20T08:00:00.000Z" },
      { id: EST_FOREIGN, tenant_id: T2, opportunity_id: OPP_OTHER, ref: "EST-0001", name: "Rate worksheet theirs", status: "draft", template_id: null, margin_pct: 0, totals: null, standard_quote_id: null, custom_data: { rate_worksheet: { v: 1, boq_line_id: FOREIGN_BOQ, overhead_pct: 10, boq_qty: 10 } }, created_at: "2026-10-21T08:00:00.000Z", updated_at: "2026-10-21T08:00:00.000Z" },
    ],
    estimate_lines: [
      { id: "11111111-1111-4111-8111-111111111111", tenant_id: T1, estimate_id: EST_TPL, sort_order: 1, code: "x", description: "Everything", uom: "m", qty: 1, waste_pct: 0, unit_cost: 500, cost_total: 500, component: "materials", product_id: null, source: "rule", wbs_code: null, custom_data: null, updated_at: "2026-10-20T08:00:00.000Z" },
      { id: "11111111-1111-4111-8111-111111111112", tenant_id: T2, estimate_id: EST_FOREIGN, sort_order: 1, code: "rw_1", description: "Their secret resource", uom: "m", qty: 10, waste_pct: 0, unit_cost: 7, cost_total: 70, component: "materials", product_id: null, source: "manual", wbs_code: "1", custom_data: { rw: { group: "materials", qpu: 1 } }, updated_at: null },
    ],
    tender_boq_estimate_links: [],
    products: [
      { id: P_LINER, tenant_id: T1, name: "HDPE liner 2.0 mm, delivered", sku: "LIN-20", ref: "PRD-0001", item_type: "raw_material", uom: "M2", cost_price: 22, status: "active", created_at: "2026-01-01T00:00:00Z" },
      { id: "dddddddd-dddd-4ddd-8ddd-dddddddddd03", tenant_id: T1, name: "Liner crew", sku: null, ref: "PRD-0002", item_type: "service", uom: "hour", cost_price: 24, status: "active", created_at: "2026-01-01T00:00:00Z" },
      { id: P_FOREIGN, tenant_id: T2, name: "HDPE liner of another workspace", sku: null, ref: "PRD-0001", item_type: "raw_material", uom: "M2", cost_price: 1, status: "active", created_at: "2026-01-01T00:00:00Z" },
    ],
  });
  state.tenantId = T1;
  state.features = { pipeline: true, gcc_tender: true, rate_worksheet: true };
  state.owned = { estimates: true, products: true };
  state.canEdit = true; state.canCreate = true; state.seq = 0; state.changes = [];
  vi.spyOn(console, "error").mockImplementation(() => {});

  const file = await messyWorkbook({
    rows: [
      ["C1005", "HDPE membrane 2.0 mm", "M2", 4000, "cc1"],
      ["C1006", "Odd length of pipe", "m", 333, "cc2"],
      ["C1007", "Geotextile under the membrane", "M2", 2500, "cc3"],
    ],
  });
  expect((await boqPost(upload(file), ctx("", OPP))).status).toBe(200);
  state.changes = [];
});

describe("the gate", () => {
  const every = async (id = OPP) => {
    const b = boqId("C1005");
    return [
      (await wsGet(get(), ctx(b, id))).status,
      (await wsPut(json("PUT", { rows: C1005, overhead_pct: 10 }), ctx(b, id))).status,
      (await wsApply(json("POST", {}), ctx(b, id))).status,
      (await wsList(get(), ctx("", id))).status,
      (await wsList(get(`?from=${EST_TPL}`), ctx("", id))).status,
      (await wsLibrary(get("?q=liner"), ctx("", id))).status,
    ];
  };

  it("with the flag off every route is a 404, no table is read and nothing changes", async () => {
    state.features.rate_worksheet = false;
    const touched: string[] = [];
    const orig = state.db.from.bind(state.db);
    vi.spyOn(state.db, "from").mockImplementation((t: string) => { touched.push(t); return orig(t); });
    const before = snapshot();
    expect(await every()).toEqual(Array(6).fill(404));
    expect(touched).toEqual([]);
    expect(snapshot()).toBe(before);
  });

  it("with the flag off the existing estimate routes answer exactly as before", async () => {
    const withFlag = await (await linksGet(get(), ctx("", OPP))).json();
    state.features.rate_worksheet = false;
    const res = await linksGet(get(), ctx("", OPP));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(withFlag);
    const priced = await linksPost(json("POST", { items: [{ boq_id: boqId("C1006"), estimate_id: EST_TPL, output: "total", basis: "total", share_pct: 100 }] }), ctx("", OPP));
    expect(priced.status).toBe(200);
    expect(Number(boqRow("C1006").unit_cost)).toBe(1.5015);
  });

  it("the flag alone is not enough: the tender edition and the estimator module are still needed", async () => {
    state.features.gcc_tender = false;
    expect(await every()).toEqual(Array(6).fill(404));
    state.features.gcc_tender = true;
    state.owned.estimates = false;
    expect(await every()).toEqual(Array(6).fill(404));
  });

  it("a standard deal, another workspace's deal and an id that is not a deal are the same 404", async () => {
    const before = snapshot();
    expect(await every(OPP_STD)).toEqual(Array(6).fill(404));
    expect(await every(OPP_OTHER)).toEqual(Array(6).fill(404));
    expect(await every("not-a-deal")).toEqual(Array(6).fill(404));
    expect(snapshot()).toBe(before);
  });

  it("a person who may not create estimates can read a worksheet and nothing else", async () => {
    expect((await save("C1005", { rows: C1005, overhead_pct: 10 })).status).toBe(201);
    state.canCreate = false;
    const before = snapshot();
    const r = await read("C1005");
    expect(r.status).toBe(200);
    expect(r.body.can_edit).toBe(false);
    expect((await save("C1005", { rows: C1005, overhead_pct: 12 })).status).toBe(403);
    expect((await apply("C1005")).status).toBe(403);
    expect((await wsLibrary(get("?q=liner"), ctx("", OPP))).status).toBe(403);
    expect(snapshot()).toBe(before);
  });

  it("a person who may not edit the pipeline cannot save or apply", async () => {
    state.canEdit = false;
    expect((await save("C1005", { rows: C1005, overhead_pct: 10 })).status).toBe(403);
    expect((await apply("C1005")).status).toBe(403);
    expect(sheets()).toEqual([]);
  });
});

describe("C1005, HDPE membrane 2.0 mm, 4,000 M2", () => {
  it("a line with no worksheet opens empty, with the line's quantity and the markup it will be priced with", async () => {
    const r = await read("C1005");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ worksheet: null, link: null, locked: null, can_edit: true, currency: "SAR", default_overhead_pct: 10, other_estimates: [] });
    expect(r.body.line).toMatchObject({ item_no: "C1005", description: "HDPE membrane 2.0 mm", qty: 4000, uom: "M2", markup_pct: 15, rate: 0 });
  });

  it("save stores a tender estimate with no template, margin 0, and lines for the whole BOQ quantity; the BOQ line is not priced", async () => {
    const lineBefore = JSON.stringify([dealLine("C1005"), boqRow("C1005")]);
    const r = await save("C1005", { rows: C1005, overhead_pct: 10 });
    expect(r.status).toBe(201);
    const [est] = sheets();
    expect(est).toMatchObject({ tenant_id: T1, opportunity_id: OPP, template_id: null, margin_pct: 0, status: "draft", name: "Rate worksheet C1005 HDPE membrane 2.0 mm", currency: "SAR" });
    expect(est.custom_data).toEqual({ rate_worksheet: { v: 1, boq_line_id: boqId("C1005"), overhead_pct: 10, boq_qty: 4000 } });
    expect((est.totals as { cost_total: number; price: number; margin_pct: number })).toMatchObject({ cost_total: 134640, price: 134640, margin_pct: 0 });
    const ls = linesOf(est.id);
    expect(ls.map((l) => [l.description, l.qty, l.waste_pct, l.unit_cost, l.cost_total, l.component])).toEqual([
      ["HDPE liner 2.0 mm, delivered", 4000, 8, 22, 95040, "materials"],
      ["Welding rod", 80, 0, 18, 1440, "materials"],
      ["Liner crew", 480, 0, 24, 11520, "labour"],
      ["Wedge welding machine", 200, 0, 30, 6000, "moulds"],
      ["Loader with operator", 40, 0, 90, 3600, "moulds"],
      ["Seam testing, third party", 4000, 0, 1.2, 4800, "erection"],
      ["Overhead 10%", 122400, 0, 0.1, 12240, "overhead"],
    ]);
    expect(ls.every((l) => l.tenant_id === T1 && l.source === "manual" && l.wbs_code === "1")).toBe(true);
    expect(links()).toEqual([]);
    expect(JSON.stringify([dealLine("C1005"), boqRow("C1005")])).toBe(lineBefore);
    expect(r.body.worksheet?.rows).toEqual(C1005);
    expect(r.body.link).toBeNull();
    expect(state.changes.map((c) => [c.objectType, c.action])).toEqual([["estimates", "create"], ["opportunity_tenders", "update"]]);
    expect(state.changes[0].changes?.[0]).toMatchObject({ from: null, to: 134640 });
  });

  it("apply prices the line through the estimate link: cost 33.66, markup 15%, rate 38.71, amount 154,840.00", async () => {
    await save("C1005", { rows: C1005, overhead_pct: 10 });
    const a = await apply("C1005");
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ cost: 33.66, rate: 38.71 });
    expect(boqRow("C1005")).toMatchObject({ price_source: "estimate", price_source_ref: "EST-0001", unit_cost: 33.66, markup_pct: 15 });
    expect(dealLine("C1005")).toMatchObject({ rate: 38.71, amount: 154840 });
    expect(links()).toHaveLength(1);
    expect(links()[0]).toMatchObject({ tenant_id: T1, opportunity_id: OPP, boq_line_id: boqId("C1005"), output: "total", basis: "total", share_pct: 100, applied_cost: 33.66 });
    expect(a.body.state?.link).toMatchObject({ applied: true, stale: false, applied_cost: 33.66 });

    // The figures the screen shows while typing are these figures: one rule.
    const s = summarise({ rows: C1005, overheadPct: 10, boqQty: 4000, markupPct: 15 });
    expect([s.cost_per_unit, s.rate, s.amount]).toEqual([boqRow("C1005").unit_cost, dealLine("C1005").rate, dealLine("C1005").amount]);
    // Per unit times the BOQ quantity is the line's cost, exactly.
    expect(Number(boqRow("C1005").unit_cost) * 4000).toBe(134640);
    // The BOQ's estimate state names the worksheet, so the row reads as one and links back.
    const view = (await (await linksGet(get(), ctx("", OPP))).json()) as { links: { boq_id: string; estimate_name: string; stale: boolean; waiting: boolean; several_parts?: boolean }[] };
    expect(view.links.find((l) => l.boq_id === boqId("C1005"))).toMatchObject({ estimate_name: "Rate worksheet C1005 HDPE membrane 2.0 mm", stale: false, waiting: false, several_parts: false });
  });

  it("a saved change flags the line and changes no price until it is re-priced on purpose", async () => {
    await save("C1005", { rows: C1005, overhead_pct: 10 });
    await apply("C1005");
    const dearer = C1005.map((r, i) => (i === 0 ? { ...r, rate: 23 } : r));
    const s = await save("C1005", { rows: dearer, overhead_pct: 10 });
    expect(s.status).toBe(200);
    expect(s.body.link).toMatchObject({ applied: true, stale: true, applied_cost: 33.66 });
    expect(dealLine("C1005")).toMatchObject({ rate: 38.71, amount: 154840 });
    expect(sheets()).toHaveLength(1);
    expect(linesOf(s.body.worksheet!.estimate_id)).toHaveLength(7);
    const view = (await (await linksGet(get(), ctx("", OPP))).json()) as { links: { boq_id: string; stale: boolean }[] };
    expect(view.links.find((l) => l.boq_id === boqId("C1005"))?.stale).toBe(true);

    // The existing re-price route picks it up: 139,392.00 / 4,000 = 34.848, x 1.15 = 40.08.
    const re = await repricePost(json("POST", { all_stale: true }), ctx("", OPP));
    expect(re.status).toBe(200);
    expect(boqRow("C1005")).toMatchObject({ unit_cost: 34.848, markup_pct: 15 });
    expect(dealLine("C1005")).toMatchObject({ rate: 40.08, amount: 160320 });
    expect((await read("C1005")).body.link).toMatchObject({ applied: true, stale: false });
    expect(state.changes.filter((c) => c.objectType === "estimates").map((c) => c.action)).toEqual(["create", "update"]);
  });

  it("applying again after a change gives the same figures as re-price", async () => {
    await save("C1005", { rows: C1005, overhead_pct: 10 });
    await apply("C1005");
    await save("C1005", { rows: C1005, overhead_pct: 12.5 });
    const a = await apply("C1005");
    // 122,400 + 15,300 = 137,700 / 4,000 = 34.425, x 1.15 = 39.58875 -> 39.59
    expect(a.body).toMatchObject({ cost: 34.425, rate: 39.59 });
    expect(dealLine("C1005")).toMatchObject({ rate: 39.59, amount: 158360 });
    expect(links()).toHaveLength(1);
  });

  it("the BOQ line's own markup is the one used", async () => {
    boqRow("C1005").markup_pct = 20;
    await save("C1005", { rows: C1005, overhead_pct: 10 });
    expect((await read("C1005")).body.line.markup_pct).toBe(20);
    expect((await apply("C1005")).body).toMatchObject({ cost: 33.66, rate: 40.39 });
    expect(dealLine("C1005").amount).toBe(161560);
  });
});

describe("rounding, zero and empty", () => {
  it("an awkward line: 333 m at 0.3333 per m, 3.5% waste, 7.77", async () => {
    const rows = [row("materials", "Odd", "m", 0.3333, 7.77, 3.5)];
    expect((await save("C1006", { rows, overhead_pct: 10 })).status).toBe(201);
    const est = sheets()[0];
    expect(linesOf(est.id).map((l) => [l.qty, l.cost_total])).toEqual([[110.989, 892.57], [892.57, 89.26]]);
    expect((await apply("C1006")).body).toMatchObject({ cost: 2.9484, rate: 3.39 });
    expect(dealLine("C1006")).toMatchObject({ rate: 3.39, amount: 1128.87 });
    const s = summarise({ rows, overheadPct: 10, boqQty: 333, markupPct: 15 });
    expect([s.total, s.cost_per_unit, s.rate, s.amount]).toEqual([981.83, 2.9484, 3.39, 1128.87]);
  });

  it("empty rows are dropped; a worksheet of only empty rows is not saved", async () => {
    const blank = { group: "labour", description: "", uom: "", qty_per_unit: 0, waste_pct: 0, rate: 0 };
    const r = await save("C1005", { rows: [blank, ...C1005, blank], overhead_pct: 10 });
    expect(r.status).toBe(201);
    expect(r.body.worksheet?.rows).toHaveLength(6);
    const before = snapshot();
    expect(await save("C1007", { rows: [blank, blank], overhead_pct: 10 })).toMatchObject({ status: 422, body: { error: "Add at least one resource" } });
    expect(await save("C1007", { rows: [], overhead_pct: 10 })).toMatchObject({ status: 422 });
    expect(snapshot()).toBe(before);
  });

  it("a worksheet that costs nothing saves but does not price the line", async () => {
    expect((await save("C1007", { rows: [row("labour", "Crew", "hour", 0, 24)], overhead_pct: 10 })).status).toBe(201);
    const before = JSON.stringify([dealLine("C1007"), boqRow("C1007"), links()]);
    const a = await apply("C1007");
    expect(a.status).toBe(422);
    expect(a.body.error).toBe("That output has no cost yet");
    expect(JSON.stringify([dealLine("C1007"), boqRow("C1007"), links()])).toBe(before);
  });

  it("no overhead writes no overhead line", async () => {
    const r = await save("C1005", { rows: C1005, overhead_pct: 0 });
    expect(linesOf(r.body.worksheet!.estimate_id)).toHaveLength(6);
    expect((await apply("C1005")).body).toMatchObject({ cost: 30.6, rate: 35.19 });
  });
});

describe("what is refused, with nothing written", () => {
  it.each([
    ["text for a quantity", { rows: [{ ...C1005[0], qty_per_unit: "abc" }], overhead_pct: 10 }],
    ["a negative rate", { rows: [{ ...C1005[0], rate: -1 }], overhead_pct: 10 }],
    ["scientific notation", { rows: [{ ...C1005[0], rate: "1e5" }], overhead_pct: 10 }],
    ["waste above 100", { rows: [{ ...C1005[0], waste_pct: 250 }], overhead_pct: 10 }],
    ["overhead that is not a number", { rows: C1005, overhead_pct: "ten" }],
    ["overhead above 100", { rows: C1005, overhead_pct: 101 }],
    ["rows that are not a list", { rows: "x", overhead_pct: 10 }],
    ["a group that does not exist", { rows: [{ ...C1005[0], group: "profit" }], overhead_pct: 10 }],
    ["a cost the columns cannot hold", { rows: [{ ...C1005[0], qty_per_unit: 1_000_000, rate: 999_999_999 }], overhead_pct: 10 }],
    ["another workspace's product", { rows: [{ ...C1005[0], product_id: P_FOREIGN }], overhead_pct: 10 }],
    ["a product that does not exist", { rows: [{ ...C1005[0], product_id: "dddddddd-dddd-4ddd-8ddd-dddddddddd77" }], overhead_pct: 10 }],
  ])("%s", async (_n, body) => {
    const before = snapshot();
    const r = await save("C1005", body);
    expect(r.status).toBe(422);
    expect(typeof r.body.error).toBe("string");
    expect(snapshot()).toBe(before);
    expect(state.changes).toEqual([]);
  });

  it("a product of this workspace is kept on its line", async () => {
    const r = await save("C1005", { rows: [{ ...C1005[0], product_id: P_LINER }], overhead_pct: 10 });
    expect(r.status).toBe(201);
    expect(linesOf(r.body.worksheet!.estimate_id)[0].product_id).toBe(P_LINER);
    expect(r.body.worksheet?.rows[0].product_id).toBe(P_LINER);
  });

  it("a BOQ line of another deal or another workspace is not found", async () => {
    const before = snapshot();
    for (const id of [FOREIGN_BOQ, "not-an-id"]) {
      expect((await wsGet(get(), ctx(id))).status).toBe(404);
      expect((await wsPut(json("PUT", { rows: C1005, overhead_pct: 10 }), ctx(id))).status).toBe(404);
      expect((await wsApply(json("POST", {}), ctx(id))).status).toBe(404);
    }
    // A real line of this deal, asked for through another tender of the same workspace.
    expect((await wsPut(json("PUT", { rows: C1005, overhead_pct: 10 }), ctx(boqId("C1005"), OPP_TWO))).status).toBe(404);
    expect(snapshot()).toBe(before);
  });

  it("apply with nothing saved is refused", async () => {
    const before = snapshot();
    expect(await apply("C1005")).toMatchObject({ status: 404, body: { error: "Save the worksheet first" } });
    expect(snapshot()).toBe(before);
  });

  it("a stale copy of the worksheet does not overwrite a newer save", async () => {
    const first = await save("C1005", { rows: C1005, overhead_pct: 10 });
    const stamp = first.body.worksheet!.updated_at;
    expect((await save("C1005", { rows: C1005, overhead_pct: 11, updated_at: stamp })).status).toBe(200);
    const before = snapshot();
    expect((await save("C1005", { rows: C1005, overhead_pct: 12, updated_at: "2020-01-01T00:00:00.000Z" })).status).toBe(409);
    expect(snapshot()).toBe(before);
  });
});

describe("a closed tender is never re-priced", () => {
  it.each(["won", "lost", "dropped"])("%s: save and apply are refused and nothing moves", async (outcome) => {
    await save("C1005", { rows: C1005, overhead_pct: 10 });
    await apply("C1005");
    state.db.rows("opportunities").find((o) => o.id === OPP)!.outcome = outcome;
    const before = snapshot();
    const s = await save("C1005", { rows: C1005.map((r) => ({ ...r, rate: r.rate * 2 })), overhead_pct: 10 });
    expect(s.status).toBe(409);
    expect(s.body.error).toContain(`The tender is ${outcome}`);
    expect((await apply("C1005")).status).toBe(409);
    expect((await save("C1007", { rows: C1005, overhead_pct: 10 })).status).toBe(409);
    expect(snapshot()).toBe(before);
    const r = await read("C1005");
    expect(r.body.can_edit).toBe(false);
    expect(r.body.locked).toContain(`The tender is ${outcome}`);
    expect(dealLine("C1005")).toMatchObject({ rate: 38.71, amount: 154840 });
  });
});

describe("guards on apply", () => {
  it("a line another estimate already prices is not priced on top of it", async () => {
    expect((await linksPost(json("POST", { items: [{ boq_id: boqId("C1005"), estimate_id: EST_TPL, output: "total", basis: "total", share_pct: 100 }] }), ctx("", OPP))).status).toBe(200);
    await save("C1005", { rows: C1005, overhead_pct: 10 });
    const before = snapshot();
    const a = await apply("C1005");
    expect(a.status).toBe(409);
    expect(a.body.error).toContain("EST-0900");
    expect(snapshot()).toBe(before);
    expect((await read("C1005")).body.other_estimates).toEqual(["EST-0900"]);
  });

  it("a worksheet saved for another quantity is saved again before it prices the line", async () => {
    await save("C1005", { rows: C1005, overhead_pct: 10 });
    dealLine("C1005").qty = 5000;
    const before = snapshot();
    const a = await apply("C1005");
    expect(a.status).toBe(409);
    expect(a.body.error).toContain("5000");
    expect(snapshot()).toBe(before);
    // Saved again, the same per-unit rows give the same cost per unit for the new quantity.
    const s = await save("C1005", { rows: (await read("C1005")).body.worksheet!.rows, overhead_pct: 10 });
    expect(s.body.worksheet?.saved_for_qty).toBe(5000);
    expect((await apply("C1005")).body).toMatchObject({ cost: 33.66, rate: 38.71 });
    expect(dealLine("C1005").amount).toBe(193550);
  });
});

describe("reuse", () => {
  it("copy lists the worksheets of this workspace only, and gives their rows per unit", async () => {
    const first = await save("C1005", { rows: C1005, overhead_pct: 12 });
    const list = (await (await wsList(get(), ctx("", OPP))).json()) as { items: { estimate_id: string; name: string; this_deal: boolean }[] };
    expect(list.items.map((i) => i.name)).toEqual(["Rate worksheet C1005 HDPE membrane 2.0 mm"]);
    expect(list.items[0].this_deal).toBe(true);
    expect(((await (await wsList(get("?q=membrane"), ctx("", OPP))).json()) as { items: unknown[] }).items).toHaveLength(1);
    expect(((await (await wsList(get("?q=zzz"), ctx("", OPP))).json()) as { items: unknown[] }).items).toHaveLength(0);
    expect(((await (await wsList(get(`?except=${first.body.worksheet!.estimate_id}`), ctx("", OPP))).json()) as { items: unknown[] }).items).toHaveLength(0);

    const from = await wsList(get(`?from=${first.body.worksheet!.estimate_id}`), ctx("", OPP));
    expect(from.status).toBe(200);
    const copied = (await from.json()) as { rows: WsRow[]; overhead_pct: number };
    expect(copied).toEqual({ rows: C1005, overhead_pct: 12 });

    // Copied onto a line of 2,500 M2 the same rows give the same cost per unit: 30.60 x 1.12 = 34.272.
    await save("C1007", { rows: copied.rows, overhead_pct: copied.overhead_pct });
    expect((await apply("C1007")).body).toMatchObject({ cost: 34.272, rate: 39.41 });
    expect(dealLine("C1007").amount).toBe(98525);
  });

  it("another workspace's worksheet, and an estimate that is not a worksheet, cannot be copied", async () => {
    expect((await wsList(get(`?from=${EST_FOREIGN}`), ctx("", OPP))).status).toBe(404);
    expect((await wsList(get(`?from=${EST_TPL}`), ctx("", OPP))).status).toBe(404);
    expect((await wsList(get("?from=nope"), ctx("", OPP))).status).toBe(404);
  });

  it("the library is this workspace's products, with their cost and a starting group", async () => {
    const lib = (await (await wsLibrary(get("?q=liner"), ctx("", OPP))).json()) as { available: boolean; items: { id: string; name: string; rate: number; group: string; uom: string }[] };
    expect(lib.available).toBe(true);
    expect(lib.items.map((i) => [i.name, i.uom, i.rate, i.group])).toEqual([["HDPE liner 2.0 mm, delivered", "M2", 22, "materials"], ["Liner crew", "hour", 24, "labour"]]);
    state.owned.products = false;
    expect(await (await wsLibrary(get("?q=liner"), ctx("", OPP))).json()).toEqual({ available: false, items: [] });
  });
});

describe("a database that is behind", () => {
  it("without the estimate link table the worksheet says so and nothing crashes", async () => {
    state.db.missing.add("tender_boq_estimate_links");
    expect((await read("C1005")).status).toBe(503);
    expect((await save("C1005", { rows: C1005, overhead_pct: 10 })).status).toBe(503);
    expect(sheets()).toEqual([]);
  });

  it("without the estimates table the worksheet says so", async () => {
    state.db.missing.add("estimates");
    expect((await read("C1005")).status).toBe(503);
    expect((await save("C1005", { rows: C1005, overhead_pct: 10 })).status).toBe(503);
  });
});
