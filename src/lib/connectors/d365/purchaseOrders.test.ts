import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeDb, type Row } from "@/lib/marketing/testFakeDb";
import { D365Error } from "./odata";
import { foPoStatus, mapPoHeader, mapPoLine, mapPoLines, poTotal, termDescription } from "./purchaseOrderMap";

let connected = true;
let links: { external_id: string; object_id: string }[] = [];
vi.mock("./server", () => ({
  CONNECTOR_ID: "dynamics365",
  loadD365: async () => (connected ? { cfg: { product: "fo", company: "PCBS" }, creds: {} } : null),
  clientFor: async () => { throw new Error("not used"); },
  fetchLinks: async () => links,
  foCompanyQuery: () => ({ extraQuery: { "cross-company": "true" }, filter: "dataAreaId eq 'pcbs'" }),
}));
vi.mock("@/lib/changeLog", () => ({ logChange: async () => {}, diffForLog: () => [] }));
vi.mock("@/lib/poRef", () => ({ generateNextPoRef: async () => "PO-2026-0009" }));

const { readPurchaseOrders } = await import("./purchaseOrders");

const header = (over: Row = {}): Row => ({
  PurchaseOrderNumber: "PO-000123", OrderVendorAccountNumber: "V001", AccountingDate: "2026-12-01T12:00:00Z",
  RequestedDeliveryDate: "1900-01-01T12:00:00Z", CurrencyCode: "sar", PurchaseOrderStatus: "Backorder", ...over,
});
const lineRow = (over: Row = {}): Row => ({
  PurchaseOrderNumber: "PO-000123", LineNumber: 1, ItemNumber: "RM-1", ProductName: "Strand",
  OrderedPurchaseQuantity: 2000, PurchasePrice: 250, PurchasePriceQuantity: 1000, LineAmount: 500, ...over,
});
const client = (headers: Row[], lines: Row[], refuse?: string) => {
  const asked: { set: string; select?: string[]; filter?: string }[] = [];
  return {
    asked,
    async *list(set: string, q: { select?: string[]; filter?: string } = {}) {
      asked.push({ set, select: q.select, filter: q.filter });
      if (refuse && q.select?.includes(refuse)) throw new D365Error(`Could not find a property named '${refuse}'.`, 400);
      yield* set === "PurchaseOrderHeadersV2" ? headers : lines;
    },
  };
};

describe("F&O purchase order mapping", () => {
  it("maps the status", () => {
    expect(foPoStatus({ PurchaseOrderStatus: "Canceled" })).toBe("cancelled");
    expect(foPoStatus({ PurchaseOrderStatus: "Received" })).toBe("received");
    expect(foPoStatus({ PurchaseOrderStatus: "Invoiced" })).toBe("received");
    expect(foPoStatus({ PurchaseOrderStatus: "Backorder" })).toBe("sent");
    expect(foPoStatus({})).toBe("sent");
  });
  it("reads a header with missing optional fields, and an empty F&O date as none", () => {
    expect(mapPoHeader({ PurchaseOrderNumber: "P1" })).toEqual({
      number: "P1", vendor: null,
      values: { status: "sent", order_date: null, expected_date: null, delivery_terms: null, payment_terms: null, currency: null },
    });
    expect(mapPoHeader(header())!.values).toMatchObject({ order_date: "2026-12-01", expected_date: null, currency: "SAR" });
    expect(mapPoHeader({})).toBeNull();
  });
  it("divides the price by its price quantity and works out a missing line amount", () => {
    expect(mapPoLine(lineRow(), 0)).toMatchObject({ rate: 0.25, amount: 500, description: "Strand", item_code: "RM-1" });
    expect(mapPoLine(lineRow({ LineAmount: undefined, LineDiscountAmount: 20 }), 0)).toMatchObject({ amount: 480, discount: 20 });
    expect(mapPoLine({ PurchaseOrderNumber: "P1", LineNumber: 3 }, 0)).toMatchObject({ sl_no: 3, description: "Item", qty_ordered: 0, amount: 0 });
  });
  it("leaves out cancelled lines and totals the rest", () => {
    const lines = mapPoLines([lineRow({ LineNumber: 2 }), lineRow({ LineNumber: 1, PurchaseOrderLineStatus: "Canceled" })]);
    expect(lines).toHaveLength(1);
    expect(poTotal(lines)).toBe(500);
  });
});

