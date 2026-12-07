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
import { GET as drawingGet } from "./[id]/revisions/[revId]/extraction/drawing/route";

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
const getDrawing = (drawingId: string, revId: string, headers: Record<string, string> = {}) => drawingGet(new NextRequest(new URL("http://internal.invalid/x"), { method: "GET", headers }), ctx({ id: drawingId, revId }));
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
    expect(ex[0]).toMatchObject({ tenant_id: T1, drawing_id: drawingId, revision_id: revId, status: "read", file_hash: sha256(fixture("shop-drawing.dxf")), reader_version: "dxf-3" });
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
    tableRows("drawing_revisions").find((r) => r.id === revId)!.file_size = 41 * 1024 * 1024;
    const body = await j(await post(drawingId, revId));
    expect(body.extraction).toMatchObject({ status: "unreadable" });
    expect(body.extraction.message).toMatch(/up to 40 MB/);
    const g = await j(await get(drawingId, revId));
    expect(g.file).toMatchObject({ tooLarge: true, cap: 40 * 1024 * 1024 });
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

describe("the drawable geometry (the Drawing view)", () => {
  const geometryPath = (drawingId: string, revId: string, tenant = T1) => `drawing-files/${tenant}/${drawingId}/${revId}/extraction/drawing.json`;
  async function stored(name = "plan.dxf", file = "shop-drawing.dxf") {
    const r = await makeDrawingWithFile(name, fixture(file));
    await post(r.drawingId, r.revId);
    return r;
  }

  it("the read stores one JSON file in the revision's own folder and records it in the header", async () => {
    const { drawingId, revId } = await stored();
    const obj = h.current.db.storageObjects.get(geometryPath(drawingId, revId));
    expect(obj?.contentType).toBe("application/json");
    const model = JSON.parse(obj!.content.toString("utf8"));
    expect(model).toMatchObject({ v: 1, readerVersion: "dxf-3", fileHash: sha256(fixture("shop-drawing.dxf")), simplified: false });
    expect(model.layouts.map((l: { name: string }) => l.name)).toEqual(["Model", "A1-SHEET", "A3-DETAIL"]);
    const ex = tableRows("drawing_extractions")[0];
    expect(ex.header).toMatchObject({ drawing: { path: `${T1}/${drawingId}/${revId}/extraction/drawing.json`, primitives: model.primitives, layouts: 3, simplified: false } });
    expect(tableRows("drawing_extract_items").every((i) => i.tenant_id === T1)).toBe(true);
    expect(h.current.db.objectsIn("drawing-files").filter((p) => p.includes("/extraction/"))).toHaveLength(1);
  });

  it("the geometry route streams it (private, with an ETag), and answers 304 to the same ETag", async () => {
    const { drawingId, revId } = await stored();
    const res = await getDrawing(drawingId, revId);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("cache-control")).toMatch(/private/);
    const body = await res.json();
    expect(body.layouts[0].geo.length).toBeGreaterThan(10);
    const etag = res.headers.get("etag")!;
    expect(etag).toContain(sha256(fixture("shop-drawing.dxf")));
    expect((await getDrawing(drawingId, revId, { "if-none-match": etag })).status).toBe(304);
    expect((await getDrawing(drawingId, revId, { "if-none-match": "W/\"other\"" })).status).toBe(200);
  });

  it("another workspace gets a 404 and nothing is read from storage", async () => {
    const { drawingId, revId } = await stored();
    h.current.state.tenantId = T2;
    const spy = vi.spyOn(h.current.db.storage, "from");
    expect((await getDrawing(drawingId, revId)).status).toBe(404);
    expect(spy).not.toHaveBeenCalled();
    h.current.state.tenantId = T1;
    expect((await getDrawing(drawingId, revId)).status).toBe(200);
  });

  it("a revision id from another workspace under my own drawing is a 404, and so is a workspace without the module or the view right", async () => {
    const mine = await stored();
    h.current.state.tenantId = T2;
    const other = await makeDrawingWithFile("other.dxf", fixture("metres.dxf"), "ZT-THEIRS-1");
    await post(other.drawingId, other.revId);
    expect((await getDrawing(other.drawingId, mine.revId)).status).toBe(404);
    h.current.state.tenantId = T1;
    h.current.state.features.drawing_register = false;
    expect((await getDrawing(mine.drawingId, mine.revId)).status).toBe(404);
    h.current.state.features.drawing_register = true;
    h.current.state.view = false;
    expect((await getDrawing(mine.drawingId, mine.revId)).status).toBe(404);
  });

  it("the path comes from the ids, never from the row: a path in the header that points into another workspace is ignored", async () => {
    const { drawingId, revId } = await stored();
    const secret = `drawing-files/${T2}/x/y/extraction/drawing.json`;
    h.current.db.storageObjects.set(secret, { content: Buffer.from(JSON.stringify({ v: 1, layouts: [], secret: true })) });
    const ex = tableRows("drawing_extractions")[0];
    (ex.header as Record<string, unknown>).drawing = { path: `${T2}/x/y/extraction/drawing.json`, primitives: 1, layouts: 1, simplified: false, bytes: 1 };
    const body = await (await getDrawing(drawingId, revId)).json();
    expect(body.secret).toBeUndefined();
    expect(body.fileHash).toBe(sha256(fixture("shop-drawing.dxf")));
  });

  it("an extraction from before the geometry existed re-reads once on the new reader version, without force", async () => {
    const { drawingId, revId } = await stored();
    const ex = tableRows("drawing_extractions")[0];
    ex.reader_version = "dxf-1";
    delete (ex.header as Record<string, unknown>).drawing;
    h.current.db.storageObjects.delete(geometryPath(drawingId, revId));
    expect((await getDrawing(drawingId, revId)).status).toBe(404);
    const again = await post(drawingId, revId);
    expect(again.status).toBe(201);
    expect((await j(again)).unchanged).toBe(false);
    expect(tableRows("drawing_extractions")[0]).toMatchObject({ reader_version: "dxf-3" });
    expect((await getDrawing(drawingId, revId)).status).toBe(200);
    expect((await j(await post(drawingId, revId))).unchanged).toBe(true);
  });

  it("the same file again does not rewrite the geometry", async () => {
    const { drawingId, revId } = await stored();
    h.current.db.storageObjects.set(geometryPath(drawingId, revId), { content: Buffer.from("marker") });
    expect((await j(await post(drawingId, revId))).unchanged).toBe(true);
    expect(h.current.db.storageObjects.get(geometryPath(drawingId, revId))!.content.toString()).toBe("marker");
  });

  it("when the geometry cannot be stored the read still completes, says so, and the geometry route answers 404", async () => {
    const r = await makeDrawingWithFile("plan.dxf", fixture("shop-drawing.dxf"));
    h.current.db.failUploads = true;
    const res = await post(r.drawingId, r.revId);
    expect(res.status).toBe(201);
    const ex = (await j(res)).extraction;
    expect(ex.status).toBe("read");
    expect(ex.header.drawing).toBeNull();
    expect(ex.warnings.join(" ")).toMatch(/Drawing view could not be stored/);
    expect(tableRows("drawing_extract_items").length).toBeGreaterThan(90);
    expect((await getDrawing(r.drawingId, r.revId)).status).toBe(404);
  });

  it("a file with nothing to draw, and a DWG, have no geometry", async () => {
    const empty = await makeDrawingWithFile("empty.dxf", Buffer.from("0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n"), "ZT-EMPTY-1");
    expect((await post(empty.drawingId, empty.revId)).status).toBe(201);
    expect((await getDrawing(empty.drawingId, empty.revId)).status).toBe(404);
    const dwg = await makeDrawingWithFile("plan.dwg", fixture("drawing.dwg"), "ZT-DWG-1");
    await post(dwg.drawingId, dwg.revId);
    expect((await getDrawing(dwg.drawingId, dwg.revId)).status).toBe(404);
    expect((await getDrawing("00000000-0000-4000-8000-0000000000aa", "00000000-0000-4000-8000-0000000000bb")).status).toBe(404);
  });

  it("every row read from one shape comes back by handle: its own rows and what it owns, from this workspace only", async () => {
    const { drawingId, revId } = await stored();
    tableRows("drawing_extract_items").push({ id: "stray", tenant_id: T2, extraction_id: tableRows("drawing_extractions")[0].id, seq: 1, item_group: "text", key: "x", text_value: "other tenant", value: {}, source: { handle: "A101" }, confidence: "high", confidence_reason: "x" });
    const body = await j(await get(drawingId, revId, "?handle=A101"));
    expect(body.items.map((i: { key: string }) => i.key)).toEqual(["MARK", "TYPE", "PIECES", "VOLUME", "WEIGHT"]);
    expect(body.items.every((i: { source: { parent?: string } }) => i.source.parent === "A101")).toBe(true);
    expect(body.total).toBe(5);
    const own = await j(await get(drawingId, revId, "?handle=C301"));
    expect(own.items.map((i: { key: string }) => i.key)).toEqual(["TEXT"]);
    expect((await j(await get(drawingId, revId, "?handle=ZZZZ"))).items).toEqual([]);
    expect((await j(await get(drawingId, revId, "?handle=A101%27%2C%20x"))).items).toEqual([]);
    h.current.state.tenantId = T2;
    expect((await get(drawingId, revId, "?handle=A101")).status).toBe(404);
  });
});

describe("who is who", () => {
  it("uses ids from the harness (guards against a typo in the fixtures above)", () => {
    expect([T1, T2, U_PREP].every((x) => typeof x === "string")).toBe(true);
  });
});
