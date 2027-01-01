import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Stock may only be written by the service role (design D6): every Logistics table has RLS on with a read policy at most,
// and no member can execute an lg_ function through /rest/v1/rpc.

const sql = ["0296_logistics_masters", "0297_logistics_stock_ledger", "0298_logistics_internal_docs", "0299_logistics_inbound", "0300_logistics_outbound", "0301_logistics_invoice_links", "0302_logistics_files", "0303_logistics_returns", "0304_logistics_batch_serial"]
  .map((f) => readFileSync(join(process.cwd(), `supabase/migrations/${f}.sql`), "utf8"))
  .join("\n")
  .replace(/--.*$/gm, "");

const tables = [...sql.matchAll(/create table if not exists (\w+)/g)].map((m) => m[1]);
const functions = [...sql.matchAll(/create or replace function (lg_\w+)/g)].map((m) => m[1]);

describe("Logistics database security", () => {
  it("finds the tables and functions it is meant to check", () => {
    expect(tables.length).toBeGreaterThanOrEqual(18);
    expect(functions.length).toBeGreaterThanOrEqual(10);
  });
  it("turns row level security on for every table", () => {
    for (const t of tables) expect(sql, t).toContain(`alter table ${t} enable row level security;`);
  });
  it("gives members no write policy", () => {
    const policies = [...sql.matchAll(/create policy "[^"]+" on \w+\s+for (\w+)/g)].map((m) => m[1]);
    expect(policies.length).toBeGreaterThan(10);
    expect(new Set(policies)).toEqual(new Set(["select"]));
    expect(sql.match(/create policy/g)!.length).toBe(policies.length);
  });
  it("withdraws execute on every function from members", () => {
    for (const f of functions) expect(sql, f).toMatch(new RegExp(`revoke all on function ${f}\\([^)]*\\) from public, anon, authenticated;`));
  });
  it("keeps every view under the caller's own policies", () => {
    const views = [...sql.matchAll(/create or replace view (\w+)(.*)/g)];
    expect(views.length).toBeGreaterThan(0);
    for (const [, name, rest] of views) expect(rest, name).toContain("security_invoker = true");
  });
});
