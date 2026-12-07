import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { T1, T2, U_OTHER, makeHarness, sha256, type Harness } from "@/lib/drawings/testing/harness";
import { PCBS_CAD_MAPPING } from "@/extensions/pcbs/cadMapping";
import { sheetFixture } from "@/lib/cad/testing/sheetFixture";
import { productDxf, rebarDxf } from "@/lib/cad/testing/dxfSheetFixture";

// The Send tab (CAD slice 4): ticks, "Accept and create" and the allow-listed Check and Send, on an in-memory workspace. The text reader is replaced by the stored text layers of the two PCBS sample sheets
// (the client's PDFs are not in the repository); everything after it is the real code: sibling lookup, proposal, checks, storage, edits, log.

const h = vi.hoisted(() => ({ current: null as unknown as Harness, mapping: true, aiCalls: 0, pushCalls: [] as { mode: string; sel: { product_ids: string[]; bom_allow: Record<string, string[]>; detail?: boolean } }[] }));

vi.mock("@/lib/supabase-server", () => ({
  createAdminSupabase: () => h.current.admin(),
  getAuthUser: async () => h.current.state.user,
  requireTenantUser: async () => ({ tenantId: h.current.state.tenantId, userId: h.current.state.user.id, role: h.current.state.role, supabase: h.current.session() }),
}));
vi.mock("@/lib/tenant", () => ({
  tenantHasFeature: async (_s: unknown, _t: string, key: string) => !!h.current.state.features[key],
  getTenant: async () => ({ id: h.current.state.tenantId, features: h.current.state.features, config: {} }),
}));
vi.mock("@/lib/permissions", () => ({
  resolvePermissions: async () => ({}),
  canViewWorkcenter: () => h.current.state.view,
  canEditWorkcenter: () => h.current.state.edit,
  canCreateWorkcenter: () => h.current.state.edit,
}));
vi.mock("@/lib/objectFeatures", () => ({ assertObjectFeature: async () => null, tenantOwnsObject: async () => true }));
vi.mock("@/lib/changeLog", () => ({
  diffForLog: () => [],
  logChange: async (_c: unknown, p: Harness["state"]["changes"][number]) => { h.current.state.changes.push(p); },
  logChangeBatch: async () => {},
}));
vi.mock("@/lib/sales/opportunityServer", () => ({ listMembersForPicker: async () => [] }));
vi.mock("@/lib/drawings/storage", () => ({
  DRAWING_BUCKET_NAME: "drawing-files",
  readHead: async (_a: unknown, p: string) => {
    const o = h.current.db.storageObjects.get(`drawing-files/${p}`);
    return o ? { ok: true, head: new Uint8Array(o.content.subarray(0, 4096)), size: o.content.length } : { ok: false };
  },
  hashOfObject: async (_a: unknown, p: string) => {
    const o = h.current.db.storageObjects.get(`drawing-files/${p}`);
    return o ? { ok: true, sha256: createHash("sha256").update(o.content).digest("hex") } : { ok: false };
  },
}));
vi.mock("@/lib/import/server", async (orig) => ({ ...(await orig<typeof import("@/lib/import/server")>()), fetchAllRows: async () => [] }));
vi.mock("@/lib/fieldConfig", () => ({ getEffectiveFieldConfig: async () => ({ sections: [] }), getSalesConfig: async () => ({ product_categories: [] }) }));
vi.mock("@/extensions/registry", () => ({
  getExtension: async () => ({
    cadMappingDefaults: () => (h.mapping ? PCBS_CAD_MAPPING : null),
    elementItemDefaults: () => ({ item_group: "Precast", uom: "Pcs", type_code_pattern: "-([A-Z]+)-\\d+$", types: {}, sets: [], operations: [] }),
  }),
}));
vi.mock("@/lib/masterRef", () => ({
  insertWithMasterRef: async (db: { from: (t: string) => any; rows?: (t: string) => unknown[] }, table: string, _t: string, record: Record<string, unknown>, select: string) =>
    db.from(table).insert({ ...record, ref: `PRD-${Math.random().toString(36).slice(2, 7)}` }).select(select).single(),
}));
vi.mock("@/lib/connectors/d365/itemPush/server", () => ({
  checkItemPush: async (_a: unknown, _t: string, sel: (typeof h.pushCalls)[number]["sel"]) => { h.pushCalls.push({ mode: "check", sel }); return { ok: true, result: { ok: true, headline: "Ready", environment: null, company: "pcbs", prefix: "ZZ-", rows: [], counts: {}, after: [] } }; },
  sendItemPush: async (_a: unknown, _t: string, _u: unknown, sel: (typeof h.pushCalls)[number]["sel"]) => {
    h.pushCalls.push({ mode: "send", sel });
    return { ok: true, result: { ok: true, headline: "Sent", fix: null, runId: "r1", steps: [{ sku: "V2C-IPL-1001", step: "item", key: "ZZ-V2C-IPL-1001", status: "created" }, { sku: "V2C-IPL-1001", step: "bom_header", key: "PCBS-77", status: "created" }], counts: {}, after: [] } };
  },
}));
vi.mock("@/lib/drawings/pdfText", async (orig) => ({
  ...(await orig<typeof import("@/lib/drawings/pdfText")>()),
  readPdfText: (bytes: Uint8Array) => {
    const s = Buffer.from(bytes).toString("latin1");
    const pages = s.includes("%REBAR%") ? sheetFixture("V2C-IPL-1001R") : s.includes("%MAIN%") ? sheetFixture("V2C-IPL-1001-C-EXTERNAL WALL") : null;
    return pages ? { ok: true, pages: pages.map((p) => ({ n: p.n, width: 1000, height: 700, items: p.items })), chars: 1000 } : { ok: false, reason: "No text layer" };
  },
}));
vi.mock("@/lib/cad/sheetAiServer", () => ({
  readSheetWithAi: async () => {
    h.aiCalls += 1;
    const ev = { page: 1, quote: "MESH O10@200 A393 WWM", origin: "ai" as const, verified: true };
    return { ok: true, parsed: { page: { page: 1, title: {}, revisions: [], spec: {}, catalogue: [], rebar: null, mesh: [{ text: "10@200 A393 WWM", dia_mm: 10, spacing_mm: 200, ref: "A393", evidence: ev }], notes: [] }, dropped: 1, warnings: [], notes: "" } };
  },
}));

