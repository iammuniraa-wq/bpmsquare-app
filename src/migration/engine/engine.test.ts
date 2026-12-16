import { describe, expect, it } from "vitest";
import type { CompanyMap, ObjectId } from "../contract";
import { defaultFields } from "./check";
import { minus, plain, same, sum } from "./decimal";
import { parseBool, parseDate, parseNumber } from "./parse";
import { canFinal, canSign, nextAction, steps, type ProgressInput } from "./progress";
import { compareTotals, totalsFromRaw, totalsFromRows } from "./totals";
import { decide } from "./values";

const company = (old_code: string, o: Partial<CompanyMap> = {}): CompanyMap => ({
  old_code, old_name: old_code, old_currency: "SEK", mode: "as_is", new_code: old_code, new_name: old_code, new_currency: "SEK", key_prefix: "", restart_numbers: false, ...o,
});

describe("decimal", () => {
  it("adds money without drift", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(sum([0.1, 0.2])).toBe(0.3);
    expect(sum(Array.from({ length: 100000 }, () => 0.01))).toBe(1000);
    expect(sum([1234567890.12, -1234567890.11, null, undefined])).toBe(0.01);
    expect(sum([])).toBe(0);
    expect(minus(1000000.1, 0.3)).toBe(999999.8);
    expect(sum([-0.005, 0.005])).toBe(0);
  });
  it("compares to the cent", () => {
    expect(same(100.004, 100)).toBe(true);
    expect(same(100.01, 100)).toBe(false);
    expect(same(-5, -5.009999)).toBe(true);
  });
  it("writes numbers plainly", () => {
    expect([plain(10000.5), plain(1), plain(-0), plain(1e-7), plain(0.000001), plain(123456789012.25)]).toEqual(["10000.5", "1", "0", "0", "0.000001", "123456789012.25"]);
  });
});

describe("parse", () => {
  it("numbers", () => {
    expect(parseNumber("1,234.50")).toEqual({ ok: true, value: 1234.5 });
    expect(parseNumber(" -1,234,567.891 ")).toEqual({ ok: true, value: -1234567.891 });
    expect(parseNumber(1234.5)).toEqual({ ok: true, value: 1234.5 });
    expect(parseNumber(".5")).toEqual({ ok: true, value: 0.5 });
    expect(parseNumber("")).toEqual({ ok: true, value: null });
    expect(parseNumber(null)).toEqual({ ok: true, value: null });
    for (const bad of ["12,5", "1.234,50", "1,23,456", "abc", "12 kr", "1e5x", "--1", true, NaN, Infinity]) expect(parseNumber(bad).ok).toBe(false);
  });
  it("dates", () => {
    expect(parseDate("2024-02-29")).toEqual({ ok: true, value: "2024-02-29" });
    expect(parseDate("2024-02-29T13:45:10.123+01:00")).toEqual({ ok: true, value: "2024-02-29" });
    expect(parseDate("2024-02-29 00:00:00")).toEqual({ ok: true, value: "2024-02-29" });
    expect(parseDate("1900-01-01T00:00:00")).toEqual({ ok: true, value: null });
    expect(parseDate("1753-01-01")).toEqual({ ok: true, value: null });
    for (const bad of ["2023-02-29", "2024-13-01", "29.02.2024", "20240229", "2024-2-9", 45000, "2024-02-29Tnoon"]) expect(parseDate(bad).ok).toBe(false);
  });
  it("yes and no", () => {
    expect([1, "1", "TRUE", "Yes", true].map((v) => parseBool(v))).toEqual(Array(5).fill({ ok: true, value: true }));
    expect([0, "0", "false", "NO", false].map((v) => parseBool(v))).toEqual(Array(5).fill({ ok: true, value: false }));
    expect(parseBool("")).toEqual({ ok: true, value: null });
    expect(parseBool(2).ok).toBe(false);
  });
});

