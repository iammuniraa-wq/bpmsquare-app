import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Money may only be written by the service role (design 9): ledger tables carry RLS with no policy, documents a read
// policy at most, and no member can execute a fin_ function through /rest/v1/rpc.

const FILES = ["0320_finance_core", "0321_finance_receivables", "0322_finance_payables", "0323_finance_stock_projects", "0324_finance_bank_vat_fx"];
const sql = FILES.map((f) => join(process.cwd(), `supabase/migrations/${f}.sql`))
  .filter((p) => existsSync(p))
  .map((p) => readFileSync(p, "utf8"))
  .join("\n")
  .replace(/--.*$/gm, "");

const tables = [...sql.matchAll(/create table if not exists (\w+)/g)].map((m) => m[1]);
const functions = [...new Set([...sql.matchAll(/create or replace function (fin_\w+)/g)].map((m) => m[1]))];
const LEDGER = ["fin_books", "fin_counters", "fin_account_roles", "fin_posting_rules", "fin_entries", "fin_entry_lines", "fin_open_items", "fin_allocations", "fin_tax_lines", "fin_queue", "fin_bank_accounts"];

describe("Finance database security", () => {
  it("finds the tables and functions it is meant to check", () => {
    expect(tables.length).toBeGreaterThanOrEqual(17);
    expect(functions.length).toBeGreaterThanOrEqual(12);
  });
  it("turns row level security on for every table", () => {
    for (const t of tables) expect(sql, t).toContain(`alter table ${t} enable row level security;`);
  });
  it("gives members a read policy at most, and none on the ledger", () => {
    const policies = [...sql.matchAll(/create policy "[^"]+" on (\w+)\s+for (\w+)/g)];
    expect(policies.length).toBeGreaterThan(5);
    expect(new Set(policies.map((m) => m[2]))).toEqual(new Set(["select"]));
    expect(sql.match(/create policy/g)!.length).toBe(policies.length);
    for (const [, table] of policies) expect(LEDGER, table).not.toContain(table);
  });
  it("withdraws execute on every function from members and grants it to the service role", () => {
    for (const f of functions) {
      expect(sql, f).toMatch(new RegExp(`revoke all on function ${f}\\([^)]*\\) from public, anon, authenticated;`));
    }
    const rpc = functions.filter((f) => !/_(immutable|balanced|guard|raise)$/.test(f) && !f.endsWith("_enqueue") && !f.endsWith("_trigger"));
    for (const f of rpc) expect(sql, f).toMatch(new RegExp(`grant execute on function ${f}\\([^)]*\\) to service_role;`));
  });
  it("keeps the ledger append-only", () => {
    expect(sql).toMatch(/create trigger \w+ before update or delete on fin_entries/);
    expect(sql).toMatch(/create trigger \w+ before update or delete on fin_entry_lines/);
    expect(sql).toMatch(/create constraint trigger \w+\s+after insert on fin_entry_lines\s+deferrable initially deferred/);
  });
  it("keeps every view under the caller's own policies", () => {
    for (const [, name, rest] of sql.matchAll(/create or replace view (\w+)(.*)/g)) expect(rest, name).toContain("security_invoker = true");
  });
});
