import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type Row } from "@/lib/marketing/testFakeDb";

// Workspace A's own row, pointing at workspace B's file, must never make the server read, sign, copy or remove it.
// Each case runs the real route or library with a storage that records every call.

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ID = "00000000-0000-4000-8000-000000000001";
const ID2 = "00000000-0000-4000-8000-000000000002";

/** The ways a row could name B's file from inside A. `own` is the folder the code expects under A. */
const hostile = (own: string) => [
  `${B}/${own}/secret.pdf`,
  `${A}/${own}/../../${B}/${own}/secret.pdf`,
  `${A}/${own}/%2e%2e/%2e%2e/${B}/${own}/secret.pdf`,
  `${A}/${own}/..\\..\\${B}\\secret.pdf`,
];

let db: ReturnType<typeof fakeDb>;
const touched: { op: string; bucket: string; paths: string[] }[] = [];

const bucket = (name: string) => ({
  upload: async (path: string) => { touched.push({ op: "upload", bucket: name, paths: [path] }); return { error: null }; },
  download: async (path: string) => { touched.push({ op: "download", bucket: name, paths: [path] }); return { data: new Blob(["x"]), error: null }; },
  createSignedUrl: async (path: string) => { touched.push({ op: "sign", bucket: name, paths: [path] }); return { data: { signedUrl: `https://signed.example/${path}` }, error: null }; },
  remove: async (paths: string[]) => { touched.push({ op: "remove", bucket: name, paths }); return { error: null }; },
  copy: async (from: string, to: string) => { touched.push({ op: "copy", bucket: name, paths: [from, to] }); return { error: null }; },
  getPublicUrl: (path: string) => ({ data: { publicUrl: `https://p.supabase.co/storage/v1/object/public/${name}/${path}` } }),
});
const admin = () => ({ from: (t: string) => db.client.from(t), storage: { from: bucket }, auth: { admin: { getUserById: async () => ({ data: { user: null } }) } } });

vi.mock("@/lib/supabase-server", () => ({
  requireTenantUser: async () => ({ supabase: db.client, tenantId: A, userId: "u1", role: "admin" }),
  createAdminSupabase: () => admin(),
  getAuthUser: async () => ({ id: "u1", email: "u@a.test" }),
}));
vi.mock("@/lib/tenant", () => ({ tenantHasFeature: async () => true, getTenant: async () => ({ id: A, config: {}, features: {} }) }));
vi.mock("@/lib/changeLog", async () => ({ ...(await vi.importActual<typeof import("@/lib/changeLog")>("@/lib/changeLog")), logChange: async () => {} }));
vi.mock("@/lib/rfq/server", () => ({
  rfqAccess: async () => ({ admin: admin(), tenantId: A }),
  errorResponse: (e: unknown) => new Response(String(e), { status: 500 }),
  ATTACHMENT_BUCKET: "quote-attachments",
}));
vi.mock("@/lib/inbox/server", () => ({ ATTACHMENT_BUCKET: "inbox-attachments", loadEmailForViewer: async () => ({ id: "m1" }), isMissingRelation: () => false }));
vi.mock("@/lib/wfm/face", () => ({ deleteFaces: async () => {} }));

const sqOne = await import("@/app/api/standard-quotes/[id]/attachments/[attId]/route");
const sqLines = await import("@/app/api/standard-quotes/[id]/attachments/[attId]/lines/route");
const sqAll = await import("@/app/api/standard-quotes/[id]/attachments/route");
const soOne = await import("@/app/api/sales-orders/[id]/attachments/[aid]/route");
const soOrder = await import("@/app/api/sales-orders/[id]/route");
const photos = await import("@/app/api/cases/[id]/photos/route");
const rfqFile = await import("@/app/api/rfqs/[id]/attachments/route");
const inboxFiles = await import("@/lib/inbox/files");
const convert = await import("@/lib/inbox/convert");
const drawing = await import("@/lib/estimator/drawing/server");
const room = await import("@/lib/tender/roomServer");
const face = await import("@/lib/wfm/faceEnrollment");
const photo = await import("@/lib/wfm/profilePhoto");

const seed = (tables: Record<string, Row[]>) => { db = fakeDb(tables, { copyReads: true }); };
const req = (url = "http://x", init?: RequestInit) => new Request(url, init) as never;
const json = (method: string, body: unknown) => req("http://x", { method, body: JSON.stringify(body) });
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const storagePaths = () => touched.flatMap((t) => t.paths);

beforeEach(() => { touched.length = 0; seed({}); });

