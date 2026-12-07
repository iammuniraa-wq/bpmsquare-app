import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { T1, T2, U_OTHER, U_PREP, makeHarness, sha256, type Harness } from "@/lib/drawings/testing/harness";

// The Extraction routes (migration 0268) on an in-memory workspace: the read stores rows for the caller's tenant only, a revision from another
// workspace is a 404 that writes nothing, the same file writes nothing twice, a different file replaces the old reading, a pending migration
// degrades to "not available yet", and no write is ever made with a member's own session.

const h = vi.hoisted(() => ({ current: null as unknown as Harness }));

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
vi.mock("@/lib/objectFeatures", () => ({
  assertObjectFeature: async () => null,
  tenantOwnsObject: async () => true,
}));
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

import { POST as createPost } from "./route";
import { POST as finalizePost } from "./[id]/revisions/[revId]/finalize/route";
import { GET as extractionGet, POST as extractionPost } from "./[id]/revisions/[revId]/extraction/route";

const fixture = (name: string) => readFileSync(path.resolve(__dirname, "../../../lib/cad/__fixtures__", name));
const json = (method: string, body?: unknown, url = "http://internal.invalid/x") =>
  new NextRequest(new URL(url), { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = <P extends Record<string, string>>(p: P) => ({ params: Promise.resolve(p) });
const j = async (res: Response) => (await res.json().catch(() => ({}))) as Record<string, any>;

async function makeDrawingWithFile(name: string, content: Buffer, drawingNo = "ZT-SHOP-0001") {
  const res = await createPost(json("POST", { drawing_no: drawingNo, title: "Ground floor slab" }));
  const d = await j(res);
  const revId = d.revision.id as string;
  const t = h.current.state.tenantId;
  h.current.db.storageObjects.set(`drawing-files/${t}/${d.id}/${revId}/${name}`, { content });
  const fin = await finalizePost(json("POST", { name, sha256: sha256(content) }), ctx({ id: d.id, revId }));
  expect(fin.status).toBe(200);
  return { drawingId: d.id as string, revId };
}
const get = (drawingId: string, revId: string, qs = "") => extractionGet(json("GET", undefined, `http://internal.invalid/x${qs}`), ctx({ id: drawingId, revId }));
const post = (drawingId: string, revId: string, body?: unknown) => extractionPost(json("POST", body), ctx({ id: drawingId, revId }));
const tableRows = (t: string) => h.current.rows(t);

beforeEach(() => {
  h.current = makeHarness();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("reading a DXF", () => {
  it("stores the extraction and its rows for this workspace, with the coverage and a change entry", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    const before = h.current.state.changes.length;
    const res = await post(drawingId, revId);
    expect(res.status).toBe(201);
    const body = await j(res);
    expect(body.unchanged).toBe(false);
    expect(body.extraction).toMatchObject({ status: "read", reader: "dxf", file_name: "plan.dxf", item_count: expect.any(Number) });
    expect(body.extraction.coverage).toMatchObject({ total: 96, notRead: 6 });
    const ex = tableRows("drawing_extractions");
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ tenant_id: T1, drawing_id: drawingId, revision_id: revId, status: "read", file_hash: sha256(fixture("shop-drawing.dxf")), reader_version: "dxf-1" });
    const items = tableRows("drawing_extract_items");
    expect(items.length).toBe(ex[0].item_count);
    expect(items.length).toBeGreaterThan(90);
    expect(items.every((i) => i.tenant_id === T1 && i.extraction_id === ex[0].id)).toBe(true);
    expect(items.some((i) => i.item_group === "attribute" && i.text_value === "ZT-IPL-9101")).toBe(true);
    expect(h.current.state.changes.slice(before)).toEqual([expect.objectContaining({ objectType: "drawings", objectId: drawingId, action: "update" })]);
    expect(h.current.state.memberWrites).toEqual([]);
  });

  it("the same file again writes nothing; reading again on purpose replaces without duplicating", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    await post(drawingId, revId);
    const firstId = tableRows("drawing_extractions")[0].id;
    const count = tableRows("drawing_extract_items").length;
    const changes = h.current.state.changes.length;

    const again = await post(drawingId, revId);
    expect(again.status).toBe(200);
    expect((await j(again)).unchanged).toBe(true);
    expect(tableRows("drawing_extractions")[0].id).toBe(firstId);
    expect(tableRows("drawing_extract_items")).toHaveLength(count);
    expect(h.current.state.changes).toHaveLength(changes);

    const forced = await post(drawingId, revId, { force: true });
    expect(forced.status).toBe(201);
    expect(tableRows("drawing_extractions")).toHaveLength(1);
    expect(tableRows("drawing_extractions")[0].id).not.toBe(firstId);
    expect(tableRows("drawing_extract_items")).toHaveLength(count);
  });

  it("a different file on the revision replaces the earlier reading", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    await post(drawingId, revId);
    const small = fixture("metres.dxf");
    const rev = tableRows("drawing_revisions").find((r) => r.id === revId)!;
    h.current.db.storageObjects.set(`drawing-files/${rev.file_path}`, { content: small });
    rev.file_sha256 = sha256(small); rev.file_size = small.length;
    const res = await post(drawingId, revId);
    expect(res.status).toBe(201);
    expect(tableRows("drawing_extractions")).toHaveLength(1);
    expect(tableRows("drawing_extractions")[0].file_hash).toBe(sha256(small));
    expect(tableRows("drawing_extract_items").every((i) => i.extraction_id === tableRows("drawing_extractions")[0].id)).toBe(true);
    expect(tableRows("drawing_extract_items").some((i) => i.text_value === "ZT-IPL-9101")).toBe(false);
  });

  it("a truncated file is stored as partial", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("cut.dxf", fixture("truncated.dxf"));
    const res = await post(drawingId, revId);
    expect((await j(res)).extraction).toMatchObject({ status: "partial" });
  });

  it("a file whose bytes no longer match the fingerprint taken at upload is refused", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    tableRows("drawing_revisions").find((r) => r.id === revId)!.file_sha256 = "0".repeat(64);
    const res = await post(drawingId, revId);
    expect(res.status).toBe(409);
    expect(tableRows("drawing_extractions")).toHaveLength(0);
  });
});

