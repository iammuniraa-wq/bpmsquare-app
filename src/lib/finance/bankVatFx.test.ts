import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAmount, parseDate, parseStatement } from "./bank/parse";
import { suggest } from "./bank/suggest";
import { LAYOUTS, LAYOUT_NOTE, computeReturn, type TaxLine } from "./vat/layouts";
import { cleanRate, rateOn } from "./fx";
import { daysPast, reminderLevel, remindersDue, reminderText } from "./reminders";
import { linesFor } from "./post/engine";
import { DEFAULT_RULES } from "./post/defaultRules";
import type { PostingRule } from "./post/rules";

// F6 acceptance (docs/design/finance.md 10, 11, 12, 8.4): bank statement import and matching, VAT return boxes and the
// settlement, exchange rates, reminders.
const rules: PostingRule[] = DEFAULT_RULES.map((r, i) => ({ id: `r${i}`, event: r.event, amount_key: r.amount_key, side: r.side, role: r.role, account_id: null, match: r.match ?? {}, seq: r.seq ?? 0, active: true }));
const set = { rules, roles: { vat_output: "OUT", vat_input: "IN", vat_payable: "PAY", rounding: "RND" } };
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("bank statement import", () => {
  it("reads amounts in the usual bank forms", () => {
    expect(parseAmount("1,234.50")).toBe(1234.5);
    expect(parseAmount("(1,234.50)")).toBe(-1234.5);
    expect(parseAmount("250.00-")).toBe(-250);
    expect(parseAmount("SAR -12")).toBe(-12);
    expect(parseAmount("")).toBeNull();
    expect(Number.isNaN(parseAmount("abc"))).toBe(true);
  });
  it("reads dates in the order chosen and refuses impossible ones", () => {
    expect(parseDate("05/02/2027", "dmy")).toBe("2027-02-05");
    expect(parseDate("05/02/2027", "mdy")).toBe("2027-05-02");
    expect(parseDate("2027-02-05", "mdy")).toBe("2027-02-05");
    expect(parseDate("31/02/2027", "dmy")).toBeNull();
    expect(parseDate("5.2.27", "dmy")).toBe("2027-02-05");
  });
  const rows = [
    ["Date", "Narration", "Debit", "Credit", "Balance"],
    ["01/01/2027", "Opening", "", "", "1000"],
    ["02/01/2027", "Transfer from Acme INV-0001", "", "1,150.00", "2150"],
    ["03/01/2027", "Bank charge", "15", "", "2135"],
    ["03/01/2027", "Bank charge", "15", "", "2120"],
  ];
  const map = { date: "Date", description: "Narration", debit: "Debit", credit: "Credit", balance: "Balance", dateFormat: "dmy" as const };
  it("turns money in and out into signed lines and skips lines with no amount", () => {
    const p = parseStatement(rows, map);
    expect(p.errors).toEqual([]);
    expect(p.lines.map((l) => l.amount)).toEqual([1150, -15, -15]);
  });
  it("gives two identical lines different fingerprints, and the same file the same ones again", () => {
    const a = parseStatement(rows, map).lines.map((l) => l.fingerprint);
    const b = parseStatement(rows, map).lines.map((l) => l.fingerprint);
    expect(new Set(a).size).toBe(3);
    expect(a).toEqual(b);
  });
  it("reports a row it cannot read instead of guessing", () => {
    const p = parseStatement([rows[0], ["31/31/2027", "x", "", "5", ""]], map);
    expect(p.lines).toEqual([]);
    expect(p.errors[0].reason).toMatch(/Date/);
  });
  it("needs a date column and an amount", () => {
    expect(parseStatement(rows, { date: "", dateFormat: "dmy" }).errors[0].reason).toMatch(/date/);
    expect(parseStatement(rows, { date: "Date", dateFormat: "dmy" }).errors[0].reason).toMatch(/amount/);
  });
});