describe("Standard Quote attachments", () => {
  const rows = (storage_path: string) => ({
    standard_quotes: [{ id: ID, tenant_id: A, ref: "SQ-1", status: "draft" }],
    standard_quote_attachments: [{ id: ID2, tenant_id: A, standard_quote_id: ID, file_name: "boq.xlsx", storage_path }],
  });

  it.each(hostile(ID))("download, line import and delete never touch %s", async (path) => {
    seed(rows(path));
    expect((await sqOne.GET(req(), params({ id: ID, attId: ID2 }))).status).toBe(404);
    expect((await sqLines.POST(json("POST", { mode: "preview" }), params({ id: ID, attId: ID2 }))).status).toBe(404);
    expect((await sqAll.DELETE(json("DELETE", { attachment_id: ID2 }), params({ id: ID }))).status).toBe(200);
    expect(touched).toEqual([]);
    expect(db.tables.standard_quote_attachments).toEqual([]);
  });

  it("still serves and removes the quote's own file", async () => {
    const own = `${A}/${ID}/f.xlsx`;
    seed(rows(own));
    expect((await sqOne.GET(req(), params({ id: ID, attId: ID2 }))).status).toBe(302);
    await sqAll.DELETE(json("DELETE", { attachment_id: ID2 }), params({ id: ID }));
    expect(touched.map((t) => [t.op, t.paths[0]])).toEqual([["sign", own], ["remove", own]]);
  });
});

describe("Sales order attachments", () => {
  const rows = (ref: string) => ({
    sales_orders: [{ id: ID, tenant_id: A, ref: "SO-1", origin: "bpmsquare", status: "draft", account_id: "a1" }],
    sales_order_attachments: [{ id: ID2, tenant_id: A, order_id: ID, type: "file", kind: "other", name: "po.pdf", ref }],
    connector_links: [],
  });

  it.each(hostile(ID))("download, delete and order delete never touch %s", async (path) => {
    seed(rows(path));
    expect((await soOne.GET(req(), params({ id: ID, aid: ID2 }))).status).toBe(404);
    expect((await soOrder.DELETE(req(), params({ id: ID }))).status).toBe(204);
    seed(rows(path));
    expect((await soOne.DELETE(req(), params({ id: ID, aid: ID2 }))).status).toBe(200);
    expect(touched).toEqual([]);
  });

  it("still serves and removes the order's own file", async () => {
    const own = `${A}/${ID}/f.pdf`;
    seed(rows(own));
    expect((await soOne.GET(req(), params({ id: ID, aid: ID2 }))).status).toBe(302);
    expect((await soOne.DELETE(req(), params({ id: ID, aid: ID2 }))).status).toBe(200);
    expect(touched.map((t) => [t.op, t.paths[0]])).toEqual([["sign", own], ["remove", own]]);
    expect(db.tables.sales_order_attachments).toEqual([]);
  });
});

describe("Case photos", () => {
  const publicUrl = (p: string) => `https://p.supabase.co/storage/v1/object/public/case-photos/${p}`;
  const rows = (url: string) => ({
    service_cases: [{ id: ID, tenant_id: A, ref: "CS-1" }],
    case_photos: [{ id: ID2, tenant_id: A, case_id: ID, url, stage: "intake", caption: "" }],
  });

  it.each(hostile(ID))("delete removes the row but never %s", async (path) => {
    seed(rows(publicUrl(path)));
    expect((await photos.DELETE(json("DELETE", { photoId: ID2 }), params({ id: ID }))).status).toBe(200);
    expect(touched).toEqual([]);
    expect(db.tables.case_photos).toEqual([]);
  });

  it("removes the case's own photo, an older one with a space in its name included", async () => {
    seed(rows(publicUrl(`${A}/${ID}/17-abcd.IMG%202041`)));
    await photos.DELETE(json("DELETE", { photoId: ID2 }), params({ id: ID }));
    expect(touched).toEqual([{ op: "remove", bucket: "case-photos", paths: [`${A}/${ID}/17-abcd.IMG 2041`] }]);
  });

  it("an upload's file name cannot steer where it is stored", async () => {
    seed({ service_cases: [{ id: ID, tenant_id: A, ref: "CS-1" }], case_photos: [] });
    const form = new FormData();
    form.set("file", new File([new Uint8Array(4)], `x./%2e%2e/%2e%2e/%2e%2e/${B}/planted`, { type: "image/png" }));
    expect((await photos.POST(req("http://x", { method: "POST", body: form }), params({ id: ID }))).status).toBe(201);
    expect(storagePaths()).toHaveLength(1);
    expect(storagePaths()[0]).toMatch(new RegExp(`^${A}/${ID}/\\d+-u1\\.png$`));
  });
});

