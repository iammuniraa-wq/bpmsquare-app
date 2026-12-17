// One test per finding of the review of commit 6c0929d4 that e2e.test.ts does not already walk through.
import { describe, expect, it } from "vitest";
import type { CompanyMap, TargetType } from "./contract";
import { idParam } from "./api/http";
import { runCron } from "./api/cron";
import type { Gate } from "./api/deps";
import { roundMoney, roundTo } from "./engine/decimal";
import { compareTotals } from "./engine/totals";
import { dec } from "./online/odata";
import { harness } from "./runner/harness";
import { planRead } from "./runner/plan";
import { proposeCompanies } from "./runner/read";
import { gp } from "./sources/gp";
import { ax2012 } from "./sources/ax2012";
import { wholeNumber } from "./targets/fo/dmf";

describe("amounts", () => {
  it("keeps three decimals where the currency has them and rounds half away from zero on both sides", () => {
    expect([roundMoney(1.2345, "KWD"), roundMoney(-1.2345, "KWD"), roundMoney(1.005, "USD"), roundMoney(-1.005, "USD")]).toEqual([1.235, -1.235, 1.01, -1.01]);
    expect([roundTo(0.0000015, 6), roundMoney(1.2345, null)]).toEqual([0.000002, 1.2345]);
  });
  it("does not let the totals tolerance hide a difference of one thousandth in a three-decimal currency", () => {
    const company: CompanyMap = { old_code: "K", old_name: "K", old_currency: "KWD", mode: "as_is", new_code: "K", new_name: "K", new_currency: "KWD", key_prefix: "", restart_numbers: true };
    const line = (currency: string, oldAmount: number, newAmount: number) => compareTotals({
      companies: [{ ...company, old_currency: currency, new_currency: currency }], included: new Set(["ledger_balances"]),
      control: [{ metric: "debit", company: "K", old_amount: oldAmount }], loaded: [{ metric: "debit", company: "K", new_amount: newAmount }],
    }).find((l) => l.metric === "debit")?.match;
    expect([line("KWD", 10.001, 10), line("KWD", 10, 10), line("USD", 10.001, 10)]).toEqual([false, true, true]);
  });
  it("stops on an amount of the old system that cannot be read", () => {
    expect([dec("1,234.50"), dec(""), dec(null)]).toEqual([1234.5, 0, 0]);
    expect(() => dec("1.234,50")).toThrow(/cannot be read/);
    expect(() => dec("12a")).toThrow(/cannot be read/);
  });
});

describe("two rows with one key", () => {
  it("stops the reading and names the key instead of keeping one of them", async () => {
    const h = await harness({
      source: "bc", target: "fo", access: "online", include: ["customers"],
      old: { companies: [{ code: "NOR", name: "Norway", currency: "NOK" }], rows: { customers: { NOR: [{ ACCOUNTNUM: "C1", NAME: "One" }, { ACCOUNTNUM: "C2", NAME: "Two" }, { ACCOUNTNUM: "C3", NAME: "Three" }, { ACCOUNTNUM: "C1", NAME: "Other" }] } } },
      online: { page: 2, waits: 0, fail: [] },
    });
    await planRead(h.store, await h.project());
    await h.drive();
    const failed = (await h.store.jobs(h.projectId, { status: ["failed"] })).map((j) => j.message);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatch(/more than one row has the same key: C1/);
  });
  it("numbers the open items of GP and AX that share customer and invoice number", () => {
    const ctx = { company: "TWO", schema: {}, cutover: "2026-12-31" };
    for (const pack of [gp, ax2012]) for (const o of ["customer_invoices", "vendor_invoices"] as const) expect(pack.sql(o, ctx), `${pack.id} ${o}`).toMatch(/ROW_NUMBER\(\) OVER \(PARTITION BY/);
  });
});

describe("the final run", () => {
  it("does not create or load a company that appeared after the sign-off", () => {
    const project = { kind: "full" as const, target_type: "bc" as TargetType, options: {} };
    const found = [{ code: "NEW", name: "New", currency: "EUR" }];
    expect(proposeCompanies(project, [], found, true)[0].mode).toBe("skip");
    expect(proposeCompanies(project, [], found, false)[0].mode).not.toBe("skip");
  });
});

describe("addresses and schedule", () => {
  it("answers not found for an id that is not a UUID", () => {
    for (const bad of ["1", "abc", "-".repeat(36), "0".repeat(36)]) expect(() => idParam(bad)).toThrow(/not found/);
    expect(idParam("11111111-2222-3333-4444-555555555555")).toBeTruthy();
  });
  it("does not start the timed run with the same workspace every time", async () => {
    const seen: string[] = [];
    const gate = { forTenant: async (t: string) => { seen.push(t); throw new Error("no tables"); } } as unknown as Gate;
    for (const minute of [0, 1, 2]) await runCron(gate, ["a", "b", "c"], 50_000, () => minute * 60_000);
    expect([seen[0], seen[3], seen[6]]).toEqual(["a", "b", "c"]);
  });
  it("reads an error-file line number written with thousands separators", () => {
    expect([wholeNumber("1,234"), wholeNumber("1.234"), wholeNumber("12.00"), wholeNumber("7")]).toEqual([1234, 1234, 12, 7]);
  });
});
