import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildingWorld, type BuildingWorld } from "../runner/buildingHarness";
import { tick } from "../runner/tick";
import { buildingApi } from "../ui/api";
import type { ApiDeps, Gate } from "./deps";
import { handle } from "./router";

// The whole way through, as the screens walk it: a copy into two companies, by the real router, the memory stores and the fake D365. No real system is called.

let w: BuildingWorld;
let d: ApiDeps;
const id = (): string => w.project.id;
const gate = (): Gate => ({ admin: async () => d, bridge: async () => null, cron: async () => null, forTenant: async () => d });

beforeEach(async () => {
  w = await buildingWorld({ targets: ["NEW1", "NEW2"] });
  w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC" }, { Name: "CARD", dataAreaId: "SRC" }]);
  d = { store: w.store, modules: w.modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps } as unknown as ApiDeps;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(`https://app.example.com${url}`);
    const path = u.pathname.replace(/^\/api\/migration\//, "").split("/").map(decodeURIComponent);
    return handle(new Request(u, init), path, gate());
  });
});
afterEach(() => vi.unstubAllGlobals());

/** One balanced trial balance and one open invoice, loaded, so the sign-off comparisons have something to compare. */
async function seedLoaded(): Promise<void> {
  const put = async (object: "ledger_balances" | "customer_invoices", rows: { key: string; data: Record<string, string | number> }[]): Promise<void> => {
    await w.store.putRaw(id(), object, rows.map((r) => ({ old_company: "SRC", old_key: r.key, title: r.key, raw: {} })));
    const got = await w.store.records(id(), { object, limit: 50 });
    await w.store.updateRecords(id(), got.map((g) => ({ id: g.id, state: "loaded" as const, new_company: "NEW1", new_key: g.old_key, data: rows.find((r) => r.key === g.old_key)?.data as never })));
    await w.store.saveObject(id(), object, { total: rows.length, loaded: rows.length });
  };
  await put("ledger_balances", [{ key: "a", data: { account: "1100", debit: 100, credit: 0 } }, { key: "b", data: { account: "4000", debit: 0, credit: 100 } }]);
  await put("customer_invoices", [{ key: "i", data: { currency: "AED", amount: 100, amount_lcy: 100 } }]);
  await w.store.updateProject(id(), { options: { ...w.project.options, control_accounts: ["1100"] } });
}

async function pump(): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    await tick(w.deps, id(), 600_000);
    if (!(await w.store.jobs(id(), { status: ["queued", "leased"] })).length) return;
    w.clock.now = new Date(w.clock.now.getTime() + 30_000);
  }
}

