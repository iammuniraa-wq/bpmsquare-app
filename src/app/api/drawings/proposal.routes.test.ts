import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { T1, T2, U_OTHER, makeHarness, sha256, type Harness } from "@/lib/drawings/testing/harness";
import { PCBS_CAD_MAPPING } from "@/extensions/pcbs/cadMapping";
import { sheetFixture } from "@/lib/cad/testing/sheetFixture";
import { productDxf, rebarDxf } from "@/lib/cad/testing/dxfSheetFixture";

// The Review routes (migration 0269) on an in-memory workspace. The text reader is replaced by the stored text layers of the two PCBS sample sheets
// (the client's PDFs are not in the repository); everything after it is the real code: sibling lookup, proposal, checks, storage, edits, log.

const h = vi.hoisted(() => ({ current: null as unknown as Harness, mapping: true, aiCalls: 0 }));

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
vi.mock("@/extensions/registry", () => ({ getExtension: async () => ({ cadMappingDefaults: () => (h.mapping ? PCBS_CAD_MAPPING : null) }) }));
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
import { GET as extractionGet } from "./[id]/revisions/[revId]/extraction/route";

const json = (method: string, body?: unknown) => new NextRequest(new URL("http://internal.invalid/x"), { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = <P extends Record<string, string>>(p: P) => ({ params: Promise.resolve(p) });
const j = async (res: Response) => (await res.json().catch(() => ({}))) as Record<string, any>;
const pdf = (marker: string) => Buffer.from(`%PDF-1.7\n%${marker}%\n1 0 obj\n<<>>\nendobj\n`);
const rows = (t: string) => h.current.rows(t);

async function upload(drawingNo: string, name: string, marker: string): Promise<{ drawingId: string; revId: string }> {
  const d = await j(await createPost(json("POST", { drawing_no: drawingNo, title: "Precast element" })));
  const revId = d.revision.id as string;
  const content = pdf(marker);
  h.current.db.storageObjects.set(`drawing-files/${h.current.state.tenantId}/${d.id}/${revId}/${name}`, { content });
  const fin = await finalizePost(json("POST", { name, sha256: sha256(content) }), ctx({ id: d.id, revId }));
  expect(fin.status).toBe(200);
  return { drawingId: d.id as string, revId };
}
const get = (a: { drawingId: string; revId: string }) => proposalGet(json("GET"), ctx({ id: a.drawingId, revId: a.revId }));
const post = (a: { drawingId: string; revId: string }, body?: unknown) => proposalPost(json("POST", body), ctx({ id: a.drawingId, revId: a.revId }));
const patch = (a: { drawingId: string; revId: string }, body: unknown) => proposalPatch(json("PATCH", body), ctx({ id: a.drawingId, revId: a.revId }));
const element = () => rows("drawing_revision_elements").filter((r) => String(r.model_uid).startsWith("cad:"));

let main: { drawingId: string; revId: string };
let reb: { drawingId: string; revId: string };

beforeEach(async () => {
  h.current = makeHarness();
  h.mapping = true; h.aiCalls = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  main = await upload("V2C-IPL-1001", "V2C-IPL-1001-C-EXTERNAL WALL.pdf", "MAIN");
  reb = await upload("V2C-IPL-1001R", "V2C-IPL-1001R.pdf", "REBAR");
});

describe("proposing a product from its sheets", () => {
  it("reads the main sheet and its rebar drawing and stores one proposal row for this workspace", async () => {
    const res = await post(main);
    expect(res.status).toBe(201);
    const p = (await j(res)).proposal;
    expect(p).toMatchObject({ base: "V2C-IPL-1001", type: "IPL", sources: { main: { drawing_no: "V2C-IPL-1001" }, rebar: { drawing_no: "V2C-IPL-1001R" } } });
    expect(p.lines.some((l: any) => l.kind === "rebar" && l.status === "mapped")).toBe(true);
    expect(p.lines.find((l: any) => l.kind === "concrete").status).toBe("mix_needed");
    const el = element();
    expect(el).toHaveLength(1);
    expect(el[0]).toMatchObject({ tenant_id: T1, revision_id: main.revId, drawing_id: main.drawingId, model_uid: "cad:V2C-IPL-1001", element_code: "V2C-IPL-1001", element_type: "IPL", qty: 1, volume_m3: 3.92, weight_t: 9.8 });
    expect((el[0].checks as unknown[]).length).toBeGreaterThan(5);
    const ex = rows("drawing_extractions");
    expect(ex.map((e) => e.reader)).toEqual(["pdf_ai", "pdf_ai"]);
    expect(ex.every((e) => e.tenant_id === T1)).toBe(true);
    expect(rows("drawing_extract_items").length).toBeGreaterThan(40);
    expect(h.current.state.memberWrites).toEqual([]);
    expect(h.current.state.changes.some((c) => c.changes?.[0]?.field.startsWith("Proposed product V2C-IPL-1001"))).toBe(true);
  });

  it("answers the Review view with this product and the products of the same scope", async () => {
    await post(main);
    const a = await j(await get(main));
    expect(a).toMatchObject({ available: true, canRun: true, draft: true, pdf: true });
    expect(a.proposal.base).toBe("V2C-IPL-1001");
    expect(a.products).toHaveLength(1);
    expect(a.products[0].summary).toMatchObject({ required_qty: 1, volume_m3: 3.92, weight_t: 9.8 });
  });

  it("Everything read serves the sheet reading for a PDF revision", async () => {
    await post(main);
    const res = await extractionGet(json("GET"), ctx({ id: main.drawingId, revId: main.revId }));
    const body = await j(res);
    expect(body.file.pdf).toBe(true);
    expect(body.extraction).toMatchObject({ reader: "pdf_ai", status: "read" });
  });

  it("reading again keeps what a person changed", async () => {
    const p = (await j(await post(main))).proposal;
    const mesh = p.lines.find((l: any) => l.kind === "mesh");
    expect((await patch(main, { path: `line.${mesh.id}.qty`, value: 12 })).status).toBe(200);
    const again = (await j(await post(main, { force: true }))).proposal;
    expect(again.lines.find((l: any) => l.id === mesh.id)).toMatchObject({ qty: 12, edited: true });
    expect(element()).toHaveLength(1);
  });

  it("Read with AI fills the mesh from the quoted note and marks it as read by the model", async () => {
    const res = await post(main, { ai: true });
    expect(res.status).toBe(201);
    expect(h.aiCalls).toBe(1);
    const p = (await j(res)).proposal;
    expect(p.reader).toBe("text+ai");
    const mesh = p.lines.find((l: any) => l.kind === "mesh");
    expect(mesh.origin).toBe("ai");
    expect(mesh.evidence[0]).toMatchObject({ origin: "ai", verified: true });
  });

  it("the plain read never calls the model", async () => {
    await post(main);
    expect(h.aiCalls).toBe(0);
  });
});

describe("editing and accepting", () => {
  it("a typed code and quantity map the line; each change is logged with who and what", async () => {
    const p = (await j(await post(main))).proposal;
    const mesh = p.lines.find((l: any) => l.kind === "mesh");
    const before = h.current.state.changes.length;
    expect((await patch(main, { path: `line.${mesh.id}.sku`, value: "0104000017" })).status).toBe(200);
    const res = await patch(main, { path: `line.${mesh.id}.qty`, value: 12 });
    const q = (await j(res)).proposal.lines.find((l: any) => l.id === mesh.id);
    expect(q).toMatchObject({ sku: "0104000017", qty: 12, status: "mapped", edited: true });
    expect(h.current.state.changes.slice(before).map((c) => c.changes?.[0]?.to)).toEqual(["0104000017", 12]);
    expect((element()[0].proposal as { edits: unknown[] }).edits).toHaveLength(2);
  });

  it("an edit of a value read by the model is logged as via AI", async () => {
    const p = (await j(await post(main, { ai: true }))).proposal;
    const mesh = p.lines.find((l: any) => l.kind === "mesh");
    await patch(main, { path: `line.${mesh.id}.qty`, value: 5 });
    const last = h.current.state.changes[h.current.state.changes.length - 1];
    expect(String(last.changes?.[0]?.from)).toMatch(/via AI/);
  });

  it("a headline value can be corrected and the checks follow", async () => {
    await post(main);
    const res = await patch(main, { path: "spec.weight_t", value: 20 });
    const p = (await j(res)).proposal;
    expect(p.spec.weight_t).toMatchObject({ value: 20, evidence: { origin: "user" } });
    expect(p.checks.find((c: any) => c.id === "weight").status).toBe("fail");
    expect(element()[0].weight_t).toBe(20);
  });

  it("accepting is recorded, logged and can be withdrawn", async () => {
    await post(main);
    const p = (await j(await patch(main, { accept: true }))).proposal;
    expect(p.accepted).toMatchObject({ by: h.current.state.user.id });
    expect(h.current.state.changes[h.current.state.changes.length - 1].changes?.[0]).toMatchObject({ from: "not accepted", to: "accepted" });
    expect((await j(await patch(main, { accept: false }))).proposal.accepted).toBeNull();
  });

  it("refuses what is not editable or not sane", async () => {
    const p = (await j(await post(main))).proposal;
    const line = p.lines[0].id;
    expect((await patch(main, { path: "spec.fc_mpa", value: 50 })).status).toBe(422);
    expect((await patch(main, { path: "spec.volume_m3", value: -1 })).status).toBe(422);
    expect((await patch(main, { path: "spec.volume_m3", value: "abc" })).status).toBe(422);
    expect((await patch(main, { path: `line.${line}.qty`, value: 0 })).status).toBe(422);
    expect((await patch(main, { path: `line.${line}.sku`, value: "<script>" })).status).toBe(422);
    expect((await patch(main, { path: "line.nope.qty", value: 3 })).status).toBe(404);
    expect((await patch(main, { path: "evil", value: 3 })).status).toBe(422);
    expect((element()[0].proposal as { edits: unknown[] }).edits).toEqual([]);
  });

  it("a proposal has to exist before it can be edited", async () => {
    expect((await patch(main, { accept: true })).status).toBe(404);
  });
});

describe("what is not proposed", () => {
  it("the rebar drawing and the extra sheets point back to the main drawing", async () => {
    const res = await post(reb);
    expect(res.status).toBe(422);
    expect((await j(res)).error).toMatch(/rebar drawing of V2C-IPL-1001/);
    expect(element()).toHaveLength(0);
  });

  it("an MEP drawing is skipped with the reason", async () => {
    const mep = await upload("V2C-MEP-0010", "V2C-MEP-0010.pdf", "MAIN");
    const res = await post(mep);
    expect(res.status).toBe(422);
    expect((await j(res)).error).toMatch(/MEP/);
  });

  it("only a draft revision takes a proposal", async () => {
    rows("drawing_revisions").find((r) => r.id === main.revId)!.status = "in_review";
    const res = await post(main);
    expect(res.status).toBe(409);
    expect(element()).toHaveLength(0);
    expect((await j(await get(main))).draft).toBe(false);
  });

  it("a PDF with no text layer is not guessed at without the model", async () => {
    const scan = await upload("V2C-IPL-2001", "scan.pdf", "NOTEXT");
    const res = await post(scan);
    expect(res.status).toBe(422);
    expect((await j(res)).noText).toBe(true);
    expect(element()).toHaveLength(0);
  });

  it("without a rebar drawing the product still proposes and says so", async () => {
    rows("drawings").find((d) => d.id === reb.drawingId)!.drawing_no = "V2C-IPL-1099R";
    const p = (await j(await post(main))).proposal;
    expect(p.sources.rebar).toBeNull();
    expect(p.checks.find((c: any) => c.id === "rebar_drawing").status).toBe("warn");
  });
});

describe("workspaces stay apart", () => {
  it("a revision of another workspace is a 404 that writes nothing", async () => {
    h.current.state.tenantId = T2;
    for (const r of [await get(main), await post(main), await patch(main, { accept: true })]) expect(r.status).toBe(404);
    expect(element()).toHaveLength(0);
    expect(rows("drawing_extractions")).toHaveLength(0);
  });

  it("a rebar drawing with the same number in another workspace is never used", async () => {
    rows("drawings").find((d) => d.id === reb.drawingId)!.tenant_id = T2;
    const p = (await j(await post(main))).proposal;
    expect(p.sources.rebar).toBeNull();
  });

  it("a rebar drawing filed under another project is not this product's", async () => {
    rows("drawings").find((d) => d.id === reb.drawingId)!.project_id = "d0000000-0000-4000-8000-0000000000aa";
    expect((await j(await post(main))).proposal.sources.rebar).toBeNull();
  });

  it("a workspace whose extension has no reading rules has no Review view", async () => {
    h.mapping = false;
    for (const r of [await get(main), await post(main), await patch(main, { accept: true })]) expect(r.status).toBe(404);
    expect(element()).toHaveLength(0);
  });
});

describe("access and a pending migration", () => {
  it("a member who can only view reads, and cannot write", async () => {
    await post(main);
    h.current.state.edit = false;
    h.current.state.user = { id: U_OTHER, email: "o@t1.test" };
    expect((await get(main)).status).toBe(200);
    expect((await post(main)).status).toBe(403);
    expect((await patch(main, { accept: true })).status).toBe(403);
  });

  it("a workspace without the drawing register gets a 404", async () => {
    h.current.state.features.drawing_register = false;
    expect((await get(main)).status).toBe(404);
  });

  it("while 0269 is pending the view says so and nothing crashes", async () => {
    h.current.db.missingColumns.drawing_revision_elements = new Set(["proposal"]);
    const a = await j(await get(main));
    expect(a).toMatchObject({ available: false, proposal: null });
    const res = await post(main);
    expect(res.status).toBe(503);
    expect((await j(res)).needsDatabaseUpdate).toBe(true);
    expect((await patch(main, { accept: true })).status).toBe(503);
  });
});

describe("proposing a product from DXF sheets", () => {
  async function uploadDxf(drawingNo: string, name: string, text: string) {
    const d = await j(await createPost(json("POST", { drawing_no: drawingNo, title: "Precast element" })));
    const revId = d.revision.id as string;
    const content = Buffer.from(text);
    h.current.db.storageObjects.set(`drawing-files/${h.current.state.tenantId}/${d.id}/${revId}/${name}`, { content });
    const fin = await finalizePost(json("POST", { name, sha256: sha256(content) }), ctx({ id: d.id, revId }));
    expect(fin.status).toBe(200);
    return { drawingId: d.id as string, revId };
  }

  it("reads the main and rebar DXF into the same proposal and says which file it came from", async () => {
    const m = await uploadDxf("ZT-IPL-7001", "ZT-IPL-7001.dxf", productDxf());
    await uploadDxf("ZT-IPL-7001R", "ZT-IPL-7001R.dxf", rebarDxf());
    const res = await post(m);
    expect(res.status).toBe(201);
    const p = (await j(res)).proposal;
    expect(p).toMatchObject({ base: "ZT-IPL-7001", type: "IPL", files: { main: "dxf", rebar: "dxf" } });
    expect(p.lines.some((l: any) => l.kind === "rebar")).toBe(true);
    expect(rows("drawing_extractions").every((e) => e.reader === "pdf_ai" && e.tenant_id === T1)).toBe(true);
    expect((await j(await get(m))).file).toBe("dxf");
    const ex = await j(await extractionGet(json("GET"), ctx({ id: m.drawingId, revId: m.revId })));
    expect(ex.review).toBe(true);
  });

  it("refuses the model on a DXF, which is read from its own texts", async () => {
    const m = await uploadDxf("ZT-IPL-7001", "ZT-IPL-7001.dxf", productDxf());
    expect((await post(m, { ai: true })).status).toBe(422);
  });
});
