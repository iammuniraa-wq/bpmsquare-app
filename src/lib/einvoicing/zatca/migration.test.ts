import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LOCKED_STATUSES } from "./types";

const root = path.resolve(__dirname, "../../../..");
const raw = readFileSync(path.join(root, "supabase/migrations/0295_zatca_direct.sql"), "utf8");
const sql = raw.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");

describe("migration 0295 (ZATCA direct)", () => {
  it("einvoice_units has RLS and no policy at all: it holds the private key and the CSID secrets", () => {
    expect(sql).toMatch(/alter table einvoice_units enable row level security/);
    expect(sql).not.toMatch(/create policy "[^"]+" on einvoice_units/);
  });

  it("einvoice_documents: a tenant SELECT policy only, so a member can never write cleared", () => {
    expect(sql).toMatch(/alter table einvoice_documents enable row level security/);
    const policies = [...sql.matchAll(/create policy "([^"]+)" on einvoice_documents for (\w+)/gi)];
    expect(policies.map((p) => p[2].toLowerCase())).toEqual(["select"]);
    expect(sql).toMatch(/on einvoice_documents for select using \(tenant_id in \(select tenant_id from tenant_users where user_id = auth\.uid\(\)\)\)/);
  });

  it("both tables carry tenant_id not null with the tenants reference", () => {
    const tenantCols = [...sql.matchAll(/tenant_id uuid not null references tenants\(id\)/g)];
    expect(tenantCols.length).toBeGreaterThanOrEqual(2);
  });

  it("the chain functions are executable by the service role only", () => {
    for (const sig of ["einvoice_append_document(uuid, uuid, uuid, bigint, jsonb)", "einvoice_set_status(uuid, uuid, text, jsonb)", "einvoice_release_test_documents(uuid, uuid)"]) {
      expect(sql).toContain(`revoke all on function ${sig} from public`);
      expect(sql).toContain(`revoke all on function ${sig} from anon, authenticated`);
      expect(sql).toContain(`grant execute on function ${sig} to service_role`);
    }
  });

  it("compare-and-append checks the expected counter and the previous hash, and raises 40001 when the head moved", () => {
    expect(sql).toMatch(/if v_last <> p_expected_last_seq or \(p_doc ->> 'icv'\)::bigint <> v_icv or \(p_doc ->> 'pih'\) <> coalesce\(v_unit\.chain_hash, v_first\)/);
    expect(sql).toMatch(/errcode = '40001'/);
    expect(sql).toMatch(/for update/);
  });

  it("re-appending for an invoice with a live document returns it and takes nothing", () => {
    expect(sql).toMatch(/if found and v_cur\.status <> 'rejected' then return jsonb_build_object\('id', v_cur\.id, 'icv', v_cur\.icv, 'existing', true\)/);
  });

  it("the lock covers exactly the locked statuses of the code", () => {
    const list = LOCKED_STATUSES.map((s) => `'${s}'`).join(", ");
    expect(sql).toContain(`old.einvoice_status in (${list})`);
    expect(sql).toContain(`v_status in (${list})`);
  });

  it("locks the invoice content, its lines and its deletion; only the server functions lift it", () => {
    expect(sql).toMatch(/create trigger invoices_einvoice_guard before insert or update on invoices/);
    expect(sql).toMatch(/create trigger invoices_einvoice_delete_guard before delete on invoices/);
    expect(sql).toMatch(/create trigger invoice_lines_einvoice_guard before insert or update or delete on invoice_lines/);
    expect(sql).toMatch(/'ZATCA status is set by the server only'|The ZATCA status is set by the server only/);
    for (const col of ["account_id", "total", "discount_pct", "issued_at", "supply_date", "einvoice_doc_type", "credit_reason"]) expect(sql).toContain(`'${col}'`);
    // status and payments stay open on a locked invoice
    expect(sql).not.toMatch(/v_content text\[\] := array\[[^\]]*'status'/);
    expect(sql).not.toMatch(/v_content text\[\] := array\[[^\]]*'paid_amount'/);
  });

  it("keeps 0219's rules: the UUID and counter freeze, and a member cannot set the counter", () => {
    expect(sql).toMatch(/old\.einvoice_uuid is not null and new\.einvoice_uuid is distinct from old\.einvoice_uuid/);
    expect(sql).toMatch(/v_role <> 'service_role' and old\.einvoice_seq is null and new\.einvoice_seq is not null/);
  });

  it("test documents can be released, production documents never", () => {
    expect(sql).toMatch(/if v_env = 'production' then raise exception 'Production documents are never released'/);
  });

  it("only adds: no drop of a table or a column, no rename, nothing on tenants", () => {
    expect(sql).not.toMatch(/drop (column|table)/i);
    expect(sql).not.toMatch(/rename /i);
    expect(sql).not.toMatch(/alter table tenants/i);
    for (const col of ["einvoice_status", "einvoice_document_id", "einvoice_env", "vat_exemption_code"]) expect(sql).toContain(`add column if not exists ${col} `);
  });

  it("is plain ASCII with LF line endings so the SQL editor takes it as is", () => {
    expect([...raw].filter((ch) => ch.charCodeAt(0) > 127)).toEqual([]);
    expect(raw).not.toContain("\r");
  });

  it("is on the PROJECT.md ledger as pending", () => {
    const ledger = readFileSync(path.join(root, "PROJECT.md"), "utf8");
    expect(ledger).toMatch(/0295_zatca_direct\.sql — PENDING/);
  });
});
