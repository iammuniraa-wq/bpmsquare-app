import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDb } from "@/lib/inbox/testing/memoryDb";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const OPP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OPP_OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const Q1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const Q_OTHER_DEAL = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const h = vi.hoisted(() => ({ changes: [] as Record<string, unknown>[], closes: [] as Record<string, unknown>[], closeStatus: "closed" as string, tender: null as unknown }));

vi.mock("@/lib/changeLog", () => ({ logChange: async (_s: unknown, p: Record<string, unknown>) => { h.changes.push(p); } }));
vi.mock("./closeDeal", () => ({
  closeOpportunityAsWon: async (_a: unknown, args: Record<string, unknown>) => { h.closes.push(args); return { status: h.closeStatus }; },
}));
vi.mock("@/lib/tender/server", () => ({ tenderForDeal: async () => h.tender }));
vi.mock("@/lib/inbox/server", () => ({ ATTACHMENT_BUCKET: "inbox-attachments" }));

import { loadPos, recordCustomerPo } from "./customerPoServer";

let db: MemoryDb;
const admin = () => db as unknown as Parameters<typeof recordCustomerPo>[0];
const base = (over: Partial<Parameters<typeof recordCustomerPo>[1]> = {}): Parameters<typeof recordCustomerPo>[1] => ({
  tenantId: T1, features: { pipeline: true }, config: {}, opportunityId: OPP,
  input: { po_number: "4500123", po_date: "2026-12-03", po_value: 1200000, note: null }, actor: { id: "u1", email: "u@x.test" }, ...over,
});

beforeEach(() => {
  db = new MemoryDb({
    opportunities: [
      { id: OPP, tenant_id: T1, ref: "OPP-0001", title: "Tower", currency: "SAR", outcome: "open", stage: "propose" },
      { id: OPP_OTHER, tenant_id: T2, ref: "OPP-0009", title: "Elsewhere", currency: "SAR", outcome: "open", stage: "propose" },
    ],
    standard_quotes: [
      { id: Q1, tenant_id: T1, ref: "SQ-1", opportunity_id: OPP },
      { id: Q_OTHER_DEAL, tenant_id: T1, ref: "SQ-2", opportunity_id: null },
    ],
  });
  h.changes.length = 0; h.closes.length = 0; h.closeStatus = "closed"; h.tender = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("recording a customer PO", () => {
  it("saves the PO, awards the deal through the existing won flow, and logs it", async () => {
    const r = await recordCustomerPo(admin(), base({ quoteId: Q1 }));
    expect(r.ok && r.award).toBe("closed");
    expect(r.ok && r.line).toBe("PO 4500123 · 3 Dec 2026 · SAR 1,200,000");
    const row = db.rows("customer_pos")[0];
    expect(row).toMatchObject({ tenant_id: T1, opportunity_id: OPP, standard_quote_id: Q1, po_number: "4500123", currency: "SAR", created_by: "u1" });
    expect(h.closes).toHaveLength(1);
    expect(h.closes[0]).toMatchObject({ tenantId: T1, opportunityId: OPP });
    expect(String(h.closes[0].reason)).toContain("4500123");
    expect(h.changes.map((c) => c.objectType)).toEqual(["opportunities", "standard_quotes"]);
  });

  it("keeps the PO on a deal that is already closed without reopening it", async () => {
    h.closeStatus = "already_closed";
    const r = await recordCustomerPo(admin(), base());
    expect(r.ok && r.award).toBe("already_closed");
    expect(db.rows("customer_pos")).toHaveLength(1);
  });

  it("uses the tender stages for a tender deal", async () => {
    h.tender = { opportunity_id: OPP };
    await recordCustomerPo(admin(), base());
    const stages = h.closes[0].stages as { value: string }[];
    expect(stages.some((s) => s.value === "awarded")).toBe(true);
  });

  it("refuses a deal of another workspace and a quote that is not on the deal", async () => {
    const other = await recordCustomerPo(admin(), base({ opportunityId: OPP_OTHER }));
    expect(!other.ok && other.status).toBe(404);
    const wrongQuote = await recordCustomerPo(admin(), base({ quoteId: Q_OTHER_DEAL }));
    expect(!wrongQuote.ok && wrongQuote.status).toBe(404);
    expect(db.rows("customer_pos")).toHaveLength(0);
    expect(h.closes).toHaveLength(0);
  });

  it("stores an uploaded file under this workspace's own folder", async () => {
    const r = await recordCustomerPo(admin(), base({ file: { kind: "upload", buffer: Buffer.from("pdf"), name: "po.pdf", mime: "application/pdf", size: 3 } }));
    expect(r.ok && r.po.has_file).toBe(true);
    const path = db.rows("customer_pos")[0].storage_path as string;
    expect(path.startsWith(`${T1}/records/customer_pos/`)).toBe(true);
    expect(db.objectsIn("inbox-attachments")).toContain(path);
  });

  it("refuses to copy a file from another workspace's folder", async () => {
    const r = await recordCustomerPo(admin(), base({ file: { kind: "copy", fromPath: `${T2}/x/y.pdf`, name: "po.pdf", mime: null, size: 1 } }));
    expect(!r.ok && r.status).toBe(404);
    expect(db.rows("customer_pos")).toHaveLength(0);
  });

  it("says so, and saves nothing, while migration 0272 is pending", async () => {
    db.missing.add("customer_pos");
    const r = await recordCustomerPo(admin(), base());
    expect(!r.ok && r.status).toBe(503);
    expect(h.closes).toHaveLength(0);
    expect(await loadPos(admin(), T1, OPP)).toEqual({ rows: [], pending: true });
  });

  it("lists only this workspace's POs for the deal", async () => {
    db.rows("customer_pos").push(
      { id: "p1", tenant_id: T1, opportunity_id: OPP, po_number: "A", po_value: "10.5", storage_path: null, created_at: "2026-12-01" },
      { id: "p2", tenant_id: T2, opportunity_id: OPP, po_number: "B", storage_path: null, created_at: "2026-12-02" },
    );
    const { rows } = await loadPos(admin(), T1, OPP);
    expect(rows.map((p) => p.po_number)).toEqual(["A"]);
    expect(rows[0].po_value).toBe(10.5);
  });
});