describe("files that are recognised but not read", () => {
  it("a DWG is stored as unsupported with the instruction, and never downloaded", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dwg", fixture("drawing.dwg"));
    const res = await post(drawingId, revId);
    expect(res.status).toBe(201);
    expect((await j(res)).extraction).toMatchObject({ status: "unsupported", message: "Export DXF (AutoCAD) or IFC (Revit) to read this file.", item_count: 0 });
    expect(tableRows("drawing_extract_items")).toHaveLength(0);
    const g = await j(await get(drawingId, revId));
    expect(g.file).toMatchObject({ kind: "dwg" });
  });

  it("a Revit file likewise", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("model.rvt", fixture("model.rvt"));
    expect((await j(await post(drawingId, revId))).extraction).toMatchObject({ status: "unsupported" });
  });

  it("a binary DXF says to save an ASCII DXF", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("binary.dxf"));
    const body = await j(await post(drawingId, revId));
    expect(body.extraction).toMatchObject({ status: "unsupported" });
    expect(body.extraction.message).toMatch(/ASCII DXF/);
  });

  it("a file over the size cap is stored as it is and says so", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("big.dxf", fixture("shop-drawing.dxf"));
    tableRows("drawing_revisions").find((r) => r.id === revId)!.file_size = 9 * 1024 * 1024;
    const body = await j(await post(drawingId, revId));
    expect(body.extraction).toMatchObject({ status: "unreadable" });
    expect(body.extraction.message).toMatch(/up to 8 MB/);
    const g = await j(await get(drawingId, revId));
    expect(g.file).toMatchObject({ tooLarge: true, cap: 8 * 1024 * 1024 });
  });

  it("a revision whose file is not a CAD file is refused", async () => {
    const pdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
    const { drawingId, revId } = await makeDrawingWithFile("plan.pdf", pdf);
    expect((await post(drawingId, revId)).status).toBe(422);
    expect(tableRows("drawing_extractions")).toHaveLength(0);
  });
});

describe("tenant isolation", () => {
  it("a revision of another workspace is a 404 for read and write, and nothing is written", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    await post(drawingId, revId);
    const written = { ex: tableRows("drawing_extractions").length, items: tableRows("drawing_extract_items").length, changes: h.current.state.changes.length };

    h.current.state.tenantId = T2;
    expect((await get(drawingId, revId)).status).toBe(404);
    expect((await get(drawingId, revId, "?group=attribute")).status).toBe(404);
    expect((await post(drawingId, revId)).status).toBe(404);
    expect((await post(drawingId, revId, { force: true })).status).toBe(404);
    expect({ ex: tableRows("drawing_extractions").length, items: tableRows("drawing_extract_items").length, changes: h.current.state.changes.length }).toEqual(written);
  });

  it("a revision id from another workspace under my own drawing is a 404 too", async () => {
    const mine = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"), "ZT-MINE-1");
    h.current.state.tenantId = T2;
    const other = await makeDrawingWithFile("other.dxf", fixture("metres.dxf"), "ZT-THEIRS-1");
    expect((await post(other.drawingId, mine.revId)).status).toBe(404);
    expect((await get(other.drawingId, mine.revId)).status).toBe(404);
    expect(tableRows("drawing_extractions")).toHaveLength(0);
  });

  it("the extraction of another workspace never appears in a list, even with a matching revision id in the table", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    await post(drawingId, revId);
    // A stray row for the same revision under another tenant (as if inserted by mistake) is invisible to this tenant.
    tableRows("drawing_extractions").push({ id: "x1", tenant_id: T2, drawing_id: drawingId, revision_id: revId, reader: "dxf", status: "read", coverage: {}, header: {}, warnings: [], item_count: 0 });
    tableRows("drawing_extractions").shift();
    const g = await j(await get(drawingId, revId));
    expect(g.extraction).toBeNull();
  });

  it("the workspace without the module cannot even tell the route exists", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    h.current.state.features.drawing_register = false;
    expect((await get(drawingId, revId)).status).toBe(404);
    expect((await post(drawingId, revId)).status).toBe(404);
    h.current.state.features.drawing_register = true;
    h.current.state.view = false;
    expect((await get(drawingId, revId)).status).toBe(404);
  });

  it("reading needs edit rights; viewing does not", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    h.current.state.edit = false;
    h.current.state.user = { id: U_OTHER, email: "o@t1.test" };
    expect((await post(drawingId, revId)).status).toBe(403);
    const g = await get(drawingId, revId);
    expect(g.status).toBe(200);
    expect((await j(g)).canRun).toBe(false);
    expect(tableRows("drawing_extractions")).toHaveLength(0);
  });
});

