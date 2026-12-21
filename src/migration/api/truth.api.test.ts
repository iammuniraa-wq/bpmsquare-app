import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildingWorld, type BuildingWorld } from "../runner/buildingHarness";
import { tick } from "../runner/tick";
import type { BuildingView } from "../modules/buildingView";
import { buildingApi } from "../ui/api";
import type { ApiDeps, Gate } from "./deps";
import { handle } from "./router";

// The truth test: after every step of a whole copy, whatever the screen calls "loaded" is really in the fake D365 of the system in use, with the planned values,
// and the fake holds nothing that no plan named. Fakes only: no real system is called.

type Rec = Record<string, unknown>;
const SRC: Record<string, Rec[]> = {
  PaymentTerms: [{ Name: "N30", Description: "Net 30" }, { Name: "N60", Description: "Net 60" }],
  CustomerGroups: [{ CustomerGroupId: "G1", Description: "Retail", PaymentTerms: "N30" }, { CustomerGroupId: "G2", Description: "Trade", PaymentTerms: "N60" }],
  CustomerPaymentMethods: [{ Name: "CASH" }, { Name: "CARD" }],
  CustomersV3: [
    { Region: "NEW1", CustomerAccount: "C1", OrganizationName: "Alpha", SalesCurrencyCode: "AED", CustomerGroupId: "G1", PaymentTerms: "N30", PaymentMethod: "CASH" },
    { Region: "NEW2", CustomerAccount: "C2", OrganizationName: "Beta", SalesCurrencyCode: "AED", CustomerGroupId: "G2", PaymentTerms: "N60", PaymentMethod: "CARD" },
    { Region: "NEW1", CustomerAccount: "C3", OrganizationName: "Gamma", SalesCurrencyCode: "AED", CustomerGroupId: "G1", PaymentTerms: "N30", PaymentMethod: "CASH" },
  ],
  // They belong to a customer, so they go where the customer goes.
  CustomerBankAccounts: [
    { Region: "NEW1", CustomerAccountNumber: "C1", BankAccountId: "B1", Name: "Alpha bank" },
    { Region: "NEW2", CustomerAccountNumber: "C2", BankAccountId: "B2", Name: "Beta bank" },
  ],
};
const DIVIDED = ["CustomersV3", "CustomerBankAccounts"];
// Which source record is planned for which company, for the way the customers were divided.
type Divide = "all" | "region";
const planned = (set: string, company: string, divide: Divide, many: boolean): Rec[] =>
  SRC[set].filter((r) => !DIVIDED.includes(set) || !many || divide === "all" || r.Region === company);

let checked = 0;
let w: BuildingWorld;
let d: ApiDeps;
const id = (): string => w.project.id;
const gate = (): Gate => ({ admin: async () => d, bridge: async () => null, cron: async () => null, forTenant: async () => d });

async function setup(o: { targets: string[]; otherSource: boolean }): Promise<void> {
  w = await buildingWorld({ targets: o.targets, otherSource: o.otherSource });
  for (const [set, rows] of Object.entries(SRC)) w.d365.sets.set(set, rows.map((r) => ({ ...r, dataAreaId: "SRC" })));
  d = { store: w.store, modules: w.modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps } as unknown as ApiDeps;
  await w.store.saveCompanies(id(), [{ old_code: "SRC", old_name: "SRC", old_currency: null, mode: "change", new_code: o.targets[0], new_name: o.targets[0], new_currency: "AED", key_prefix: "", restart_numbers: false }]);
  // No journals in this walk: one target would load them as objects, two cannot divide them (that is the by-hand line).
  for (const object of ["customer_invoices", "ledger_balances", "ledger_history"] as const) await w.store.saveObject(id(), object, { included: false });
  // Main accounts and dimension values are one list for every company of a D365. Apart, the walk would have to read and load them as objects; it leaves them out.
  if (o.otherSource) for (const object of ["main_accounts", "dimension_values"] as const) await w.store.saveObject(id(), object, { included: false });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const u = new URL(`https://app.example.com${url}`);
    return handle(new Request(u, init), u.pathname.replace(/^\/api\/migration\//, "").split("/").map(decodeURIComponent), gate());
  });
}
afterEach(() => vi.unstubAllGlobals());

