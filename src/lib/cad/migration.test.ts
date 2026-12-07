import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

// 0268 (the CAD extraction store) holds to the register's RLS convention (0255): tenant SELECT only, no write policy for a member, tenant_id on
// every table, and nothing of the later slices (the ERP send plan) sneaks in early.

const sql = readFileSync(path.resolve(__dirname, "../../../supabase/migrations/0268_drawing_extractions.sql"), "utf8");
const code = sql.replace(/--[^\n]*/g, "");

describe("0268_drawing_extractions.sql", () => {
  for (const table of ["drawing_extractions", "drawing_extract_items"]) {
    it(`${table}: tenant_id not null references tenants, RLS on, read policy only`, () => {
      const start = code.indexOf(`create table if not exists ${table} (`);
      const body = start < 0 ? "" : code.slice(start, code.indexOf(");", start));
      expect(body).toMatch(/tenant_id\s+uuid not null references tenants\(id\)/);
      expect(code).toContain(`alter table ${table} enable row level security;`);
      const policies = code.split("create policy ").slice(1).filter((p) => p.includes(` on ${table} for `)).map((p) => p.split(` on ${table} for `)[1].split(/[ \n]/)[0]);
      expect(policies).toEqual(["select"]);
      expect(code.replace(/\s+/g, " ")).toContain(`on ${table} for select using (tenant_id in (select tenant_id from tenant_users where user_id = auth.uid()))`);
    });
  }
  it("is idempotent and indexed for the reads the screen makes", () => {
    expect(code).not.toMatch(/create table (?!if not exists)/);
    expect(code).toContain("on drawing_extractions (revision_id, reader)");
    expect(code).toContain("on drawing_extractions (tenant_id, revision_id)");
    expect(code).toContain("on drawing_extract_items (extraction_id, item_group, seq)");
  });
  it("leaves the later slices out", () => {
    expect(code).not.toMatch(/create table[^;]*erp_send_plan/i);
    expect(code).not.toMatch(/alter table drawing_revision_elements/i);
  });
  it("is the next number: nothing else uses 0268", () => {
    const names = readdirSync(path.resolve(__dirname, "../../../supabase/migrations")).filter((f) => f.startsWith("0268_"));
    expect(names).toEqual(["0268_drawing_extractions.sql"]);
  });
});
