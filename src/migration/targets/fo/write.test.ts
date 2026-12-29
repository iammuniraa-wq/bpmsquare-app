import { describe, expect, it } from "vitest";
import { OnlineError, type OnlineClient } from "../../contract";
import { bodyOf, insert, insertAddress, keyAddress, readAddresses, readKeys, refusedField, update, updateAddress, type Target } from "./write";

type Call = { method: string; path: string; body?: unknown };
function fake(answer: (c: Call) => unknown = () => ({})) {
  const calls: Call[] = [];
  const go = async (method: string, path: string, body?: unknown) => {
    const c = { method, path, body };
    calls.push(c);
    const r = answer(c);
    if (r instanceof Error) throw r;
    return r;
  };
  const client = { product: "fo", base: "https://x", get: (p: string) => go("GET", p), post: (p: string, b: unknown) => go("POST", p, b), patch: (p: string, b: unknown) => go("PATCH", p, b), putBytes: async () => undefined, getBytes: async () => new Uint8Array() } as unknown as OnlineClient;
  return { client, calls };
}

const list: Target = { set: "Things", keys: ["Name"], scope: "co" };
const composite: Target = { set: "Lines", keys: ["Profile", "Code"], scope: "co" };
const perField: Target = { set: "Accounts", keys: ["CurrencyCode", "LegalEntityId"], scope: { companyField: "LegalEntityId" } };
const shared: Target = { set: "Currencies", keys: ["CurrencyCode"], scope: "shared" };

describe("addresses", () => {
  it("quotes strings and puts the company first for a record of one company", () => {
    expect(keyAddress(list, { Name: "O'Neil" }, "NEW1")).toBe("/data/Things(dataAreaId='NEW1',Name='O''Neil')");
    expect(keyAddress(composite, { Profile: "P", Code: "C" }, "NEW1")).toBe("/data/Lines(dataAreaId='NEW1',Profile='P',Code='C')");
  });
  it("takes the company from the named field when it is part of the key", () => {
    expect(keyAddress(perField, { CurrencyCode: "AED", LegalEntityId: "OLD" }, "NEW1")).toBe("/data/Accounts(CurrencyCode='AED',LegalEntityId='NEW1')");
  });
  it("encodes a key value that a path cannot carry, after doubling its quotes", () => {
    const t: Target = { set: "Things", keys: ["Name"], scope: "shared" };
    expect(keyAddress(t, { Name: "A/B#C?D%E&F G" }, "NEW1")).toBe("/data/Things(Name='A%2FB%23C%3FD%25E%26F%20G')");
    expect(keyAddress(t, { Name: "O'Neil/1" }, "NEW1")).toBe("/data/Things(Name='O''Neil%2F1')");
    expect(keyAddress(list, { Name: "a/b" }, "NEW1")).toBe("/data/Things(dataAreaId='NEW1',Name='a%2Fb')");
  });
  it("has no company for a shared list", () => {
    expect(keyAddress(shared, { CurrencyCode: "AED" }, "NEW1")).toBe("/data/Currencies(CurrencyCode='AED')");
    expect(insertAddress(shared)).toBe("/data/Currencies");
  });
  it("goes across companies only for a record of one company", () => {
    expect(insertAddress(list)).toBe("/data/Things?cross-company=true");
    expect(updateAddress(list, { Name: "A" }, "NEW1")).toBe("/data/Things(dataAreaId='NEW1',Name='A')?cross-company=true");
    expect(insertAddress(perField)).toBe("/data/Accounts");
  });
});

describe("bodyOf", () => {
  it("sets the company in the right field and leaves out empty values and system fields", () => {
    expect(bodyOf({ Name: "A", Note: "", Other: null, "@odata.etag": "x", dataAreaId: "OLD" }, list, "NEW1")).toEqual({ Name: "A", dataAreaId: "NEW1" });
    expect(bodyOf({ CurrencyCode: "AED", LegalEntityId: "OLD" }, perField, "NEW1")).toEqual({ CurrencyCode: "AED", LegalEntityId: "NEW1" });
    expect(bodyOf({ CurrencyCode: "AED" }, shared, "NEW1")).toEqual({ CurrencyCode: "AED" });
  });
});