import { POST as createPost } from "./route";
import { POST as finalizePost } from "./[id]/revisions/[revId]/finalize/route";
import { GET as proposalGet, PATCH as proposalPatch, POST as proposalPost } from "./[id]/revisions/[revId]/proposal/route";
import { GET as productGet, POST as productPost } from "./[id]/revisions/[revId]/proposal/product/route";
import { POST as sendPost } from "./[id]/revisions/[revId]/proposal/send/route";

const json = (method: string, body?: unknown) => new NextRequest(new URL("http://internal.invalid/x"), { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = <P extends Record<string, string>>(p: P) => ({ params: Promise.resolve(p) });
const j = async (res: Response) => (await res.json().catch(() => ({}))) as Record<string, any>;
const pdf = (marker: string) => Buffer.from(`%PDF-1.7\n%${marker}%\n1 0 obj\n<<>>\nendobj\n`);
const rows = (t: string) => h.current.rows(t);

type A = { drawingId: string; revId: string };
async function upload(drawingNo: string, name: string, marker: string): Promise<A> {
  const d = await j(await createPost(json("POST", { drawing_no: drawingNo, title: "Precast element" })));
  const revId = d.revision.id as string;
  const content = pdf(marker);
  h.current.db.storageObjects.set(`drawing-files/${h.current.state.tenantId}/${d.id}/${revId}/${name}`, { content });
  const fin = await finalizePost(json("POST", { name, sha256: sha256(content) }), ctx({ id: d.id, revId }));
  expect(fin.status).toBe(200);
  return { drawingId: d.id as string, revId };
}
const id = (a: A) => ctx({ id: a.drawingId, revId: a.revId });
const post = (a: A) => proposalPost(json("POST", {}), id(a));
const patch = (a: A, body: unknown) => proposalPatch(json("PATCH", body), id(a));
const create = (a: A) => productPost(json("POST", {}), id(a));
const send = (a: A, mode: string) => sendPost(json("POST", { mode }), id(a));
const element = () => rows("drawing_revision_elements").filter((r) => String(r.model_uid).startsWith("cad:"));
const stored = () => element()[0].proposal as { ticks: string[]; lines: { id: string; sku: string | null; status: string; kind: string }[]; accepted: unknown };

let main: A;
let mapped: { id: string; sku: string; kind: string }[];

/** The workspace's own items for every mapped component (the ERP's item list, pulled in). */
function seedComponents(tenant = T1) {
  for (const l of mapped) if (!rows("products").some((p) => p.tenant_id === tenant && p.sku === l.sku)) rows("products").push({ id: `comp-${tenant}-${l.sku}`, tenant_id: tenant, sku: l.sku, name: `Item ${l.sku}`, created_at: "2026-01-01T00:00:00Z" });
}
const bomOf = (productId: string) => rows("product_bom_lines").filter((l) => l.parent_product_id === productId);
const productOf = (tenant = T1) => rows("products").find((p) => p.tenant_id === tenant && p.sku === "V2C-IPL-1001");

beforeEach(async () => {
  h.current = makeHarness();
  h.mapping = true; h.aiCalls = 0; h.pushCalls = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  main = await upload("V2C-IPL-1001", "V2C-IPL-1001-C-EXTERNAL WALL.pdf", "MAIN");
  await upload("V2C-IPL-1001R", "V2C-IPL-1001R.pdf", "REBAR");
  const p = (await j(await post(main))).proposal;
  mapped = p.lines.filter((l: any) => l.status === "mapped").map((l: any) => ({ id: l.id, sku: l.sku, kind: l.kind }));
  expect(mapped.length).toBeGreaterThanOrEqual(2);
});

describe("ticks", () => {
  it("a mapped line can be ticked and the tick is kept with the proposal and logged", async () => {
    const before = h.current.state.changes.length;
    const res = await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    expect(res.status).toBe(200);
    expect((await j(res)).proposal.ticks).toEqual([`line.${mapped[0].id}`]);
    expect(stored().ticks).toEqual([`line.${mapped[0].id}`]);
    expect(h.current.state.changes.slice(before).map((c) => c.changes?.[0])).toEqual([expect.objectContaining({ from: "not ticked", to: "ticked" })]);
    const again = await j(await proposalGet(json("GET"), id(main)));
    expect(again.proposal.ticks).toEqual([`line.${mapped[0].id}`]);
  });

  it("a line that needs a code or a quantity cannot be ticked until it is fixed with Edit", async () => {
    const p = stored();
    const needs = p.lines.find((l) => l.status !== "mapped")!;
    expect(needs).toBeTruthy();
    const refused = await patch(main, { tick: { path: `line.${needs.id}`, on: true } });
    expect(refused.status).toBe(422);
    expect(stored().ticks).toEqual([]);
    await patch(main, { path: `line.${needs.id}.sku`, value: "0104000017" });
    await patch(main, { path: `line.${needs.id}.qty`, value: 12 });
    expect((await patch(main, { tick: { path: `line.${needs.id}`, on: true } })).status).toBe(200);
    expect(stored().ticks).toEqual([`line.${needs.id}`]);
  });

  it("a headline value can be ticked only when the sheet gave it; nothing else can", async () => {
    expect((await patch(main, { tick: { path: "spec.required_qty", on: true } })).status).toBe(200);
    expect((await patch(main, { tick: { path: "spec.fc_mpa", on: true } })).status).toBe(422);
    expect((await patch(main, { tick: { path: "evil", on: true } })).status).toBe(422);
    expect((await patch(main, { tick: { path: "line.nope", on: true } })).status).toBe(422);
    expect((await patch(main, { tick: { path: `line.${mapped[0].id}` } })).status).toBe(422);
  });

  it("clearing a code drops the tick; reading the sheet again keeps the others", async () => {
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    await patch(main, { tick: { path: `line.${mapped[1].id}`, on: true } });
    await patch(main, { path: `line.${mapped[0].id}.sku`, value: null });
    expect(stored().ticks).toEqual([`line.${mapped[1].id}`]);
    await post(main);
    expect(stored().ticks).toEqual([`line.${mapped[1].id}`]);
  });

  it("tick all ready ticks every mapped line and value, untick all clears them", async () => {
    await patch(main, { tickAll: true });
    expect(stored().ticks).toEqual(expect.arrayContaining(mapped.map((m) => `line.${m.id}`)));
    expect(stored().ticks).toContain("spec.required_qty");
    expect(stored().ticks.some((k) => k === `line.${stored().lines.find((l) => l.status !== "mapped")!.id}`)).toBe(false);
    await patch(main, { tickAll: false });
    expect(stored().ticks).toEqual([]);
  });

  it("a viewer cannot tick, and a released-or-other-workspace revision is a 404", async () => {
    h.current.state.edit = false;
    expect((await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } })).status).toBe(403);
    h.current.state.edit = true;
    h.current.state.tenantId = T2;
    expect((await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } })).status).toBe(404);
    expect(stored().ticks).toEqual([]);
  });
});