describe("reading purchase orders", () => {
  let db: ReturnType<typeof fakeDb>;
  const seed = (orders: Row[] = [], lines: Row[] = []) => {
    db = fakeDb({
      purchase_orders: orders, purchase_order_lines: lines, connector_links: [],
      suppliers: [{ id: "s1", tenant_id: "t1" }, { id: "s2", tenant_id: "t2" }],
    }, { copyReads: true });
  };
  const run = (c: ReturnType<typeof client>, number?: string) => readPurchaseOrders(db.client as never, "t1", { client: c, number });
  beforeEach(() => { connected = true; links = [{ external_id: "pcbs|V001", object_id: "s1" }]; seed(); });

  it("adds an order with its lines, scoped to the workspace and company", async () => {
    const c = client([header()], [lineRow()]);
    const r = await run(c);
    expect(r).toMatchObject({ added: 1, updated: 0, skipped: 0, error: null });
    expect(db.tables.purchase_orders[0]).toMatchObject({ tenant_id: "t1", source: "d365", erp_id: "PO-000123", supplier_id: "s1", total: 500 });
    expect(db.tables.purchase_order_lines[0]).toMatchObject({ tenant_id: "t1", item_code: "RM-1", rate: 0.25 });
    expect(c.asked[0].filter).toContain("dataAreaId eq 'pcbs'");
  });

  it("updates its own copy and replaces the lines", async () => {
    seed([{ id: "p1", tenant_id: "t1", ref: "PO-2026-0001", source: "d365", erp_id: "PO-000123" }], [{ id: "old", tenant_id: "t1", po_id: "p1" }]);
    const r = await run(client([header()], [lineRow()]), "PO-000123");
    expect(r).toMatchObject({ added: 0, updated: 1, ids: ["p1"] });
    expect(db.tables.purchase_order_lines.map((l) => l.id)).not.toContain("old");
    expect(db.tables.purchase_order_lines).toHaveLength(1);
  });

  it("never overwrites an order made here", async () => {
    seed([{ id: "p1", tenant_id: "t1", ref: "PO-2026-0001", source: "app", erp_id: "PO-000123", total: 7 }], [{ id: "mine", tenant_id: "t1", po_id: "p1" }]);
    const r = await run(client([header()], [lineRow()]));
    expect(r).toMatchObject({ added: 0, updated: 0, skipped: 1 });
    expect(db.tables.purchase_orders[0].total).toBe(7);
    expect(db.tables.purchase_order_lines.map((l) => l.id)).toEqual(["mine"]);
  });

  it("skips an order whose vendor is not a supplier of this workspace, with an issue", async () => {
    links = [{ external_id: "pcbs|V001", object_id: "s2" }];
    const r = await run(client([header(), header({ PurchaseOrderNumber: "PO-000124", OrderVendorAccountNumber: "V999" })], []));
    expect(r).toMatchObject({ added: 0, skipped: 2 });
    expect(r.issues.join(" ")).toContain("V999");
    expect(db.tables.purchase_orders).toHaveLength(0);
  });

  it("drops a column the ERP refuses and carries on", async () => {
    const c = client([header()], [lineRow()], "OrderCreatedDateTime");
    expect((await run(c)).added).toBe(1);
    expect(c.asked.some((a) => a.set === "PurchaseOrderHeadersV2" && !a.select?.includes("OrderCreatedDateTime"))).toBe(true);
  });

  it("reports an ERP failure for one workspace and still reads another", async () => {
    const broken = { async *list(): AsyncGenerator<Row> { throw new D365Error("The environment is unavailable.", 503); } };
    const failed = await readPurchaseOrders(db.client as never, "t1", { client: broken });
    expect(failed).toMatchObject({ added: 0, error: "The environment is unavailable." });
    links = [{ external_id: "pcbs|V001", object_id: "s2" }];
    const other = await readPurchaseOrders(db.client as never, "t2", { client: client([header()], [lineRow()]) });
    expect(other).toMatchObject({ added: 1, error: null });
    expect(db.tables.purchase_orders.map((o) => o.tenant_id)).toEqual(["t2"]);
  });

  it("says so when there is no F&O connection or no such order", async () => {
    connected = false;
    expect(await run(client([], []))).toMatchObject({ notConnected: true });
    connected = true;
    expect((await run(client([], []), "PO-9")).error).toContain("not found");
  });
});

describe("termDescription", () => {
  const rows = [
    { dataAreaId: "pcbs", Name: "30D", Description: "Net 30 Days" },
    { dataAreaId: "pcbs", Name: "45D", Description: "Net 45 Days" },
    { dataAreaId: "pcbs", TermsCode: "Delivered", TermsDescription: "Delivered to PBS Factory" },
  ];
  it("finds the text of a code, whatever the key and description fields are called", () => {
    expect(termDescription(rows, "45D")).toBe("Net 45 Days");
    expect(termDescription(rows, "delivered")).toBe("Delivered to PBS Factory");
  });
  it("gives null for an unknown code, an empty code or a description equal to the code", () => {
    expect(termDescription(rows, "60D")).toBeNull();
    expect(termDescription(rows, " ")).toBeNull();
    expect(termDescription([{ Name: "COD", Description: "COD" }], "COD")).toBeNull();
  });
});