async function pump(): Promise<void> {
  for (let i = 0; i < 120; i += 1) {
    await tick(w.deps, id(), 600_000);
    if (!(await w.store.jobs(id(), { status: ["queued", "leased"] })).length) return;
    w.clock.now = new Date(w.clock.now.getTime() + 30_000);
  }
}

const KEY: Record<string, string> = { PaymentTerms: "Name", CustomerGroups: "CustomerGroupId", CustomerPaymentMethods: "Name", CustomersV3: "CustomerAccount", CustomerBankAccounts: "BankAccountId" };
const STEPS: Record<string, string> = { PaymentTerms: "terms", CustomerGroups: "grp", CustomerPaymentMethods: "mop", CustomersV3: "cust", CustomerBankAccounts: "bank" };

/** Everything the screen shows as loaded is really there, and nothing is there that no plan named. */
async function assertTruth(system: "test" | "live", companies: string[], divide: Divide, extra: { company: string; set: string; key: string }[]): Promise<void> {
  const fake = system === "live" ? w.d365Live : w.d365Target;
  const many = companies.length > 1;
  for (const co of companies) {
    const floor = await buildingApi.floor(id(), "ar", co);
    for (const [set, step] of Object.entries(STEPS)) {
      const item = floor.items.find((i) => i.id === `ar:${step}`);
      if (item?.state !== "loaded") continue;
      checked += 1;
      const there = (fake.sets.get(set) ?? []).filter((r) => r.dataAreaId === co);
      for (const want of planned(set, co, divide, many)) {
        const { Region: _r, ...fields } = want;
        const got = there.find((r) => r[KEY[set]] === fields[KEY[set]]);
        expect(got, `${co} ${set} ${String(fields[KEY[set]])}`).toBeDefined();
        for (const [k, v] of Object.entries(fields)) expect(got?.[k], `${co} ${set} ${k}`).toBe(v);
      }
    }
  }
  for (const [set] of Object.entries(STEPS)) {
    for (const r of fake.sets.get(set) ?? []) {
      if (!companies.includes(String(r.dataAreaId))) continue;
      const first = String(r[KEY[set]]);
      const named = planned(set, String(r.dataAreaId), divide, many).some((p) => String(p[KEY[set]]) === first) || extra.some((e) => e.set === set && e.key === first && e.company === r.dataAreaId);
      expect(named, `nothing named ${r.dataAreaId} ${set} ${first}`).toBe(true);
    }
  }
}

async function answerAll(v: BuildingView, divide: Divide): Promise<BuildingView> {
  for (let i = 0; i < 120 && v.card?.blocks; i += 1) {
    const c = v.card;
    const pick = c.rule === "split" ? c.options.find((o) => o.id === (divide === "all" ? "all" : "f:Region"))! : (c.options.find((o) => o.id === "hand") ?? c.options[0]);
    v = await buildingApi.answer(id(), { card: c.id, option: pick.id });
  }
  return v;
}