describe("RFQ attachments", () => {
  it.each(hostile(`rfq/${ID}`))("a message naming %s is not signed", async (path) => {
    seed({ rfq_messages: [{ tenant_id: A, rfq_id: ID, attachments: [{ path, filename: "q.pdf" }] }] });
    const url = `http://x/api?path=${encodeURIComponent(path)}`;
    const res = await rfqFile.GET({ nextUrl: new URL(url) } as never, params({ id: ID }));
    expect(res.status).toBe(404);
    expect(touched).toEqual([]);
  });
});

describe("Inbox files", () => {
  it.each(hostile("inbox/m1"))("neither a message file nor a record file signs %s", async (path) => {
    seed({
      inbound_email_attachments: [{ id: ID, tenant_id: A, email_id: "m1", file_name: "a.pdf", storage_path: path }],
      record_files: [{ id: ID2, tenant_id: A, object_type: "cases", file_name: "a.pdf", storage_path: path }],
    });
    expect(await inboxFiles.attachmentLink({ admin: admin() as never, tenantId: A, viewer: {} as never }, ID)).toBeNull();
    expect(await inboxFiles.recordFileLink(admin() as never, A, ID2)).toBeNull();
    expect(touched).toEqual([]);
  });

  it.each(hostile("inbox/m1"))("conversion does not copy %s onto a record", async (path) => {
    seed({ inbound_email_attachments: [{ id: ID, tenant_id: A, email_id: "m1", file_name: "a.pdf", storage_path: path, ext: "pdf", size_bytes: 1 }] });
    for (const objectType of ["cases", "standard_quotes"] as const) {
      expect(await convert.copyAttachmentsToRecord(admin() as never, { tenantId: A, emailId: "m1", objectType, objectId: ID2, actorId: null })).toEqual({ copied: 0, total: 1 });
    }
    expect(touched).toEqual([]);
  });

  it.each(hostile("inbox/m1"))("a drawing is not read from %s", async (path) => {
    seed({ inbound_email_attachments: [{ id: ID2, tenant_id: A, email_id: ID, file_name: "a.dxf", storage_path: path, size_bytes: 1 }] });
    const r = await drawing.loadDxfAttachment({ admin: admin() as never, tenantId: A, viewer: {} as never }, ID, ID2);
    expect(r.ok).toBe(false);
    expect(touched).toEqual([]);
  });
});

describe("Deal Room and face enrolment", () => {
  it.each(hostile(ID))("a room file naming %s is not signed", async (path) => {
    seed({
      deal_room_files: [{ id: ID2, tenant_id: A, room_id: ID, message_id: "msg", file_name: "a.pdf", storage_path: path }],
      deal_room_messages: [{ id: "msg", tenant_id: A, deleted_at: null }],
    });
    expect(await room.roomFileLink(admin() as never, A, ID, ID2)).toBeNull();
    expect(touched).toEqual([]);
  });

  it("revoking removes only this workspace's enrolment photos", async () => {
    const own = `${A}/face-enroll/e1/ok.jpg`;
    seed({ wfm_face_enrollments: [{ id: ID, tenant_id: A, employee_id: "e1", status: "active", provider_face_ids: [], photo_paths: [own, ...hostile("face-enroll/e1"), `${A}/e1/2026-08/selfie.jpg`] }] });
    await face.revokeFaceEnrollment(admin() as never, A, "e1");
    expect(touched).toEqual([{ op: "remove", bucket: "wfm", paths: [own] }]);
  });

  it.each(hostile("profile-photo/e1"))("a profile photo row naming %s is never read, replaced or removed", async (path) => {
    seed({ wfm_employee_photos: [{ employee_id: "e1", tenant_id: A, storage_path: path, thumb_path: path }] });
    expect(await photo.readProfilePhoto(admin() as never, A, "e1", "full")).toBeNull();
    expect(await photo.readProfilePhoto(admin() as never, A, "e1", "thumb")).toBeNull();
    await photo.removeProfilePhoto(admin() as never, A, "e1");
    expect(touched).toEqual([]);
  });

  it("removing a profile photo leaves the face-enrolment folder alone", async () => {
    const own = `${A}/profile-photo/e1/p.webp`;
    seed({ wfm_employee_photos: [{ employee_id: "e1", tenant_id: A, storage_path: own, thumb_path: `${A}/face-enroll/e1/f.jpg` }] });
    await photo.removeProfilePhoto(admin() as never, A, "e1");
    expect(touched).toEqual([{ op: "remove", bucket: "wfm", paths: [own] }]);
  });
});