describe("insert and update", () => {
  it("posts the record with the company", async () => {
    const f = fake();
    const r = await insert(f.client, list, { Name: "ZZ-1", Description: "x" }, "NEW1");
    expect(r).toEqual({ ok: true, key: "zz-1", dropped: [] });
    expect(f.calls).toEqual([{ method: "POST", path: "/data/Things?cross-company=true", body: { Name: "ZZ-1", Description: "x", dataAreaId: "NEW1" } }]);
  });
  it("says IEEE754Compatible on every write, so a 64-bit or decimal value read as text is taken", async () => {
    const seen: unknown[] = [];
    const client = { product: "fo", base: "https://x", get: async () => ({}), post: async (_p: string, _b: unknown, h?: unknown) => { seen.push(h); return {}; }, patch: async (_p: string, _b: unknown, h?: unknown) => { seen.push(h); return {}; }, putBytes: async () => undefined, getBytes: async () => new Uint8Array() } as unknown as OnlineClient;
    await insert(client, list, { Name: "P26/18", Establishment: "0" }, "NEW1");
    await update(client, list, { Name: "P26/18", Description: "x" }, ["Description"], "NEW1");
    expect(seen).toEqual([{ "content-type": "application/json;IEEE754Compatible=true" }, { "content-type": "application/json;IEEE754Compatible=true" }]);
  });
  it("patches only the fields that change and never the key or the company", async () => {
    const f = fake();
    await update(f.client, list, { Name: "A", Description: "new", dataAreaId: "NEW1" }, ["Name", "Description", "dataAreaId"], "NEW1");
    expect(f.calls[0]).toEqual({ method: "PATCH", path: "/data/Things(dataAreaId='NEW1',Name='A')?cross-company=true", body: { Description: "new" } });
  });
  it("returns a refusal instead of throwing it", async () => {
    const f = fake(() => new OnlineError("Customer group G does not exist", 400));
    expect(await insert(f.client, list, { Name: "A" }, "NEW1")).toMatchObject({ ok: false, status: 400, message: "Customer group G does not exist" });
  });
  it("drops a field the refusal names, at most twice, then reports", async () => {
    const f = fake((c) => {
      const body = c.body as Record<string, unknown>;
      if ("Bad1" in body) return new OnlineError("Field 'Bad1' cannot be written", 400);
      if ("Bad2" in body) return new OnlineError("Field 'Bad2' is read-only", 400);
      if ("Bad3" in body) return new OnlineError("Field 'Bad3' is read-only", 400);
      return {};
    });
    const two = await insert(f.client, list, { Name: "A", Bad1: "1", Bad2: "2" }, "NEW1");
    expect(two).toEqual({ ok: true, key: "a", dropped: ["Bad1", "Bad2"] });
    const f2 = fake((c) => ("Bad3" in (c.body as object) || "Bad1" in (c.body as object) || "Bad2" in (c.body as object) ? new OnlineError("Fields Bad1 Bad2 Bad3 cannot be written", 400) : {}));
    const three = await insert(f2.client, list, { Name: "A", Bad1: "1", Bad2: "2", Bad3: "3" }, "NEW1");
    expect(three.ok).toBe(false);
    expect(three.dropped).toHaveLength(2);
  });
  it("returns a bad value or a missing reference as a refusal and never strips the field", async () => {
    const f = fake(() => new OnlineError("The value X in field PaymentTermId does not exist", 400));
    const r = await insert(f.client, list, { Name: "A", PaymentTermId: "X" }, "NEW1");
    expect(r).toMatchObject({ ok: false, status: 400, dropped: [] });
    expect(f.calls).toHaveLength(1);
    expect(refusedField("Value for PaymentTermId is not valid", { Name: "A", PaymentTermId: "X" }, ["Name"])).toBeNull();
    expect(refusedField("PaymentTermId cannot be empty", { Name: "A", PaymentTermId: "X" }, ["Name"])).toBeNull();
  });
  it("drops a field only for the messages that say it cannot be written", () => {
    const rec = { Name: "A", FieldOne: "1" };
    for (const m of ["Field FieldOne is read-only", "FieldOne cannot be edited", "FieldOne cannot be set on create", "FieldOne is not allowed on create", "Could not find a property named 'FieldOne' on type 'Thing'", "The property FieldOne does not exist on type Thing"]) {
      expect(refusedField(m, rec, ["Name"]), m).toBe("FieldOne");
    }
  });
  it("never drops a key or the company", () => {
    expect(refusedField("Name is missing for dataAreaId", { Name: "A", dataAreaId: "N" }, ["Name", "dataAreaId"])).toBeNull();
  });
  it("lets a 429 and a lost connection through", async () => {
    await expect(insert(fake(() => new OnlineError("wait", 429, true, 5)).client, list, { Name: "A" }, "NEW1")).rejects.toMatchObject({ status: 429 });
    await expect(insert(fake(() => new OnlineError("gone", 0, true)).client, list, { Name: "A" }, "NEW1")).rejects.toMatchObject({ status: 0 });
  });
});

describe("readKeys", () => {
  it("filters on the company and the keys, in short groups", () => {
    const keys = Array.from({ length: 30 }, (_, i) => ({ Name: `K${i}` }));
    const urls = readAddresses(list, keys, "NEW1");
    expect(urls).toHaveLength(3);
    const first = decodeURIComponent(urls[0]);
    expect(first).toContain("cross-company=true");
    expect(first).toContain("dataAreaId eq 'NEW1' and ((Name eq 'K0') or (Name eq 'K1')");
    expect(first).toContain("$select=Name,dataAreaId");
  });
  it("uses the company field of a per-field list and no company for a shared one", () => {
    expect(decodeURIComponent(readAddresses(perField, [{ CurrencyCode: "AED" }], "NEW1")[0])).toContain("LegalEntityId eq 'NEW1' and (CurrencyCode eq 'AED')");
    expect(decodeURIComponent(readAddresses(shared, [{ CurrencyCode: "AED" }], "NEW1")[0])).not.toContain("NEW1");
  });
  it("returns the keys that are there, without case", async () => {
    const f = fake(() => ({ value: [{ Name: "Zz-1", dataAreaId: "NEW1" }] }));
    const found = await readKeys(f.client, list, [{ Name: "ZZ-1" }, { Name: "ZZ-2" }], "NEW1");
    expect([...found]).toEqual(["zz-1"]);
  });
});
