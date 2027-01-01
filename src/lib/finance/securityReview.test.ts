import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clampDeductions, invoiceAmounts } from "@/lib/invoices/amounts";
import { listSourceOwned } from "@/lib/api/listSourceScope";
import { LIST_SOURCES } from "@/lib/api/listSources";
import { OBJECT_FEATURE } from "@/lib/objectFeatures";

// The findings of the 2027-01-01 security review of the Finance branch, each pinned so it cannot quietly come back.

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const sql = ["0320_finance_core", "0321_finance_receivables", "0322_finance_payables", "0323_finance_stock_projects", "0324_finance_bank_vat_fx"]
  .map((f) => `supabase/migrations/${f}.sql`).filter((p) => existsSync(join(process.cwd(), p))).map(read).join("\n").replace(/--.*$/gm, "");

describe("journals: nobody approves a journal they made, changed or submitted", () => {
  const fn = sql.slice(sql.indexOf("create or replace function fin_post_journal"), sql.indexOf("end $$;", sql.indexOf("create or replace function fin_post_journal")));
  it("keeps who last changed the draft", () => {
    expect(sql).toMatch(/create table if not exists fin_journals \([\s\S]*?last_edited_by uuid,[\s\S]*?submitted_by uuid,/);
    expect(sql).toContain("alter table fin_journals add column if not exists last_edited_by uuid;");
  });
  it("refuses the maker, the last editor and the submitter unless own approval is on", () => {
    expect(fn).toContain("p_user in (v_j.created_by, v_j.last_edited_by, v_j.submitted_by)");
    expect(fn).toContain("allow_own_approval");
    expect(fn).toContain("fin_raise('FN011'");
  });
  it("the edit route records the editor and the submit route the submitter", () => {
    expect(read("src/app/api/finance/journals/[id]/route.ts")).toMatch(/status: "draft", reject_reason: null, last_edited_by: userId/);
    expect(read("src/app/api/finance/journals/[id]/[action]/route.ts")).toMatch(/status: "submitted", submitted_by: userId/);
  });
});

describe("members read no finance table through PostgREST", () => {
  it("the migrations create no policy, and the exports read with the service role", () => {
    expect(sql).not.toMatch(/create policy/);
    for (const o of ["fin_accounts", "fin_cost_centres", "fin_exchange_rates"]) {
      const src = read(`src/app/api/export/${o}/route.ts`);
      expect(src, o).toContain(`fetchAllRows<Record<string, unknown>>(ctx.admin, "${o}"`);
    }
  });
});

describe("retention and advance recovered never exceed the invoice", () => {
  it("clamps in the one place that values an invoice", () => {
    expect(clampDeductions(100, 80, 50)).toEqual({ retention: 80, advanceRecovered: 20 });
    expect(clampDeductions(100, 150, 10)).toEqual({ retention: 100, advanceRecovered: 0 });
    expect(clampDeductions(100, -5, "x")).toEqual({ retention: 0, advanceRecovered: 0 });
    expect(invoiceAmounts({ total: 100, retention_held: 500, advance_recovered: 0 }, [], { vat: false }).receivable).toBe(0);
  });
  it("the database refuses a sum past the total", () => {
    expect(sql).toMatch(/invoices_deductions_check[\s\S]*?coalesce\(retention_held, 0\) \+ coalesce\(advance_recovered, 0\) <= coalesce\(total, 0\)/);
  });
});

describe("no raw database error reaches the client", () => {
  it("payments, bills, bank and VAT answer a plain message", () => {
    for (const p of ["src/lib/finance/payments.ts", "src/lib/finance/bills.ts", "src/app/api/finance/bank-statements/route.ts", "src/app/api/finance/vat-returns/route.ts",
      "src/app/api/finance/bank-statements/lines/[id]/[action]/route.ts", "src/app/api/finance/reminders/route.ts"]) {
      expect(read(p), p).not.toMatch(/\?\? error\.message|e instanceof Error \? e\.message : null|bad\(error\.message/);
    }
  });
});

describe("Talk to data answers only from modules the workspace owns", () => {
  it("a Finance source is closed when Finance is off and open when it is on", () => {
    const finance = Object.keys(LIST_SOURCES).filter((k) => OBJECT_FEATURE[k] === "finance" || k === "supplier_bills" || k === "payments");
    expect(finance.length).toBeGreaterThanOrEqual(6);
    for (const k of finance) {
      expect(listSourceOwned({ invoices: true }, k), k).toBe(false);
      expect(listSourceOwned({ finance: true }, k), k).toBe(true);
    }
    expect(listSourceOwned({}, "invoices")).toBe(false);
    expect(listSourceOwned({ invoices: true }, "invoices")).toBe(true);
  });
  it("reports/ask, saved reports and quote-ask check the module for every source", () => {
    const ask = read("src/app/api/reports/ask/route.ts");
    expect(ask).toContain("listSourceOwned(features, key)");
    expect(ask).toMatch(/\.filter\(\(\[key\]\) => sourceOpen\(key\)\)/);
    expect(ask).toMatch(/sourceOpen\(f\.object\)\)/);
    expect(ask).toMatch(/if \(!src \|\| !sourceOpen\(objectKey\)\)/);
    expect(read("src/app/api/reports/route.ts")).toMatch(/filter\(\(r\) => sourceOpen\(r\.object as string\)\)/);
    expect(read("src/app/api/reports/[id]/route.ts")).toMatch(/if \(!src \|\| !sourceOpen\(report\.object as string\)\)/);
    expect(read("src/app/api/nova/quote-ask/route.ts")).toContain('assertObjectFeature(tenantId, "quotations")');
  });
});