describe("the migration is pending", () => {
  it("GET says it is not available yet and POST says a database update is needed; nothing crashes or is written", async () => {
    const { drawingId, revId } = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    h.current.db.missing.add("drawing_extractions");
    h.current.db.missing.add("drawing_extract_items");
    const g = await get(drawingId, revId);
    expect(g.status).toBe(200);
    expect(await j(g)).toMatchObject({ available: false, extraction: null, file: { kind: "dxf" } });
    const p = await post(drawingId, revId);
    expect(p.status).toBe(503);
    expect(await j(p)).toMatchObject({ needsDatabaseUpdate: true, bundle: "supabase/migrations/0268_drawing_extractions.sql" });
    expect(h.current.state.memberWrites).toEqual([]);
  });
});

describe("reading the rows back", () => {
  async function stored() {
    const r = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    await post(r.drawingId, r.revId);
    return r;
  }

  it("the summary carries the headline, the coverage and the rows per group", async () => {
    const { drawingId, revId } = await stored();
    const g = await j(await get(drawingId, revId));
    expect(g).toMatchObject({ available: true, canRun: true, file: { name: "plan.dxf", kind: "dxf", tooLarge: false } });
    expect(g.extraction.coverage.groups).toMatchObject({ attribute: 29, title: 8, not_read: 6 });
    expect(g.counts).toMatchObject({ attribute: 29, dimension: 6 });
    expect(g.items).toBeUndefined();
  });

  it("a group is paged, in the file's order", async () => {
    const { drawingId, revId } = await stored();
    const p1 = await j(await get(drawingId, revId, "?group=attribute&limit=10&offset=0"));
    const p2 = await j(await get(drawingId, revId, "?group=attribute&limit=10&offset=10"));
    expect(p1.total).toBe(29);
    expect(p1.items).toHaveLength(10);
    expect(p2.items[0].seq).toBeGreaterThan(p1.items[9].seq);
    expect(p1.items[0]).toMatchObject({ key: "MARK", text_value: "ZT-IPL-9101", confidence: "high", source: { handle: "12C" } });
  });

  it("search matches names, values, layers and handles, and the counts follow it", async () => {
    const { drawingId, revId } = await stored();
    const counts = (await j(await get(drawingId, revId, "?q=zt-ipl"))).counts;
    expect(counts.attribute).toBe(2);
    expect(counts.text).toBe(1);
    expect(counts.dimension).toBe(0);
    const byHandle = await j(await get(drawingId, revId, "?group=text&q=c302"));
    expect(byHandle.items.map((i: { key: string }) => i.key)).toEqual(["MTEXT"]);
    const byLayer = await j(await get(drawingId, revId, "?group=layer&q=pc-hidden"));
    expect(byLayer.total).toBe(1);
  });

  it("wildcards in a search are text, and an unknown group or absurd page is harmless", async () => {
    const { drawingId, revId } = await stored();
    expect((await j(await get(drawingId, revId, "?group=text&q=%25"))).total).toBe(0);
    expect((await j(await get(drawingId, revId, "?group=nope"))).total).toBe(0);
    expect((await j(await get(drawingId, revId, "?group=text&limit=100000&offset=-5"))).items.length).toBeLessThanOrEqual(200);
  });
});

describe("who is who", () => {
  it("uses ids from the harness (guards against a typo in the fixtures above)", () => {
    expect([T1, T2, U_PREP].every((x) => typeof x === "string")).toBe(true);
  });
});
