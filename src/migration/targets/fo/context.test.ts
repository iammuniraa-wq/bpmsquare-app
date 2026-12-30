import { describe, expect, it } from "vitest";
import { OnlineError, type OnlineClient } from "../../contract";
import { context } from "./context";

// A made-up D365: its session works in SRC; the application's user is "integ".
type Rows = Record<string, Record<string, unknown>[]>;
function fake(sets: Rows, missing: string[] = []): { client: OnlineClient; calls: { method: string; path: string }[] } {
  const calls: { method: string; path: string }[] = [];
  const client = {
    product: "fo", base: "https://x",
    get: async (path: string) => {
      calls.push({ method: "GET", path });
      const set = /\/data\/([A-Za-z0-9]+)/.exec(path)![1];
      if (missing.includes(set)) throw new OnlineError("Not found", 404);
      const text = decodeURIComponent(path);
      const terms = [...text.matchAll(/([A-Za-z]+) eq '([^']*)'/g)];
      return { value: (sets[set] ?? []).filter((r) => terms.every((m) => String(r[m[1]] ?? "") === m[2])) };
    },
    post: async (path: string) => { calls.push({ method: "POST", path }); return {}; },
    patch: async (path: string) => { calls.push({ method: "PATCH", path }); return {}; },
  } as unknown as OnlineClient;
  return { client, calls };
}
const WORLD: Rows = {
  PaymentTerms: [{ dataAreaId: "src", Name: "N30" }],
  SysAADClientTables: [{ AADClientId: "11111111-2222", UserId: "integ" }],
  SystemUsers: [{ UserID: "integ", UserName: "Integration", Company: "SRC" }],
  NumberSequencesV2References: [{ ScopeValue: "NEW1", DataTypeName: "VendAccount", NumberSequenceCode: "VEND_NEW1" }],
  NumberSequencesV2: [{ NumberSequenceCode: "VEND_NEW1", Manual: "Yes" }],
};
const ask = { clientId: "11111111-2222", companies: ["NEW1"], sequences: ["VendAccount", "AssetId"], sets: ["PaymentTerms", "VendorsV3"] };

describe("who the connection writes as", () => {
  it("reads the session's company, the user and the new company's sequences with GET requests only", async () => {
    const f = fake(WORLD);
    const c = await context(f.client, ask);
    expect(c).toEqual({
      user: "Integration (integ)", company: "SRC", how: "session", message: null,
      sequences: { NEW1: { VendAccount: { code: "VEND_NEW1", manual: true }, AssetId: { code: null, manual: null } } },
    });
    expect(f.calls.every((x) => x.method === "GET")).toBe(true);
    expect(f.calls.some((x) => /PaymentTerms/.test(x.path) && !/cross-company/.test(x.path))).toBe(true);
  });

  it("falls back to the user's company when no list gives a record, and says so when neither can be read", async () => {
    const noRows = { ...WORLD, PaymentTerms: [] };
    expect(await context(fake(noRows).client, ask)).toMatchObject({ company: "SRC", how: "user" });
    const nothing = await context(fake({}, ["SysAADClientTables", "EntraApplications", "AADClientApplications"]).client, ask);
    expect(nothing).toMatchObject({ user: null, company: null, how: null });
    expect(nothing.message).toMatch(/could not be read/);
  });

  it("never sends a client id that is not one", async () => {
    const f = fake(WORLD);
    await context(f.client, { ...ask, clientId: "x' or 1 eq 1" });
    expect(f.calls.some((x) => /SysAADClientTables|SystemUsers/.test(x.path))).toBe(false);
  });
});
