import { beforeEach, describe, expect, it, vi } from "vitest";
import { T1, T2, fakeAdmin, seedMiddleware } from "@/lib/middleware/testHarness";
import { D365Error } from "@/lib/connectors/d365/odata";

vi.mock("@/lib/changeLog", () => ({ logChange: vi.fn(async () => undefined), logChangeBatch: vi.fn(async () => undefined), diffForLog: vi.fn(() => []) }));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), unstable_cache: (f: unknown) => f }));

import { formatProgress, parseWatermark, scopeHash } from "./pure";
import { fieldsToRead, missingProperty, runReadback } from "./readback";

type Row = Record<string, unknown>;
const PROJECT_A = "aaaaaaaa-0000-4000-8000-000000000001";
const PROJECT_CLOSED = "aaaaaaaa-0000-4000-8000-000000000002";
const PROJECT_B = "bbbbbbbb-0000-4000-8000-000000000001";

function seed(over: { features?: Record<string, boolean>; entity?: Record<string, unknown>; cfgExtra?: Record<string, unknown> } = {}) {
  const base = seedMiddleware({
    product: "fo", tenantId: T1, features: { erp_insights: true, contract_projects: true, integration_middleware: false, ...(over.features ?? {}) },
    cfg: { entities: { production_orders: { enabled: true, ...(over.entity ?? {}) }, item_requirements: { enabled: true } }, ...(over.cfgExtra ?? {}) },
  });
  return {
    ...base,
    contract_projects: [
      { id: PROJECT_A, tenant_id: T1, erp_id: "P26/29", status: "active", account_id: "acc-1" },
      { id: PROJECT_CLOSED, tenant_id: T1, erp_id: "P20/01", status: "closed", account_id: null },
      { id: PROJECT_B, tenant_id: T2, erp_id: "P26/29", status: "active", account_id: null },
    ],
    accounts: [{ id: "acc-1", tenant_id: T1, name: "Samsung" }],
    products: [{ tenant_id: T1, sku: "P26/29-A", name: "Wall panel A" }],
  } as Record<string, Row[]>;
}

/** A fake F&O: returns the rows whose filter text matches, records every call. */
function fakeClient(rows: Row[], opts: { failWith?: unknown; failTimes?: number } = {}) {
  const calls: { entity: string; filter?: string; select?: string[]; skip?: number; orderby?: string }[] = [];
  let fails = opts.failTimes ?? 0;
  return {
    calls,
    client: {
      async *list(entity: string, q: { filter?: string; select?: string[]; skip?: number; orderby?: string }) {
        calls.push({ entity, filter: q.filter, select: q.select, skip: q.skip, orderby: q.orderby });
        if (opts.failWith && fails-- > 0) throw opts.failWith;
        for (const r of rows) yield r;
      },
    },
  };
}

const order = (n: string, over: Row = {}): Row => ({ ProductionOrderNumber: n, ItemNumber: "P26/29-A", ProductionOrderStatus: "Scheduled", ScheduledQuantity: 2, ScheduledEndDate: "2026-12-20T00:00:00Z", ...over });
const run = (db: ReturnType<typeof fakeAdmin>, key: "production_orders" | "item_requirements", client: unknown, extra: Record<string, unknown> = {}) =>
  runReadback(db.client, T1, key, { trigger: "manual", userId: null, client: client as never, now: () => new Date("2026-12-07T10:00:00Z"), ...extra });