describe("match suggestions", () => {
  const book = [
    { id: "a", entry_date: "2027-01-02", amount: 1150, ref: "JE-1", source_ref: "RCPT-0001", description: null },
    { id: "b", entry_date: "2027-01-01", amount: 1150, ref: "JE-2", source_ref: "INV-0001", description: null },
    { id: "c", entry_date: "2027-01-20", amount: 1150, ref: "JE-3", source_ref: null, description: null },
    { id: "d", entry_date: "2027-01-02", amount: -1150, ref: "JE-4", source_ref: null, description: null },
  ];
  it("offers same amount and sign within three days, a reference in the text first", () => {
    const s = suggest({ line_date: "2027-01-02", amount: 1150, description: "Transfer from Acme INV-0001", reference: null }, book);
    expect(s.map((x) => x.id)).toEqual(["b", "a"]);
  });
});

describe("VAT return", () => {
  const lines: TaxLine[] = [
    { direction: "output", category: "S", treatment: "domestic", taxable_base: 10000, vat_base: 1500 },
    { direction: "output", category: "S", treatment: "domestic", taxable_base: -1000, vat_base: -150 },
    { direction: "output", category: "Z", treatment: "export", taxable_base: 4000, vat_base: 0 },
    { direction: "output", category: "E", treatment: "domestic", taxable_base: 500, vat_base: 0 },
    { direction: "input", category: "S", treatment: "domestic", taxable_base: 6000, vat_base: 900 },
    { direction: "input", category: "S", treatment: "reverse_charge", taxable_base: 2000, vat_base: 300 },
    { direction: "input", category: "O", treatment: "domestic", taxable_base: 700, vat_base: 0 },
  ];
  it("fills the KSA boxes from the tax lines, credit notes netted", () => {
    const f = computeReturn(LAYOUTS.ksa, lines);
    const box = (id: string) => f.sections.flatMap((s) => s.boxes).find((b) => b.id === id)!;
    expect(box("1")).toMatchObject({ taxable: 9000, vat: 1350 });
    expect(box("4")).toMatchObject({ taxable: 4000, vat: 0 });
    expect(box("5").taxable).toBe(500);
    expect(box("7")).toMatchObject({ taxable: 6000, vat: 900 });
    expect(box("9")).toMatchObject({ taxable: 2000, vat: 300 });
    expect(box("2").manual).toBe(true);
  });
  it("nets output, self-assessed reverse charge and input, and leaves out-of-scope lines off the return", () => {
    const f = computeReturn(LAYOUTS.ksa, lines);
    expect(f.outputVat).toBe(1350);
    expect(f.reverseChargeVat).toBe(300);
    expect(f.inputVat).toBe(1200);
    expect(f.net).toBe(450);
    expect(f.outOfScope).toEqual([{ direction: "input", taxable: 700 }]);
  });
  it("posts a balanced settlement: output and input cleared, the net to VAT payable", () => {
    const f = computeReturn(LAYOUTS.ksa, lines);
    const built = linesFor("vat.settlement", [{ key: "output", value: f.outputVat + f.reverseChargeVat }, { key: "input", value: f.inputVat }, { key: "net", value: f.net }], set, 2);
    expect("lines" in built).toBe(true);
    if (!("lines" in built)) return;
    const by = (a: string) => built.lines.find((l) => l.account_id === a)!;
    expect(by("OUT").debit).toBe(1650);
    expect(by("IN").credit).toBe(1200);
    expect(by("PAY").credit).toBe(450);
  });
  it("a refund period debits VAT payable", () => {
    const built = linesFor("vat.settlement", [{ key: "output", value: 100 }, { key: "input", value: 400 }, { key: "net", value: -300 }], set, 2);
    if (!("lines" in built)) throw new Error(built.error);
    expect(built.lines.find((l) => l.account_id === "PAY")!.debit).toBe(300);
  });
  it("marks every layout as to be checked against the current ZATCA/FTA forms before release", () => {
    expect(LAYOUT_NOTE).toMatch(/check/i);
    expect(src("src/lib/finance/vat/layouts.ts")).toContain("TO CHECK AGAINST CURRENT ZATCA/FTA FORMS BEFORE RELEASE");
    expect(Object.keys(LAYOUTS).sort()).toEqual(["bahrain", "generic", "ksa", "oman", "uae"]);
  });
});