describe("the whole flow", { timeout: 60_000 }, () => {
  it("copy into two companies: read, answer, load, one refusal, fix, load on, hand items, next company, sign-off, live, done", async () => {
    let v = await buildingApi.read(id());
    await pump();
    v = await buildingApi.get(id(), "NEW1");
    for (let i = 0; i < 40 && v.card?.blocks; i += 1) v = await buildingApi.answer(id(), { card: v.card.id, option: v.card.options[0].id });
    w.d365.refuse = (method, set, body) => (method === "POST" && set === "CustomerPaymentMethods" && body.Name === "CARD" ? { status: 400, message: "The number sequence is missing" } : null);
    expect(v.card?.id).toBeUndefined();
    expect(v.may_load).toBe(true);
    const asked = (): string => `${v.card?.id}`;

    // The first load stops at the one record D365 refuses; the lists above it are in, and the question says what to do.
    w.d365.refuse = (method, set, body) => (method === "POST" && set === "CustomerPaymentMethods" && body.Name === "CARD" ? { status: 400, message: "The number sequence is missing" } : null);
    await buildingApi.load(id(), "NEW1", "test");
    await pump();
    v = await buildingApi.get(id(), "NEW1");
    expect(asked()).toBe("refusal:ar:mop:NEW1");
    expect(v.hand_open).toBeGreaterThan(0);

    // Fixed in D365: load on from the card. Only what was not in yet is sent.
    w.d365.refuse = null;
    v = await buildingApi.answer(id(), { card: "refusal:ar:mop:NEW1", option: "retry" });
    await pump();
    v = await buildingApi.get(id(), "NEW1");
    expect(asked()).toBe("hand:build:list");
    const posts = w.d365.calls.filter((c) => c.method === "POST" && c.path.includes("CustomerPaymentMethods"));
    expect(posts.filter((c) => c.body?.Name === "CASH")).toHaveLength(1);

    // Somebody who does not tick everything carries on; the items stay listed and still count.
    const open = v.hand_open;
    v = await buildingApi.answer(id(), { card: "hand:build:list", option: "later" });
    expect(asked()).toBe("next:build:NEW2");
    expect(v.hand_open).toBe(open);
    const floor = await buildingApi.floor(id(), "ar", "NEW1");
    expect(floor.hand.length).toBeGreaterThan(0);

    await seedLoaded();
    await buildingApi.load(id(), "NEW2", "test");
    await pump();
    v = await buildingApi.get(id(), "NEW2");
    expect(asked()).toBe("signoff:build:all");
    expect(v.hand_open).toBe(open);

    // The hand items are named, not a block.
    const callsBefore = w.d365.calls.length;
    v = await buildingApi.answer(id(), { card: "signoff:build:all", option: "sign" });
    expect(v.project.stage).toBe("signed_off");
    expect(w.d365.calls.length).toBe(callsBefore);

    // The seeded balances only stood for the comparison; the live load does not need them.
    for (const object of ["ledger_balances", "customer_invoices"] as const) {
      await w.store.updateRecords(id(), (await w.store.records(id(), { object, limit: 50 })).map((r) => ({ id: r.id, state: "skipped" as const })));
      await w.store.saveObject(id(), object, { included: false });
    }

    // The live load has its own state: nothing of the test load counts, then both companies go in.
    v = await buildingApi.get(id(), "NEW1");
    expect(v.floors.find((f) => f.id === "ar")?.loaded).toBe(0);
    await buildingApi.load(id(), "NEW1", "live");
    await pump();
    v = await buildingApi.get(id(), "NEW1");
    expect(v.floors.find((f) => f.id === "ar")?.loaded).toBeGreaterThan(0);
    expect(asked()).toBe("next:build:NEW2");
    await buildingApi.load(id(), "NEW2", "live");
    await pump();
    v = await buildingApi.get(id(), "NEW2");
    expect(asked()).toBe("done:build:all");
    expect(v.project.stage).toBe("live");
  });

  it("the create route keeps how the migration starts, and the view says it", async () => {
    const make = async (extra: Record<string, unknown>): Promise<Response> =>
      fetch("/api/migration/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "New", kind: "full", source_type: "fo", target_type: "fo", access: "online", ...extra }) });
    const res = await make({ start: "fresh" });
    expect(res.status).toBe(201);
    const made = ((await res.json()) as { id: string }).id;
    expect((await w.store.project(made))?.options.start).toBe("fresh");
    expect((await buildingApi.get(made)).project.start).toBe("fresh");
    expect((await make({ start: "somewhere" })).status).toBe(422);
    expect((await make({ start: "copy" })).status).toBe(422);
    const plain = ((await (await make({})).json()) as { id: string }).id;
    expect((await w.store.project(plain))?.options.start).toBeUndefined();
    expect((await buildingApi.get(plain)).project.start).toBe("move");
  });

  it("a fresh start walks to the end of its questions through the same routes: a gap card per list with no source, each answered by hand", async () => {
    w = await buildingWorld({ start: "fresh" });
    d = { store: w.store, modules: w.modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps } as unknown as ApiDeps;
    let v = await buildingApi.read(id());
    await pump();
    v = await buildingApi.get(id(), "NEW1");
    expect(v.project.start).toBe("fresh");
    const seen: string[] = [];
    for (let i = 0; i < 150 && v.card?.blocks; i += 1) {
      seen.push(v.card.rule);
      const hand = v.card.options.find((o) => o.id === "hand") ?? v.card.options[0];
      v = await buildingApi.answer(id(), { card: v.card.id, option: hand.id });
    }
    expect(seen).toContain("gap");
    expect(v.card?.blocks ?? false).toBe(false);
  });
});
