import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// 0269 adds three columns to the elements table and nothing else: no new table, no new policy (the member policy of 0256 stays SELECT only), the
// released-elements view is untouched, and it can run twice.

const sql = readFileSync(path.resolve(__dirname, "../../../supabase/migrations/0269_drawing_element_proposals.sql"), "utf8");
const code = sql.replace(/--[^\n]*/g, "");

describe("0269_drawing_element_proposals.sql", () => {
  it("adds only idempotent columns and one index", () => {
    expect(code).toContain("add column if not exists evidence jsonb");
    expect(code).toContain("add column if not exists checks");
    expect(code).toContain("add column if not exists proposal jsonb");
    expect(code).toMatch(/create index if not exists/);
    expect(code).not.toMatch(/create table/i);
    expect(code).not.toMatch(/drop column/i);
  });
  it("gives a member no new way to write and leaves the released view alone", () => {
    expect(code).not.toMatch(/create policy/i);
    expect(code).not.toMatch(/grant\s/i);
    expect(code).not.toMatch(/released_drawing_elements/);
  });
  it("needs the elements table first", () => {
    expect(code).toContain("to_regclass('public.drawing_revision_elements')");
  });
});