describe("exchange rates", () => {
  it("cleans a rate and refuses the base currency", () => {
    expect(cleanRate({ currency: "usd", rate_date: "2027-01-05", rate: "3.75" }, "SAR")).toEqual({ ok: true, value: { currency: "USD", rate_date: "2027-01-05", rate: 3.75 } });
    expect(cleanRate({ currency: "SAR", rate_date: "2027-01-05", rate: 1 }, "SAR").ok).toBe(false);
    expect(cleanRate({ currency: "USD", rate_date: "2027-01-05", rate: 0 }, "SAR").ok).toBe(false);
  });
  it("takes the latest rate on or before the day", () => {
    const r = [{ currency: "USD", rate_date: "2027-01-01", rate: 3.75 }, { currency: "USD", rate_date: "2027-01-10", rate: 3.76 }, { currency: "EUR", rate_date: "2027-01-05", rate: 4.1 }];
    expect(rateOn(r, "USD", "2027-01-09")).toBe(3.75);
    expect(rateOn(r, "USD", "2027-01-10")).toBe(3.76);
    expect(rateOn(r, "EUR", "2027-01-04")).toBeNull();
  });
});

describe("reminders", () => {
  const steps: [number, number, number] = [7, 21, 45];
  it("levels follow the oldest overdue invoice", () => {
    expect(reminderLevel(3, steps)).toBe(0);
    expect(reminderLevel(7, steps)).toBe(1);
    expect(reminderLevel(30, steps)).toBe(2);
    expect(reminderLevel(60, steps)).toBe(3);
    expect(daysPast("2027-01-01", "2027-01-31")).toBe(30);
  });
  it("groups by customer, skips credits and invoices not yet due, and lists the worst first", () => {
    const rows = remindersDue([
      { party_id: "A", doc_ref: "INV-1", due_date: "2027-01-01", open_amount: 100 },
      { party_id: "A", doc_ref: "INV-2", due_date: "2027-01-25", open_amount: 50 },
      { party_id: "A", doc_ref: "CN-1", due_date: "2026-12-01", open_amount: -40 },
      { party_id: "B", doc_ref: "INV-3", due_date: "2026-12-01", open_amount: 500 },
      { party_id: "C", doc_ref: "INV-4", due_date: "2027-01-29", open_amount: 80 },
    ], steps, "2027-01-31", 2);
    expect(rows.map((r) => [r.party_id, r.level, r.overdue])).toEqual([["B", 3, 500], ["A", 2, 150]]);
  });
  it("writes a short text per level", () => {
    expect(reminderText(1, "SAR 150.00", 2)).toMatch(/2 invoices are past due/);
    expect(reminderText(3, "SAR 500.00", 1)).toMatch(/now/);
  });
});

describe("F6 wiring", () => {
  const sql = src("supabase/migrations/0324_finance_bank_vat_fx.sql");
  it("keeps bank data service-role only and rates readable", () => {
    expect(sql).not.toMatch(/create policy[^;]*on fin_bank/);
    expect(sql).not.toMatch(/create policy[^;]*on fin_vat_returns/);
    expect(sql).toMatch(/create policy "fin_exchange_rates: tenant read" on fin_exchange_rates for select/);
  });
  it("makes a second import of the same lines add nothing", () => {
    expect(sql).toContain("unique (tenant_id, bank_account_id, fingerprint)");
    expect(src("src/lib/finance/bankServer.ts")).toContain("ignoreDuplicates: true");
  });
  it("refuses an overlapping VAT return in the database", () => {
    expect(sql).toMatch(/from_date <= p_to and to_date >= p_from/);
  });
  it("sends reminders only through the finance mailer (resolveOutbound) and logs them", () => {
    const r = src("src/app/api/finance/reminders/route.ts");
    expect(r).toContain("emailSheet(");
    expect(r).toContain("fin_dunning_log");
    expect(src("src/lib/finance/send.ts")).toContain("resolveOutbound");
  });
});