describe("Accept and create in BPMSquare", () => {
  it("writes the product and ONLY the ticked lines, links it to the drawing, accepts the proposal, and logs it", async () => {
    seedComponents();
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    await patch(main, { tick: { path: "spec.required_qty", on: true } });
    const res = await create(main);
    expect(res.status).toBe(201);
    const out = (await j(res)).outcome;
    expect(out).toMatchObject({ sku: "V2C-IPL-1001", created: true, locked: false, lines_written: 1, pieces: 1, left_out: [] });
    const prod = productOf()!;
    expect(prod).toMatchObject({ tenant_id: T1, category: "Precast", uom: "Pcs", item_type: "bom_kit" });
    expect((prod.custom_data as any).cad).toMatchObject({ drawing_id: main.drawingId, revision_id: main.revId, required_qty: 1 });
    const lines = bomOf(prod.id as string);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ tenant_id: T1, component_product_id: `comp-${T1}-${mapped[0].sku}` });
    expect(rows("element_items")).toHaveLength(1);
    expect(rows("element_items")[0]).toMatchObject({ tenant_id: T1, product_id: prod.id, drawing_id: main.drawingId, revision_id: main.revId, sku: "V2C-IPL-1001" });
    expect(stored().accepted).toBeTruthy();
    expect(h.current.state.memberWrites).toEqual([]);
  });

  it("pressing it again updates the one product: no second product, no duplicated line, no second link", async () => {
    seedComponents();
    await patch(main, { tickAll: true });
    await create(main);
    const snap = () => JSON.stringify([rows("product_bom_lines"), rows("element_items").map(({ updated_at: _u, ...r }) => r)]);
    const first = snap();
    const res = await create(main);
    expect(res.status).toBe(200);
    expect(rows("products").filter((p) => p.sku === "V2C-IPL-1001")).toHaveLength(1);
    expect(snap()).toBe(first);
  });

  it("a line unticked later is removed from the product when it is made again", async () => {
    seedComponents();
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    await patch(main, { tick: { path: `line.${mapped[1].id}`, on: true } });
    await create(main);
    const prod = productOf()!;
    expect(bomOf(prod.id as string)).toHaveLength(mapped[0].sku === mapped[1].sku ? 1 : 2);
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: false } });
    const out = (await j(await create(main))).outcome;
    expect(out.lines_removed).toBeGreaterThanOrEqual(1);
    expect(bomOf(prod.id as string).map((l) => l.component_product_id)).toEqual([`comp-${T1}-${mapped[1].sku}`]);
  });

  it("the production quantity is the ticked REQUIRED QTY, not the number of items", async () => {
    seedComponents();
    await patch(main, { path: "spec.required_qty", value: 24 });
    await patch(main, { tick: { path: "spec.required_qty", on: true } });
    const out = (await j(await create(main))).outcome;
    expect(out.pieces).toBe(24);
    expect(rows("element_items")[0].pieces).toBe(24);
    expect(rows("products").filter((p) => p.sku === "V2C-IPL-1001")).toHaveLength(1);
  });

  it("a ticked component that is not in the workspace is left out and said so; another workspace's item never matches", async () => {
    rows("products").push({ id: "other", tenant_id: T2, sku: mapped[0].sku, name: "Other workspace item", created_at: "2026-01-01T00:00:00Z" });
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    const out = (await j(await create(main))).outcome;
    expect(out.lines_written).toBe(0);
    expect(out.left_out).toHaveLength(1);
    expect(out.left_out[0].sku).toBe(mapped[0].sku);
    expect(rows("product_bom_lines")).toHaveLength(0);
  });

  it("an item with the same number in another workspace is not touched, and a new one is made here", async () => {
    rows("products").push({ id: "t2-prod", tenant_id: T2, sku: "V2C-IPL-1001", name: "Theirs", category: "X", created_at: "2026-01-01T00:00:00Z" });
    await create(main);
    expect(rows("products").find((p) => p.id === "t2-prod")).toMatchObject({ name: "Theirs", category: "X" });
    expect(productOf(T1)).toBeTruthy();
  });

  it("an item already linked to the ERP is shown and never rewritten", async () => {
    seedComponents();
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    await create(main);
    const prod = productOf()!;
    rows("connector_links").push({ tenant_id: T1, connector_id: "dynamics365", entity: "products", object_id: prod.id, external_id: "x" });
    await patch(main, { tick: { path: `line.${mapped[1].id}`, on: true } });
    const out = (await j(await create(main))).outcome;
    expect(out).toMatchObject({ locked: true, lines_written: 0 });
    expect(bomOf(prod.id as string)).toHaveLength(1);
  });

  it("works while the link table (0267) is pending: the product carries its project and nothing crashes", async () => {
    seedComponents();
    const origFrom = h.current.db.from.bind(h.current.db);
    h.current.db.from = ((t: string) => (t === "element_items" ? ({ upsert: () => Promise.resolve({ data: null, error: { code: "42P01", message: "missing" } }) } as never) : origFrom(t))) as never;
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    const res = await create(main);
    expect(res.status).toBe(201);
    expect(bomOf(productOf()!.id as string)).toHaveLength(1);
  });

  it("needs a proposal, a draft revision and editing rights", async () => {
    h.current.state.edit = false;
    expect((await create(main)).status).toBe(403);
    h.current.state.edit = true;
    const other = await upload("V2C-IPL-2002", "V2C-IPL-2002-C-EXTERNAL WALL.pdf", "MAIN");
    expect((await create(other)).status).toBe(404);
    expect(rows("products").filter((p) => p.sku === "V2C-IPL-2002")).toHaveLength(0);
  });

  it("answers the Send tab with the product, its lines and whether the ticks still match", async () => {
    seedComponents();
    h.current.state.role = "admin";
    h.current.db.rows("tenants")[0].features = { ...(h.current.db.rows("tenants")[0].features as object), integration_middleware: true };
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    await create(main);
    let a = await j(await productGet(json("GET"), id(main)));
    expect(a).toMatchObject({ canSend: true, in_sync: true, erp_linked: false });
    expect(a.product.lines).toHaveLength(1);
    await patch(main, { tick: { path: `line.${mapped[1].id}`, on: true } });
    a = await j(await productGet(json("GET"), id(main)));
    expect(a.in_sync).toBe(mapped[0].sku === mapped[1].sku);
  });
});

