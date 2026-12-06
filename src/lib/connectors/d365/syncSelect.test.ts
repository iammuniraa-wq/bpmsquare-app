import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/encryption", () => ({ encrypt: (v: string | null) => v, decrypt: (v: string | null) => v }));
vi.mock("@/lib/net/safeHost", () => ({ assertSafeHttpsUrl: async (u: string) => new URL(u) }));
vi.mock("@/lib/changeLog", () => ({ logChangeBatch: async () => {} }));
vi.mock("@/lib/masterRef", () => ({
  insertWithMasterRef: async (admin: { from: (t: string) => { insert: (r: unknown) => { select: (c: string) => { single: () => Promise<unknown> } } } }, table: string, _t: string, rec: unknown) =>
    admin.from(table).insert(rec).select("id").single(),
}));

import { runPull } from "./server";
import { fakeDb, seedConnector, stubFetch, TENANT, type Row } from "./syncHarness";

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const T1 = "2026-10-01T10:00:00Z", T2 = "2026-10-01T11:00:00Z", T3 = "2026-10-02T09:00:00Z";
const G = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const account = (n: number, name: string, modified = T1) => ({ accountid: G(n), accountnumber: `N-${n}`, name, modifiedon: modified });
const runs = (db: ReturnType<typeof fakeDb>, entity: string) => (db.tables.connector_sync_runs ?? []).filter((r: Row) => r.entity === entity);
const filterOf = (u: URL) => u.searchParams.get("$filter");

describe("pull: ids and filters read only what was asked for", () => {
  it("asks Dynamics for exactly those ids and numbers", async () => {
    const db = fakeDb(seedConnector());
    const calls = stubFetch(() => ({ value: [account(1, "One"), account(2, "Two")] }));
    const r = await runPull(db.client, TENANT, "customers", { trigger: "manual", userId: null, select: { ids: [G(1), "N-2"] } });
    expect(calls).toHaveLength(1);
    expect(filterOf(calls[0])).toBe(`(accountid eq ${G(1)} or accountnumber eq 'N-2')`);
    expect(r.counts).toMatchObject({ read: 2, created: 2, filtered: 1 });
    expect(r.error).toBeNull();
    expect(db.tables.accounts).toHaveLength(2);
  });

  it("splits a long list into several requests and reads them all", async () => {
    const db = fakeDb(seedConnector());
    const ids = Array.from({ length: 45 }, (_, i) => G(i + 1));
    const calls = stubFetch((url) => {
      const mine = ids.filter((g) => (filterOf(url) ?? "").includes(g));
      return { value: mine.map((g, i) => account(Number(g.slice(0, 8)), `Name ${i}`)) };
    });
    const r = await runPull(db.client, TENANT, "customers", { trigger: "manual", userId: null, select: { ids } });
    expect(calls).toHaveLength(3);
    expect(r.counts).toMatchObject({ read: 45, created: 45 });
    expect(r.issues).toEqual([]);
  });

  it("says when some of the records were not found", async () => {
    const db = fakeDb(seedConnector());
    stubFetch(() => ({ value: [account(1, "One")] }));
    const r = await runPull(db.client, TENANT, "customers", { trigger: "manual", userId: null, select: { ids: [G(1), G(2), G(3)] } });
    expect(r.counts.read).toBe(1);
    expect(r.issues).toEqual(["2 of 3 records were not found in the ERP."]);
  });
});