describe("decide", () => {
  const existing = new Set(["NET30", "Net45", "net45"]);
  it("follows the order of the design", () => {
    expect(decide("payment_terms", "N30", { user: new Map([["N30", "NET30"]]), existing, provided: true })).toBe("NET30");
    expect(decide("payment_terms", "NET30", { existing, provided: false })).toBe("NET30");
    expect(decide("payment_terms", "net30", { existing, provided: true })).toBe("NET30");
    expect(decide("payment_terms", "NET45", { existing, provided: false })).toBe("Net45");
    expect(decide("payment_terms", "N60", { existing, provided: true })).toBe("N60");
    expect(decide("payment_terms", "N60", { existing: new Set(), provided: false })).toBe("N60");
    expect(decide("payment_terms", "N60", { provided: false })).toBe("N60");
    expect(decide("payment_terms", "N60", { existing, provided: false })).toBeNull();
  });
  it("matches the old value exactly as spelled for the user's choice", () => {
    const user = new Map([["n30", "NET30"]]);
    expect(decide("payment_terms", "N30", { user, existing, provided: false })).toBeNull();
  });
});

describe("totals", () => {
  const included = new Set<ObjectId>(["ledger_balances", "customer_invoices", "bank_balances"]);
  const companies = [company("NOR", { mode: "change", new_code: "SCAN" }), company("SWE", { mode: "merge", new_code: "SCAN" }), company("FIN"), company("DAT", { mode: "skip" })];

  it("adds old companies into the new one and compares to the cent", () => {
    const lines = compareTotals({
      companies, included,
      control: [
        { metric: "debit", company: "NOR", old_amount: 1000000.1 }, { metric: "debit", company: "SWE", old_amount: 0.2 }, { metric: "debit", company: "FIN", old_amount: 500 },
        { metric: "debit", company: "DAT", old_amount: 999 },
        { metric: "credit", company: "NOR", old_amount: 1000000.1 }, { metric: "credit", company: "SWE", old_amount: 0.2 }, { metric: "credit", company: "FIN", old_amount: 500 },
        { metric: "customers", company: "NOR", old_amount: 250.25 }, { metric: "customers", company: "FIN", old_amount: 10 },
        { metric: "stock", company: "NOR", old_amount: 77 },
        { metric: "bank", company: "nor", old_amount: -40.5 }, { metric: "bank", company: "SWE", old_amount: 40.5 }, { metric: "bank", company: "FIN", old_amount: 0 },
      ],
      loaded: [
        { metric: "debit", company: "SCAN", new_amount: 1000000.3 }, { metric: "credit", company: "SCAN", new_amount: 1000000.29 }, { metric: "debit", company: "FIN", new_amount: 500.004 },
        { metric: "credit", company: "FIN", new_amount: 500 }, { metric: "customers", company: "SCAN", new_amount: 250.25 }, { metric: "bank", company: "SCAN", new_amount: 0 },
      ],
    });
    const line = (metric: string, co: string) => lines.find((l) => l.metric === metric && l.company === co);
    expect(lines.map((l) => `${l.metric}/${l.company}`)).toEqual(["debit/SCAN", "debit/FIN", "credit/SCAN", "credit/FIN", "customers/SCAN", "customers/FIN", "bank/SCAN", "bank/FIN"]);
    expect(line("debit", "SCAN")).toEqual({ metric: "debit", label: "Trial balance, debit", company: "SCAN", old_amount: 1000000.3, new_amount: 1000000.3, difference: 0, match: true, object: "ledger_balances", from_rows: false });
    expect(line("credit", "SCAN")).toMatchObject({ old_amount: 1000000.3, new_amount: 1000000.29, difference: -0.01, match: false });
    expect(line("debit", "FIN")).toMatchObject({ difference: 0.004, match: true });
    expect(line("customers", "SCAN")).toMatchObject({ old_amount: null, new_amount: 250.25, difference: null, match: false });
    expect(line("customers", "FIN")).toMatchObject({ old_amount: 10, new_amount: null, difference: null, match: false });
    expect(line("bank", "SCAN")).toMatchObject({ old_amount: 0, new_amount: 0, match: true });
  });

  it("totals from checked records and from file rows", () => {
    const data = [{ account: "1930", debit: 0.1, credit: 0 }, { account: "1940", debit: 0.2, credit: 0 }, { account: "2440", debit: 0, credit: 0.3 }];
    expect(totalsFromRows("ledger_balances", data)).toEqual({ debit: 0.3, credit: 0.3 });
    expect(totalsFromRows("ledger_balances", [...data.map((d) => ({ data: d })), { data: null }])).toEqual({ debit: 0.3, credit: 0.3 });
    expect(totalsFromRows("customer_invoices", [{ amount: 100, amount_lcy: 1148.24 }, { amount: -10, amount_lcy: -114.82 }])).toEqual({ customers: 1033.42 });
    expect(totalsFromRows("stock_on_hand", [{ value: 12.345 }, { value: null }])).toEqual({ stock: 12.345 });
    expect(totalsFromRows("customers", [{ credit_limit: 5 }])).toEqual({});
    const fields = defaultFields("bank_balances", { bank: "Bank", currency: "Currency", amount: "Balance", amount_lcy: "Balance LCY" });
    expect(totalsFromRaw("bank_balances", fields, [{ "Balance LCY": "1,000.10" }, { "Balance LCY": 0.2 }, { "Balance LCY": "n/a" }, { "Balance LCY": null }])).toEqual({ bank: 1000.3 });
  });
});