describe("production orders read-back", () => {
  let db: ReturnType<typeof fakeAdmin>;
  beforeEach(() => { db = fakeAdmin(seed()); });

  it("copies the live data into the read-back table with the tenant on every row, and ties an order to its project by the item prefix", async () => {
    const f = fakeClient([order("PO-1"), order("PO-2", { ItemNumber: "OTHER-1" })]);
    const res = await run(db, "production_orders", f.client);
    expect(res.error).toBeNull();
    const rows = db.tables.erp_production_orders;
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.tenant_id === T1)).toBe(true);
    expect(rows.find((r) => r.external_id === "PO-1")).toMatchObject({ project_id: PROJECT_A, project_ref: "P26/29", status: "Scheduled", due_date: "2026-12-20" });
    expect(rows.find((r) => r.external_id === "PO-2")?.project_id).toBeNull();
    expect(res.counts).toMatchObject({ read: 2, created: 2, updated: 0 });
  });

  it("only ever asks for the tenant's own linked projects (never another tenant's project id)", async () => {
    const f = fakeClient([]);
    await run(db, "production_orders", f.client);
    const filter = f.calls.map((c) => c.filter).join(" ");
    expect(filter).toContain("P26/29-");
    expect(filter).not.toContain("P20/01-");
    expect(f.calls.every((c) => c.entity === "ProductionOrderHeaders")).toBe(true);
  });

  it("reads only projects that are not closed, for orders and requirements alike", async () => {
    const f = fakeClient([]);
    await run(db, "production_orders", f.client);
    await run(db, "item_requirements", f.client);
    expect(f.calls.map((c) => c.filter).join(" ")).not.toContain("P20/01");
  });

  it("removes rows already stored for a closed project or an unlinked project ref, only in its own tenant", async () => {
    db = fakeAdmin({ ...seed(), erp_production_orders: [] });
    db.tables.erp_production_orders.push(
      { id: "r1", tenant_id: T1, connection_id: "dynamics365", external_id: "OLD-1", project_id: PROJECT_CLOSED, project_ref: "P20/01" },
      { id: "r2", tenant_id: T1, connection_id: "dynamics365", external_id: "OLD-2", project_id: null, project_ref: "P19/03" },
      { id: "r3", tenant_id: T2, connection_id: "dynamics365", external_id: "OTHER", project_id: null, project_ref: "P19/03" },
    );
    await run(db, "production_orders", fakeClient([order("PO-1")]).client);
    const ids = db.tables.erp_production_orders.map((r) => r.external_id).sort();
    expect(ids).toEqual(["OTHER", "PO-1"]);
  });

  it("starts again from the top when the project list changed since a half-finished first load", async () => {
    const stale = formatProgress({ since: null, passStart: "2026-12-06T00:00:00.000Z", req: 5, last: "PO-9", scope: "old-list" });
    db = fakeAdmin({ ...seed(), connector_sync_runs: [] });
    db.tables.connector_sync_runs.push({ id: "old", tenant_id: T1, connector_id: "dynamics365", entity: "production_orders", direction: "pull", status: "succeeded", started_at: "2026-12-06T00:00:00Z", watermark: stale });
    const f = fakeClient([order("PO-1")]);
    await run(db, "production_orders", f.client);
    expect(f.calls[0].filter).not.toContain("PO-9");
    const wm = String(db.tables.connector_sync_runs.find((r) => r.id !== "old")?.watermark);
    expect(parseWatermark(wm)).toMatchObject({ kind: "done" });
    expect((parseWatermark(wm) as { scope?: string }).scope).toBeTruthy();
  });

  it("stores no money and no column outside the table", async () => {
    await run(db, "production_orders", fakeClient([order("PO-1", { CostPrice: 99 })]).client);
    const cols = Object.keys(db.tables.erp_production_orders[0]);
    expect(cols.some((c) => /cost|price|amount|margin/i.test(c))).toBe(false);
  });

  it("is idempotent: a second read updates rows, creates none, and prunes what the ERP no longer has", async () => {
    await run(db, "production_orders", fakeClient([order("PO-1"), order("PO-2")]).client, { now: () => new Date("2026-12-07T10:00:00Z") });
    const second = await runReadback(db.client, T1, "production_orders", { trigger: "manual", userId: null, full: true, client: fakeClient([order("PO-1")]).client as never, now: () => new Date("2026-12-08T10:00:00Z") });
    expect(second.counts).toMatchObject({ created: 0, updated: 1 });
    expect(db.tables.erp_production_orders.map((r) => r.external_id)).toEqual(["PO-1"]);
  });

  it("leaves out a field F&O does not have and says so, and refuses when an essential field is missing", async () => {
    const f = fakeClient([order("PO-1")], { failWith: new D365Error("Could not find a property named 'RemainingReportAsFinishedQuantity' on type 'X'.", 400), failTimes: 1 });
    const res = await run(db, "production_orders", f.client);
    expect(res.error).toBeNull();
    expect(res.issues.join(" ")).toContain("RemainingReportAsFinishedQuantity");
    expect(f.calls[1].select).not.toContain("RemainingReportAsFinishedQuantity");
    const bad = fakeClient([], { failWith: new D365Error("Could not find a property named 'ProductionOrderNumber' on type 'X'.", 400), failTimes: 5 });
    const res2 = await run(fakeAdmin(seed()), "production_orders", bad.client);
    expect(res2.error).toMatch(/no field "ProductionOrderNumber"/);
  });

  it("keeps the last good rows when the ERP refuses, and records the failure", async () => {
    await run(db, "production_orders", fakeClient([order("PO-1")]).client);
    const res = await run(db, "production_orders", fakeClient([], { failWith: new D365Error("The app user has no permission for this (403)", 403), failTimes: 9 }).client);
    expect(res.error).toMatch(/403/);
    expect(db.tables.erp_production_orders).toHaveLength(1);
    expect(db.tables.project_erp_state.find((s) => s.project_id === PROJECT_A)).toMatchObject({ last_status: "failed" });
  });

  it("writes the project state and a daily snapshot after a good read", async () => {
    await run(db, "production_orders", fakeClient([order("PO-1"), order("PO-2", { ScheduledEndDate: "2026-12-01T00:00:00Z" })]).client);
    expect(db.tables.project_erp_state.find((s) => s.project_id === PROJECT_A && s.kind === "production")).toMatchObject({ last_status: "ok", row_count: 2, tenant_id: T1 });
    expect(db.tables.project_kpi_snapshots[0]).toMatchObject({ project_id: PROJECT_A, orders_open: 2, orders_late: 1, tenant_id: T1 });
  });

  it("stops at the configured cap with a plain message", async () => {
    const small = fakeAdmin(seed({ cfgExtra: { insights: { max_rows: 1000 } } }));
    const rows = Array.from({ length: 1001 }, (_, i) => order(`PO-${i}`));
    const res = await run(small, "production_orders", fakeClient(rows).client);
    expect(res.error).toMatch(/Scope too large/);
  });

  it("continues from where a run that ran out of time stopped", async () => {
    const rows = Array.from({ length: 5 }, (_, i) => order(`PO-${i}`));
    const first = await run(db, "production_orders", fakeClient(rows).client, { maxRows: 2 });
    expect(first.error).toBeNull();
    expect(db.tables.erp_production_orders).toHaveLength(2);
    const mark = db.tables.connector_sync_runs.find((r) => r.status === "succeeded")?.watermark as string;
    expect(/^[pq]\|/.test(mark)).toBe(true);
    expect(parseWatermark(mark)).toMatchObject({ kind: "progress", progress: { last: "2" } });
    const second = fakeClient(rows.slice(2));
    await run(db, "production_orders", second.client, { maxRows: 100 });
    expect(second.calls[0].filter).not.toContain(" gt ");
    expect(second.calls[0]).toMatchObject({ skip: 2, orderby: "ProductionOrderNumber asc" });
    expect(db.tables.erp_production_orders).toHaveLength(5);
  });
});

