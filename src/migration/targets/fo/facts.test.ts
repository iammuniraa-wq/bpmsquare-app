import { describe, expect, it } from "vitest";
import { OnlineError, type OnlineClient } from "../../contract";
import { facts, records } from "./facts";

// Only GET, and only against a fake: nothing here reaches a real system.
function fake(sets: Record<string, Record<string, unknown>[]>): OnlineClient & { urls: string[] } {
  const urls: string[] = [];
  const no = async (): Promise<never> => { throw new Error("read only"); };
  return {
    product: "fo", base: "https://x", urls, post: no, patch: no, putBytes: no, getBytes: no,
    async get<T>(path: string): Promise<T> {
      urls.push(path);
      const set = /^\/data\/([A-Za-z0-9]+)/.exec(path)?.[1] ?? "";
      if (!(set in sets)) throw new OnlineError(`No such list ${set}`, 404);
      return { value: sets[set] } as T;
    },
  };
}
const SETS = {
  LegalEntities: [{ LegalEntityId: "PCBC", Name: "PCBC" }],
  Ledgers: [{ LegalEntityId: "PCBC", ChartOfAccounts: "PCBS", AccountingCurrency: "SAR", FiscalCalendar: "FY" }],
  NumberSequencesV2References: [{ DataTypeName: "CustAccount", NumberSequenceCode: "Acco_2", ScopeValue: "pcbc" }, { DataTypeName: "CustInvoiceId", NumberSequenceCode: "", ScopeValue: "pcbc" }],
  DimensionIntegrationFormats: [{ DimensionFormatName: "L", DimensionFormatType: "DataEntityLedgerDimensionFormat", IsActive: "Yes", FinancialDimensionFormat: "MainAccount-Department" }],
  MainAccounts: [{ MainAccountId: "1000" }],
};

describe("facts", () => {
  it("reads a company, its ledger and what a probe finds; an unknown company does not exist", async () => {
    const c = fake(SETS);
    const f = await facts(c, { companies: ["pcbc", "PCBT"], probes: [{ id: "coa", set: "MainAccounts", company: false }, { id: "x", set: "NoSuch", company: true }], sequences: [] });
    expect(f.companies.PCBC).toMatchObject({ exists: true, currency: "SAR", chart: "PCBS", calendar: true, sequences: ["Customer account"], probes: { coa: 1, x: null } });
    expect(f.companies.PCBT.exists).toBe(false);
    expect(f.dimensions?.ledger).toEqual(["MainAccount", "Department"]);
    expect(c.urls.every((u) => u.startsWith("/data/"))).toBe(true);
  });
  it("what D365 does not answer is unread, not missing", async () => {
    const f = await facts(fake({ LegalEntities: SETS.LegalEntities }), { companies: ["PCBC"], probes: [], sequences: [] });
    expect(f.companies.PCBC).toMatchObject({ exists: true, currency: null, calendar: false, sequences: null });
  });
  it("reads records back, and refuses names that are not plain identifiers", async () => {
    const c = fake({ CustomersV3: [{ CustomerAccount: "C1", Credit: 5 }] });
    expect(await records(c, { set: "CustomersV3", company: "PCBC", select: ["CustomerAccount"] })).toEqual([{ CustomerAccount: "C1", Credit: "5" }]);
    expect(await records(c, { set: "Bad/Set", company: null, select: [] })).toBeNull();
    expect(await records(c, { set: "CustomersV3", company: null, select: ["a b"] })).toBeNull();
    expect(await records(fake({}), { set: "CustomersV3", company: null, select: [] })).toBeNull();
  });
});