describe("Check and Send to D365", () => {
  async function ready() {
    seedComponents();
    h.current.state.role = "admin";
    h.current.db.rows("tenants")[0].features = { ...(h.current.db.rows("tenants")[0].features as object), integration_middleware: true };
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    await create(main);
  }

  it("hands the push this drawing's one product and ONLY the ticked components, so an unticked line is never sent", async () => {
    await ready();
    const prod = productOf()!;
    // The product also holds a line that was never ticked (as if added by hand): the allow-list is what stops it.
    rows("product_bom_lines").push({ id: "stray", tenant_id: T1, parent_product_id: prod.id, component_product_id: `comp-${T1}-${mapped[1].sku}`, qty: 9, uom: "t", scrap_pct: 0, sort_order: 9 });
    const res = await send(main, "send");
    // The product no longer matches its ticks, so nothing goes at all.
    expect(res.status).toBe(409);
    expect(h.pushCalls).toEqual([]);
    rows("product_bom_lines").splice(rows("product_bom_lines").findIndex((l) => l.id === "stray"), 1);
    const ok = await send(main, "send");
    expect(ok.status).toBe(200);
    expect(h.pushCalls).toHaveLength(1);
    expect(h.pushCalls[0].sel).toEqual({ product_ids: [prod.id], bom_allow: { [prod.id as string]: [`comp-${T1}-${mapped[0].sku}`] } });
    expect(h.pushCalls[0].sel.bom_allow[prod.id as string]).not.toContain(`comp-${T1}-${mapped[1].sku}`);
  });

  it("check asks for the detail, and send answers with the D365 item number and BOM id", async () => {
    await ready();
    expect((await j(await send(main, "check"))).ok).toBe(true);
    expect(h.pushCalls[0]).toMatchObject({ mode: "check", sel: { detail: true } });
    const out = await j(await send(main, "send"));
    expect(out).toMatchObject({ ok: true, item_number: "ZZ-V2C-IPL-1001", bom_id: "PCBS-77" });
  });

  it("refuses until the product is accepted and made, and after a tick changed", async () => {
    seedComponents();
    h.current.state.role = "admin";
    h.current.db.rows("tenants")[0].features = { ...(h.current.db.rows("tenants")[0].features as object), integration_middleware: true };
    expect((await send(main, "send")).status).toBe(409);
    await patch(main, { accept: true });
    expect((await send(main, "send")).status).toBe(409);
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: true } });
    await create(main);
    await patch(main, { tick: { path: `line.${mapped[0].id}`, on: false } });
    const stale = await send(main, "send");
    expect(stale.status).toBe(409);
    expect((await j(stale)).headline).toMatch(/ticks changed/);
    expect(h.pushCalls).toEqual([]);
  });

  it("is for a workspace admin of a workspace with the integration middleware, and nobody else", async () => {
    await ready();
    h.current.state.role = "member";
    expect((await send(main, "send")).status).toBe(403);
    h.current.state.role = "admin";
    h.current.db.rows("tenants")[0].features = { drawing_register: true };
    expect((await send(main, "send")).status).toBe(404);
    h.current.db.rows("tenants")[0].features = { drawing_register: true, integration_middleware: true };
    expect((await send(main, "nonsense")).status).toBe(422);
    expect(h.pushCalls).toEqual([]);
  });

  it("will not send a product that was not made from this drawing", async () => {
    seedComponents();
    h.current.state.role = "admin";
    h.current.db.rows("tenants")[0].features = { ...(h.current.db.rows("tenants")[0].features as object), integration_middleware: true };
    rows("products").push({ id: "foreign", tenant_id: T1, sku: "V2C-IPL-1001", name: "Same number, other origin", custom_data: null, created_at: "2026-01-01T00:00:00Z" });
    await patch(main, { accept: true });
    expect((await send(main, "send")).status).toBe(409);
    expect(h.pushCalls).toEqual([]);
  });
});
