import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "@/lib/marketing/testFakeDb";

// Break one workspace, the others are still served (bpmsquarecore.md section 0).

let db: ReturnType<typeof fakeDb>;
const delivered: string[] = [];
const emitted: string[] = [];
const rescored: string[] = [];

vi.mock("@/lib/supabase-server", () => ({ createAdminSupabase: () => db.client }));
vi.mock("@/lib/webhooks/dispatch", () => ({
  deliverWebhook: async (_a: unknown, wh: { id: string; tenant_id: string }) => {
    if (wh.tenant_id === "t-broken") throw new Error("Unsupported state or unable to authenticate data");
    delivered.push(wh.id);
    return { delivered: 1, ok: true };
  },
}));
vi.mock("@/lib/events/emitters", () => ({
  emitInvoiceOverdue: async (tenantId: string, p: { invoiceId: string }) => {
    if (tenantId === "t-broken") throw new Error("bad row");
    emitted.push(p.invoiceId);
    return true;
  },
}));
vi.mock("@/lib/signals/recompute", () => ({
  recomputeTenant: async (_a: unknown, tenantId: string) => {
    if (tenantId === "t-broken") throw new Error("bad rubric");
    rescored.push(tenantId);
    return { scored: 1, stageChanges: 0, alerts: 0, partial: false };
  },
}));

const req = () => ({ headers: { get: (k: string) => (k.toLowerCase() === "authorization" ? "Bearer cron-secret-1" : null) } }) as never;

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "cron-secret-1");
  vi.spyOn(console, "error").mockImplementation(() => {});
  delivered.length = emitted.length = rescored.length = 0;
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("GET /api/webhooks/cron", () => {
  it("a webhook that throws does not stop another workspace's delivery", async () => {
    db = fakeDb({ webhooks: [
      { id: "w-broken", tenant_id: "t-broken", active: true, kind: "event" },
      { id: "w-ok", tenant_id: "t-ok", active: true, kind: "event" },
      { id: "w-ok-2", tenant_id: "t-ok", active: true, kind: "event" },
    ] });
    const { GET } = await import("@/app/api/webhooks/cron/route");
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(delivered.sort()).toEqual(["w-ok", "w-ok-2"]);
    expect((await res.json()).results).toContainEqual({ id: "w-broken", delivered: 0, ok: false });
  });
});

describe("GET /api/events/cron/invoice-overdue", () => {
  it("reads each workspace on its own, past 1000 invoices, and survives one that fails", async () => {
    const due = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const invoice = (id: string, tenant: string) => ({ id, tenant_id: tenant, account_id: "a", total: 10, paid_amount: 0, due_date: due, status: "sent" });
    db = fakeDb({
      tenants: [{ id: "t-broken" }, { id: "t-big" }, { id: "t-small" }],
      invoices: [invoice("x", "t-broken"), ...Array.from({ length: 1200 }, (_, i) => invoice(`big-${i}`, "t-big")), invoice("small", "t-small")],
    });
    const { GET } = await import("@/app/api/events/cron/invoice-overdue/route");
    const body = await (await GET(req())).json();
    expect(emitted).toContain("small");
    expect(emitted).toHaveLength(1201);
    expect(body.failed).toBe(1);
  });
});

describe("GET /api/signals/cron/rescore", () => {
  it("a workspace whose rescore throws does not stop the others", async () => {
    const features = { marketing: true, buying_signals: true };
    db = fakeDb({ tenants: [{ id: "t-broken", slug: "broken", features }, { id: "t-ok", slug: "ok", features }] });
    const { GET } = await import("@/app/api/signals/cron/rescore/route");
    const body = await (await GET(req())).json();
    expect(rescored).toEqual(["t-ok"]);
    expect(body.results).toContainEqual({ tenant: "broken", error: "bad rubric" });
  });
});
