import { beforeEach, describe, expect, it } from "vitest";
import { buildingWorld, type BuildingWorld } from "../runner/buildingHarness";
import { planContextRead, planReading } from "../runner/evidence";
import { tick } from "../runner/tick";
import { BUILD, CHECK } from "../modules/buildInput";
import type { ApiDeps, Gate } from "./deps";
import { handle } from "./router";

// Made-up companies, vendors and bank details only: SRC copied to NEW1 inside one D365.
let w: BuildingWorld;
let d: ApiDeps;
const id = (): string => w.project.id;
const IBAN = "GB29NWBK60161331926819";

const gate = (): Gate => ({ admin: async () => d, bridge: async () => null, cron: async () => null, forTenant: async () => d });
async function call(method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: {} };
  if (body !== undefined) { init.body = JSON.stringify(body); (init.headers as Record<string, string>)["content-type"] = "application/json"; }
  const res = await handle(new Request(`https://app.example.com/api/migration/${path}`, init), path.split("?")[0].split("/"), gate());
  const text = await res.clone().text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* a download */ }
  return { status: res.status, body: json, text };
}
const answer = (key: string, value: string | null) => call("PUT", `projects/${id()}/modules/ap/answers`, { key, value });
const read = async (): Promise<void> => {
  await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
  await tick(w.deps, id(), 600_000);
};
const bankCalls = (): number => w.d365.calls.filter((c) => /VendorBankAccounts/.test(c.path)).length;

beforeEach(async () => {
  w = await buildingWorld();
  w.d365.sets.set("VendorsV3", [{ VendorAccountNumber: "V1", VendorOrganizationName: "One", dataAreaId: "SRC" }]);
  w.d365.sets.set("VendorBankAccounts", [{ VendorAccountNumber: "V1", VendorBankAccountId: "B1", BankName: "Bank", IBAN, dataAreaId: "SRC" }]);
  w.d365.sets.set("PaymentTerms", [{ Name: "N30", dataAreaId: "NEW1" }]);
  d = { store: w.store, modules: w.modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps } as unknown as ApiDeps;
});

describe("vendor bank accounts behind their question", () => {
  it("are not even read while the answer is open or Do not copy", async () => {
    await answer("vendors", "Bring them");
    await read();
    expect(bankCalls()).toBe(0);
    await answer("bank", "Do not copy");
    await read();
    expect(bankCalls()).toBe(0);
    const ev = (await w.modules.evidences(id()))["ap:bank"];
    expect(ev?.source ?? null).toBeNull();
  });

  it("are read once a person answers Copy them, and what was read goes when the answer goes back", async () => {
    await answer("vendors", "Bring them");
    await answer("bank", "Copy them");
    await read();
    expect(bankCalls()).toBeGreaterThan(0);
    expect((await w.modules.evidences(id()))["ap:bank"].source?.length).toBe(1);
    await answer("bank", "Do not copy");
    expect((await w.modules.evidences(id()))["ap:bank"]?.source ?? null).toBeNull();
  });

  it("show the bank details only by their last characters, and are never given out as a file", async () => {
    await answer("vendors", "Bring them");
    await answer("bank", "Copy them");
    await read();
    const item = await call("GET", `projects/${id()}/building/items/ap/bank?company=NEW1`);
    expect(item.status).toBe(200);
    expect(item.text).not.toContain(IBAN);
    expect(item.text).not.toContain("GB29NWBK");
    for (const what of ["template", "data"]) {
      const r = await call("GET", `projects/${id()}/modules/ap/steps/bank/${what}`);
      expect(r.status, what).toBe(422);
      expect(r.text, what).not.toContain(IBAN);
    }
  });
});

describe("the company check", () => {
  it("is read with GET requests only, one per step, and kept with the reading", async () => {
    await answer("vendors", "Bring them");
    await read();
    expect(w.d365.calls.length).toBeGreaterThan(0);
    expect(w.d365.calls.every((c) => c.method === "GET")).toBe(true);
    const row = (await w.modules.steps(id(), BUILD)).find((r) => r.step === CHECK);
    expect(row?.extra.context).toMatchObject({ system: "test", company: "NEW1", how: "session" });
  });

  it("read again plans only the company check", async () => {
    await read();
    const before = (await w.store.jobs(id())).length;
    await planContextRead(w.store, w.modules, w.project, w.clock.now.toISOString());
    const added = (await w.store.jobs(id())).slice(before);
    expect(added).toHaveLength(1);
    expect(added[0].state).toMatchObject({ context: true });
  });
});
