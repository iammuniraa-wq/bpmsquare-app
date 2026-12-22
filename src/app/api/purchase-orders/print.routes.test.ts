import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { fakeDb, type Row } from "@/lib/marketing/testFakeDb";

let db: ReturnType<typeof fakeDb>;
let owns = true;
const rendered: { html: string }[] = [];
const sent: { to: string[]; attachments: { filename: string }[] }[] = [];
const tenant = { id: "t1", slug: "acme", name: "Acme Trading", is_demo: false, config: { currency: "SAR", tax: { label: "VAT", rate: 15, inclusive: false } }, company_info: {} };

vi.mock("@/lib/supabase-server", () => ({
  requireTenantUser: async () => ({ supabase: db.client, tenantId: "t1", userId: "u1", role: "admin" }),
  createAdminSupabase: () => db.client,
  getAuthUser: async () => ({ id: "u1", email: "u@x.test" }),
}));
vi.mock("@/lib/tenant", () => ({ getTenant: async () => tenant }));
vi.mock("@/lib/objectFeatures", () => ({ assertObjectFeature: async () => (owns ? null : Response.json({ error: "Not found" }, { status: 404 })) }));
vi.mock("@/lib/changeLog", () => ({ logChange: async () => {} }));
vi.mock("@/lib/pdf/renderPdf", () => ({ PdfBusyError: class extends Error {}, renderPdf: async (s: { source: { html: string } }) => { rendered.push({ html: s.source.html }); return Buffer.from("%PDF-test"); } }));
vi.mock("resend", () => ({ Resend: class { emails = { send: async (m: (typeof sent)[number]) => { sent.push(m); return { error: null }; } }; } }));

const pdfRoute = await import("./[id]/pdf/route");
const emailRoute = await import("./[id]/email/route");

const po = (over: Row = {}): Row => ({ id: "po1", tenant_id: "t1", ref: "PO-2026-0001", supplier_id: "s1", status: "sent", order_date: "2026-08-31", expected_date: null, total: 100, ...over });
function seed(order: Row) {
  db = fakeDb({
    purchase_orders: [order],
    purchase_order_lines: [{ id: "l1", tenant_id: "t1", po_id: "po1", sl_no: 1, description: "Cement", uom: "Bag", qty_ordered: 4, rate: 25, amount: 100, inventory_item_id: "i1" }],
    suppliers: [{ id: "s1", tenant_id: "t1", name: "Gulf Steel", email: "sales@gulf.test" }],
    inventory_items: [{ id: "i1", tenant_id: "t1", sku: "CEM-42" }],
    tenant_users: [], email_log: [],
  }, { copyReads: true });
}
const ctx = { params: Promise.resolve({ id: "po1" }) };
const get = (q = "") => new NextRequest(`http://acme.example.com/api/purchase-orders/po1/pdf${q}`);
const prevKey = process.env.RESEND_API_KEY;

beforeEach(() => { owns = true; rendered.length = 0; sent.length = 0; process.env.RESEND_API_KEY = "test"; seed(po()); });
afterEach(() => { if (prevKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = prevKey; });

describe("purchase order PDF", () => {
  it("prints an order without any 0290 column, taking the code from the stock item", async () => {
    const res = await pdfRoute.GET(get(), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('inline; filename="PO-2026-0001.pdf"');
    expect(rendered[0].html).toContain("CEM-42");
    expect(rendered[0].html).toContain("115.00");
    expect((await pdfRoute.GET(get("?download=1"), ctx)).headers.get("content-disposition")).toContain("attachment");
  });
  it("never prints another workspace's order, or without the module", async () => {
    seed(po({ tenant_id: "t2" }));
    expect((await pdfRoute.GET(get(), ctx)).status).toBe(404);
    seed(po());
    owns = false;
    expect((await pdfRoute.GET(get(), ctx)).status).toBe(404);
    expect(rendered).toHaveLength(0);
  });
});

describe("purchase order email", () => {
  const post = (body: unknown = {}) => new NextRequest("http://acme.example.com/x", { method: "POST", body: JSON.stringify(body) });
  it("sends the PDF to the supplier and logs it", async () => {
    const res = await emailRoute.POST(post(), ctx);
    expect(res.status).toBe(200);
    expect(sent[0].to).toEqual(["sales@gulf.test"]);
    expect(sent[0].attachments[0].filename).toBe("PO-2026-0001.pdf");
    expect(db.tables.email_log[0]).toMatchObject({ tenant_id: "t1", kind: "purchase_order", related_object_id: "po1" });
  });
  it("sends extra files beside the PDF and refuses a wrong type, too many or too large", async () => {
    const form = (files: File[]) => {
      const f = new FormData();
      f.set("email", "buyer@gulf.test");
      f.set("subject", "PO");
      for (const x of files) f.append("files", x);
      return new NextRequest("http://acme.example.com/x", { method: "POST", body: f });
    };
    const res = await emailRoute.POST(form([new File(["a"], "drawing 1.pdf"), new File(["b"], "../spec.xlsx")]), ctx);
    expect(res.status).toBe(200);
    expect(sent[0].to).toEqual(["buyer@gulf.test"]);
    expect(sent[0].attachments.map((a) => a.filename)).toEqual(["PO-2026-0001.pdf", "drawing 1.pdf", "spec.xlsx"]);
    expect((await emailRoute.POST(form([new File(["x"], "run.exe")]), ctx)).status).toBe(400);
    expect((await emailRoute.POST(form(Array.from({ length: 6 }, (_, i) => new File(["x"], `f${i}.pdf`))), ctx)).status).toBe(400);
    expect((await emailRoute.POST(form([new File([new Uint8Array(4 * 1024 * 1024 + 1)], "big.pdf")]), ctx)).status).toBe(400);
    expect(sent).toHaveLength(1);
  });
  it("does not send a cancelled order", async () => {
    seed(po({ status: "cancelled" }));
    expect((await emailRoute.POST(post(), ctx)).status).toBe(409);
    expect(sent).toHaveLength(0);
  });
});