describe("gates", () => {
  it("refuses without the flag, without Finance & Operations, with the entity off, or with no linked project", async () => {
    expect((await run(fakeAdmin(seed({ features: { erp_insights: false } })), "production_orders", fakeClient([]).client)).error).toMatch(/isn't enabled/);
    expect((await run(fakeAdmin(seed({ entity: { enabled: false } })), "production_orders", fakeClient([]).client)).error).toMatch(/switched off/);
    const none = seed(); none.contract_projects = [];
    expect((await run(fakeAdmin(none), "production_orders", fakeClient([]).client)).error).toMatch(/No contract project/);
    const dv = seedMiddleware({ product: "dataverse", tenantId: T1, features: { erp_insights: true, contract_projects: true } });
    expect((await run(fakeAdmin(dv), "production_orders", fakeClient([]).client)).error).toMatch(/Finance & Operations only/);
  });

  it("reads as a pending database update, not a crash, while migration 0270 is not run", async () => {
    const db = fakeAdmin(seed(), { missing: ["erp_production_orders"] });
    const res = await run(db, "production_orders", fakeClient([order("PO-1")]).client);
    expect(res.error).toMatch(/0270_erp_readback/);
  });

  it("never reads another tenant's projects", async () => {
    const f = fakeClient([]);
    await runReadback(fakeAdmin(seed()).client, T2, "production_orders", { trigger: "manual", userId: null, client: f.client as never });
    expect(f.calls).toHaveLength(0);
  });
});

describe("item requirements read-back", () => {
  it("fills requirements for live projects only, with the customer name from the linked account", async () => {
    const db = fakeAdmin(seed());
    const f = fakeClient([{ ProjectId: "P26/29", ItemId: "I1", InventTransactionId: "L1", QuantityOrdered: 3, ReceiptDateRequested: "2026-12-30T00:00:00Z" }]);
    const res = await run(db, "item_requirements", f.client);
    expect(res.error).toBeNull();
    expect(f.calls[0].filter).toContain("ProjectId eq 'P26/29'");
    expect(f.calls[0].filter).not.toContain("P20/01");
    expect(db.tables.erp_item_requirements[0]).toMatchObject({ tenant_id: T1, project_id: PROJECT_A, customer_name: "Samsung", requested_date: "2026-12-30", qty: 3 });
  });
  it("reads a repeated key once and says how to tell them apart", async () => {
    const db = fakeAdmin(seed());
    const dup = { ProjectId: "P26/29", ItemId: "I1" };
    const res = await run(db, "item_requirements", fakeClient([dup, dup]).client);
    expect(db.tables.erp_item_requirements).toHaveLength(1);
    expect(res.issues.join(" ")).toMatch(/line_ref/);
  });
});

describe("helpers", () => {
  it("reads the property out of an OData 400", () => {
    expect(missingProperty(new D365Error("Could not find a property named 'Foo' on type 'Bar'.", 400))).toBe("Foo");
    expect(missingProperty(new D365Error("nope", 500))).toBeNull();
    expect(missingProperty(new Error("x"))).toBeNull();
  });
  it("asks for the mapped fields plus the modified field only when used", () => {
    const ec = { field_map: { order_ref: "A", status: "B" }, modified_field: "M" };
    expect(fieldsToRead("production_orders", ec, false).select).toEqual(["A", "B"]);
    expect(fieldsToRead("production_orders", ec, true).select).toEqual(["A", "B", "M"]);
    expect(fieldsToRead("production_orders", ec, false).essential).toEqual(["A"]);
  });
});

describe("demo workspaces", () => {
  it("never read an ERP", async () => {
    const data = seed();
    (data.tenants[0] as Record<string, unknown>).is_demo = true;
    const f = fakeClient([order("PO-1")]);
    const res = await run(fakeAdmin(data), "production_orders", f.client);
    expect(res.error).toMatch(/sample production data/);
    expect(f.calls).toHaveLength(0);
  });
});

describe("resuming by position", () => {
  it("restarts the request when the stored position is an old id, and skips a stored count", async () => {
    const mk = (last: string) => formatProgress({ since: null, passStart: "2026-12-06T00:00:00.000Z", req: 0, last, scope: scopeHash(["P26/29"]) });
    for (const [last, skip] of [["PO-9", 0], ["15000", 15000]] as const) {
      const d = fakeAdmin({ ...seed(), connector_sync_runs: [{ id: "old", tenant_id: T1, connector_id: "dynamics365", entity: "production_orders", direction: "pull", status: "succeeded", started_at: "2026-12-06T00:00:00Z", watermark: mk(last) }] });
      const f = fakeClient([]);
      await run(d, "production_orders", f.client);
      expect(f.calls[0].skip).toBe(skip);
    }
  });
});

describe("item requirements resume by position", () => {
  it("orders by the id field and carries the skip inside a request", async () => {
    const reqRow = (n: number): Row => ({ ProjectId: "P26/29", ItemId: `P26/29-A${n}`, InventTransactionId: `T${n}`, RequirementDate: "2026-12-20T00:00:00Z", Quantity: 1 });
    const db = fakeAdmin({ ...seed(), connector_sync_runs: [] });
    const f = fakeClient(Array.from({ length: 5 }, (_, i) => reqRow(i)));
    const first = await run(db, "item_requirements", f.client, { maxRows: 2 });
    expect(first.error).toBeNull();
    expect(f.calls[0].orderby).toMatch(/ asc$/);
    const mark = db.tables.connector_sync_runs.find((r) => r.entity === "item_requirements" && r.status === "succeeded")?.watermark as string;
    expect(parseWatermark(mark)).toMatchObject({ kind: "progress", progress: { req: 0, last: "2" } });
    const f2 = fakeClient([]);
    await run(db, "item_requirements", f2.client, { maxRows: 100 });
    expect(f2.calls[0].skip).toBe(2);
  });
});