describe("progress", () => {
  const obj = (id: ObjectId, total: number, waiting = 0) => ({ id, included: true, total, ready: total - waiting, waiting, loaded: 0, failed: 0 });
  const base: ProgressInput = {
    stage: "setup", access: "bridge", systems: [], bridge_connected: false, companies: [], objects: [obj("customers", 0)], runs: [], totals: null, changed_since_run: false,
  };
  const read: ProgressInput = { ...base, bridge_connected: true, companies: [{ mode: "as_is" }], objects: [obj("customers", 120), obj("ledger_balances", 40)] };
  const tested: ProgressInput = { ...read, stage: "testing", systems: [{ role: "target_test", status: "ok" }], runs: [{ no: 1, kind: "test", status: "gaps", failed: 3 }, { no: 2, kind: "test", status: "done" }], totals: [{ match: true }, { match: true }] };
  const states = (p: ProgressInput) => steps(p).map((s) => s.state);

  it("walks from nothing to live", () => {
    expect(states(base)).toEqual(["current", "todo", "todo", "todo", "todo"]);
    expect(nextAction(base).action).toBe("bridge");
    expect(nextAction({ ...base, access: "online" }).action).toBe("connect:source");
    expect(nextAction({ ...base, access: "files" }).action).toBe("upload");
    expect(nextAction({ ...base, bridge_connected: true })).toMatchObject({ action: "read", button: "Read now" });
    expect(nextAction({ ...base, bridge_connected: true, activity: "Reading customers" })).toEqual({ title: "Working", text: "Reading customers", button: null, action: "none" });

    const waiting = { ...read, objects: [obj("customers", 120, 2), obj("ledger_balances", 40, 7)] };
    expect(states(waiting)).toEqual(["done", "current", "todo", "todo", "todo"]);
    expect(nextAction(waiting)).toMatchObject({ title: "9 records are waiting", action: "object:ledger_balances:records", button: "Fix now" });
    expect(nextAction({ ...waiting, waiting_first: { object: "customers", list: "tax_group" } }).action).toBe("object:customers:values");
    expect(nextAction({ ...read, companies: [{ mode: "skip" }] }).action).toBe("tab:companies");

    expect(states(read)).toEqual(["done", "done", "current", "todo", "todo"]);
    expect(nextAction(read).action).toBe("connect:target_test");
    expect(nextAction({ ...read, systems: [{ role: "target_test", status: "ok" }] })).toMatchObject({ action: "run", button: "Start test run" });

    const gaps = { ...tested, runs: [{ no: 1, kind: "test" as const, status: "gaps" as const, failed: 3 }] };
    expect(nextAction(gaps)).toMatchObject({ action: "tab:runs", text: "3 records were not loaded." });
    expect(nextAction({ ...gaps, changed_since_run: true }).action).toBe("run");
    expect(nextAction({ ...tested, runs: [...tested.runs, { no: 3, kind: "test", status: "running" }] }).action).toBe("tab:runs");

    expect(states({ ...tested, totals: [{ match: true }, { match: false }] })).toEqual(["done", "done", "done", "current", "todo"]);
    expect(nextAction({ ...tested, totals: [{ match: true }, { match: false }] })).toMatchObject({ title: "1 total does not match", action: "tab:totals" });
    expect(states(tested)).toEqual(["done", "done", "done", "done", "current"]);
    expect(nextAction(tested)).toMatchObject({ title: "Check the totals and sign off", action: "tab:totals" });

    const signed: ProgressInput = { ...tested, stage: "signed_off" };
    expect(nextAction(signed).action).toBe("connect:target_live");
    expect(nextAction({ ...signed, systems: [...signed.systems, { role: "target_live", status: "ok" }] })).toMatchObject({ action: "final", button: "Start final load" });
    expect(states({ ...signed, stage: "live" })).toEqual(["done", "done", "done", "done", "done"]);
    expect(nextAction({ ...signed, stage: "live" }).action).toBe("none");
    expect(nextAction({ ...signed, stage: "cleared" })).toMatchObject({ action: "none", title: "Data removed" });
  });

  it("takes later steps back when something changes after the test run", () => {
    expect(states({ ...tested, changed_since_run: true })).toEqual(["done", "done", "current", "todo", "todo"]);
    expect(states({ ...tested, objects: [obj("customers", 120, 1)] })).toEqual(["done", "current", "todo", "todo", "todo"]);
  });

  it("says why a project cannot be signed off", () => {
    expect(canSign(tested)).toEqual({ ok: true, why_not: null, reasons: [] });
    expect(canSign(read).why_not).toBe("There is no test run yet");
    expect(canSign({ ...tested, runs: [{ no: 3, kind: "test", status: "gaps", failed: 1 }] }).why_not).toBe("The last test run left 1 record not loaded");
    expect(canSign({ ...tested, runs: [{ no: 3, kind: "test", status: "failed" }] }).why_not).toBe("The last test run failed");
    expect(canSign({ ...tested, changed_since_run: true }).why_not).toBe("Something changed after the last test run. Run the test again");
    expect(canSign({ ...tested, totals: null }).why_not).toBe("The totals were not read yet");
    expect(canSign({ ...tested, totals: [{ match: false }, { match: false }] }).why_not).toBe("2 totals do not match");
    expect(canSign({ ...tested, runs: [...tested.runs, { no: 3, kind: "test", status: "running" }] }).reasons[0]).toBe("A run is still going");
    expect(canSign({ ...tested, objects: [obj("customers", 1200, 1100)], changed_since_run: true }).reasons).toEqual(["1,100 records are waiting", "Something changed after the last test run. Run the test again"]);
    expect(canSign({ ...tested, stage: "signed_off" }).ok).toBe(false);
    expect(canSign({ ...tested, stage: "live" }).why_not).toBe("The final load is done");
  });

  it("allows the final load only after a sign-off and a tested live system", () => {
    expect(canFinal(tested).why_not).toBe("Sign off a test run first");
    expect(canFinal({ ...tested, stage: "signed_off" }).why_not).toBe("Connect the live system and test the connection");
    expect(canFinal({ ...tested, stage: "signed_off", systems: [{ role: "target_live", status: "ok" }] })).toEqual({ ok: true, why_not: null });
  });
});