async function walk(o: { targets: string[]; otherSource: boolean; divide: Divide }): Promise<void> {
  await setup(o);
  const [first, ...rest] = o.targets;
  w.d365Target.sets.set("CustomerPaymentMethods", [...(w.d365Target.sets.get("CustomerPaymentMethods") ?? []), { Name: "KEEPME", dataAreaId: first }]);
  const extra = [{ company: first, set: "CustomerPaymentMethods", key: "KEEPME" }];
  let v = await buildingApi.read(id());
  await pump();
  v = await buildingApi.get(id(), first);
  v = await answerAll(v, o.divide);
  await assertTruth("test", o.targets, o.divide, extra);

  // One refusal on the first load, fixed, loaded on.
  let refused = false;
  w.d365Target.refuse = (m, set, body) => (!refused && m === "POST" && set === "CustomerGroups" && body.CustomerGroupId === "G2" ? ((refused = true), { status: 400, message: "The number sequence is missing" }) : null);
  await buildingApi.load(id(), first, "test");
  await pump();
  v = await buildingApi.get(id(), first);
  expect(v.card?.rule).toBe("refusal");
  await assertTruth("test", o.targets, o.divide, extra);
  v = await buildingApi.answer(id(), { card: v.card?.id ?? "", option: "retry" });
  await pump();
  await assertTruth("test", o.targets, o.divide, extra);
  expect(w.d365Target.sets.get("CustomerPaymentMethods")?.some((r) => r.Name === "KEEPME" && r.dataAreaId === first)).toBe(true);

  for (const co of [first, ...rest]) {
    v = await buildingApi.get(id(), co);
    if (v.card?.rule === "hand") v = await buildingApi.answer(id(), { card: v.card.id, option: "later" });
    if (co !== first) { await buildingApi.load(id(), co, "test"); await pump(); }
    await assertTruth("test", o.targets, o.divide, extra);
  }
  v = await buildingApi.get(id(), o.targets[o.targets.length - 1]);
  if (v.card?.rule === "hand") v = await buildingApi.answer(id(), { card: v.card.id, option: "later" });
  expect(`${v.card?.id}`).toBe("signoff:build:all");
  if (!o.otherSource) {
    // Shared lists of one D365 are never loaded, and the screen says so.
    const fnd = await buildingApi.floor(id(), "fnd", first);
    expect(fnd.items.find((i) => i.id === "gl:ma")?.state).toBe("shared");
    expect((await w.store.jobs(id())).some((j) => j.kind === "load" && (j.object === "main_accounts" || j.object === "dimension_values"))).toBe(false);
  }
  v = await buildingApi.answer(id(), { card: v.card?.id ?? "", option: "sign" });
  expect(v.project.stage).toBe("signed_off");

  checked = 0;
  for (const co of o.targets) { await buildingApi.load(id(), co, "live"); await pump(); await assertTruth("live", o.targets, o.divide, []); }
  // Every company, all five lists: the live check was not an empty one.
  expect(checked).toBeGreaterThanOrEqual(o.targets.length * 5);
  v = await buildingApi.get(id(), o.targets[o.targets.length - 1]);
  expect(v.card?.rule).toBe("done");
  expect(v.project.stage).toBe("live");
}

// Each walk is six whole loads, so it gets its own time limit.
describe("the truth: what the screen calls loaded is in D365", { timeout: 120_000 }, () => {
  it("two companies in one D365, everyone to every company", () => walk({ targets: ["NEW1", "NEW2"], otherSource: false, divide: "all" }));
  it("two companies in one D365, each customer to the company its region names", () => walk({ targets: ["NEW1", "NEW2"], otherSource: false, divide: "region" }));
  it("one company", () => walk({ targets: ["NEW1"], otherSource: false, divide: "all" }));
  it("source and new system apart, two companies", () => walk({ targets: ["NEW1", "NEW2"], otherSource: true, divide: "all" }));

  it("journals of a split are not loaded and not claimed: one by-hand line each, counted, named at sign-off", async () => {
    await setup({ targets: ["NEW1", "NEW2"], otherSource: false });
    await buildingApi.read(id());
    await pump();
    const v = await buildingApi.get(id(), "NEW1");
    const ar = await buildingApi.floor(id(), "ar", "NEW1");
    expect(ar.items.find((i) => i.id === "ar:open")?.state).toBe("hand");
    expect(ar.hand.some((h) => h.label.startsWith("Open invoices: not divided between companies yet"))).toBe(true);
    expect(v.hand_open).toBeGreaterThan(0);
    expect((await w.store.jobs(id())).some((j) => j.kind === "load" && j.object === "customer_invoices")).toBe(false);
  });

  it("a value that no company takes stays a question and is never dropped", async () => {
    await setup({ targets: ["NEW1", "NEW2"], otherSource: false });
    w.d365.sets.set("CustomersV3", [...(w.d365.sets.get("CustomersV3") ?? []), { Region: "ELSEWHERE", CustomerAccount: "C9", OrganizationName: "Nine", SalesCurrencyCode: "AED", CustomerGroupId: "G1", PaymentTerms: "N30", PaymentMethod: "CASH", dataAreaId: "SRC" }]);
    await buildingApi.read(id());
    await pump();
    let v = await buildingApi.get(id(), "NEW1");
    for (let i = 0; i < 120 && v.card?.blocks && v.card.rule !== "fix"; i += 1) {
      const c = v.card;
      const pick = c.rule === "split" ? c.options.find((o) => o.id === "f:Region") : (c.options.find((o) => o.id === "hand") ?? c.options[0]);
      v = await buildingApi.answer(id(), { card: c.id, option: pick?.id ?? c.options[0].id });
    }
    expect(v.card?.rule).toBe("fix");
    expect(v.card?.title).toContain("belong to no company");
    await expect(buildingApi.load(id(), "NEW1", "test")).rejects.toMatchObject({ status: 409 });
  });
});