describe("pull: the items of a project (Finance & Operations products)", () => {
  const fo = () => seedConnector({ product: "fo", company: "PCBS" });
  const item = (n: string) => ({ ItemNumber: n, SearchName: `Item ${n}`, ProductGroupId: "RAW-STEEL", dataAreaId: "pcbs" });
  const reqs = (ids: string[]) => ids.map((ItemId) => ({ ProjectId: "P26/29", ItemId }));
  const handler = (all: string[], seen: string[] = []) => (url: URL) => {
    const f = filterOf(url) ?? "";
    if (url.pathname.endsWith("/ProjectSalesItemRequirements")) {
      seen.push(f);
      return { value: reqs(["A1", "A2", "A1", "SPECIAL-1", "A3"]) };
    }
    if (url.pathname.endsWith("/ReleasedProductsV2")) return { value: all.filter((n) => f.includes(`'${n}'`)).map(item) };
    return { value: [] };
  };

  it("reads the project's item numbers, then only those items, and says how many were read of how many are listed", async () => {
    const db = fakeDb(fo());
    const seen: string[] = [];
    const calls = stubFetch(handler(["A1", "A2", "A3"], seen));
    const r = await runPull(db.client, TENANT, "products", { trigger: "manual", userId: null, full: true, select: { project: "P26/29" } });
    expect(seen[0]).toBe("(ProjectId eq 'P26/29') and (dataAreaId eq 'pcbs')");
    expect(calls[0].searchParams.get("cross-company")).toBe("true");
    expect(r.counts).toMatchObject({ read: 3, created: 3, filtered: 1 });
    expect(r.issues).toEqual(["Project P26/29 lists 4 entries: 3 read from the ERP, 1 are not released items here (for example special lines) and were left out."]);
    expect(db.tables.products).toHaveLength(3);
  });

  it("a second run of the same project leaves items synced a moment ago alone and does not fetch them again", async () => {
    const db = fakeDb(fo());
    stubFetch(handler(["A1", "A2", "A3"]));
    await runPull(db.client, TENANT, "products", { trigger: "manual", userId: null, full: true, select: { project: "P26/29" } });
    const calls = stubFetch(handler(["A1", "A2", "A3"]));
    const r = await runPull(db.client, TENANT, "products", { trigger: "manual", userId: null, full: true, select: { project: "P26/29" } });
    const readCalls = calls.filter((u) => u.pathname.endsWith("/ReleasedProductsV2"));
    expect(readCalls).toHaveLength(1);
    expect(filterOf(readCalls[0])).toContain("'SPECIAL-1'");
    expect(filterOf(readCalls[0])).not.toContain("'A1'");
    expect(calls.some((u) => /ProductsV2$|InventItemPricesV3$|BillOfMaterials/.test(u.pathname) && !u.pathname.endsWith("/ReleasedProductsV2"))).toBe(false);
    expect(r.counts.read).toBe(0);
    expect(r.issues[0]).toMatch(/3 already up to date/);
    expect(db.tables.products).toHaveLength(3);
  });

  it("a run that hit its time limit says so, and the next run continues with what was not done", async () => {
    const db = fakeDb(fo());
    stubFetch(handler(["A1", "A2", "A3"]));
    const first = await runPull(db.client, TENANT, "products", { trigger: "manual", userId: null, full: true, select: { project: "P26/29" }, deadline: Date.now() - 1 });
    expect(first.counts.read).toBe(0);
    expect(first.issues).toContain("Stopped at this run's time limit; run it again to continue.");
    stubFetch(handler(["A1", "A2", "A3"]));
    const second = await runPull(db.client, TENANT, "products", { trigger: "manual", userId: null, full: true, select: { project: "P26/29" } });
    expect(second.counts).toMatchObject({ read: 3, created: 3 });
  });

  it("a project number is refused for any other entity or ERP product", async () => {
    const db = fakeDb(seedConnector());
    const r = await runPull(db.client, TENANT, "customers", { trigger: "manual", userId: null, select: { project: "P26/29" } });
    expect(r.error).toMatch(/Finance & Operations/);
    expect(r.runId).toBeNull();
    const db2 = fakeDb(seedConnector({ product: "bc" }));
    expect((await runPull(db2.client, TENANT, "products", { trigger: "manual", userId: null, select: { project: "P26/29" } })).error).toMatch(/Finance & Operations/);
  });
});
