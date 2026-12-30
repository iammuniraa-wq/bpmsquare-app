import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Security audit 2026-10-21. A table that holds or steers a credential must not
// be writable by an ordinary member of the workspace through PostgREST: the anon
// key is public and a member's session token is readable by their own browser,
// so a `for all` tenant-isolation policy is a write path no admin check in an
// API route can close. This replays every migration in order and asserts the
// policies that are actually left on the three tables the audit found open.

type Policy = { name: string; cmd: "all" | "select" | "insert" | "update" | "delete"; text: string };

const DIR = path.resolve(__dirname, "../../supabase/migrations");

function effectivePolicies(): Map<string, Map<string, Policy>> {
  const out = new Map<string, Map<string, Policy>>();
  const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    const sql = readFileSync(path.join(DIR, f), "utf8").replace(/--[^\n]*/g, "");
    for (const stmt of sql.split(";")) {
      // A guarded migration wraps its statements in execute '…' / execute $p$…$p$
      // inside a DO block (0199): unwrap them so the replay still sees the policy.
      const s = stmt.replace(/\s+/g, " ").trim().replace(/^execute\s+(?:'|\$\w*\$)\s*/i, "").replace(/\s*(?:'|\$\w*\$)$/, "");
      let m = /^drop policy (?:if exists )?"([^"]+)" on (?:public\.)?"?(\w+)"?/i.exec(s);
      if (m) { out.get(m[2])?.delete(m[1]); continue; }
      m = /^create policy "([^"]+)" on (?:public\.)?"?(\w+)"?\s*(?:as \w+ )?(?:for (all|select|insert|update|delete))?/i.exec(s);
      if (m) {
        const table = m[2];
        if (!out.has(table)) out.set(table, new Map());
        out.get(table)!.set(m[1], { name: m[1], cmd: (m[3]?.toLowerCase() ?? "all") as Policy["cmd"], text: s });
      }
    }
  }
  return out;
}

const writes = (p: Policy) => p.cmd !== "select";
const adminOnly = (p: Policy) => /role\s*=\s*'admin'/.test(p.text);

describe("credential tables are not member-writable (audit 2026-10-21)", () => {
  const policies = effectivePolicies();

  it("api_keys has no policy at all: only the service role reaches it", () => {
    expect([...(policies.get("api_keys")?.values() ?? [])].map((p) => p.name)).toEqual([]);
  });

  it("webhooks has no policy at all: only the service role reaches it", () => {
    expect([...(policies.get("webhooks")?.values() ?? [])].map((p) => p.name)).toEqual([]);
  });

  it("einvoice_units (ZATCA, 0295) has no policy at all: it holds the unit's private key and CSID secrets", () => {
    expect([...(policies.get("einvoice_units")?.values() ?? [])].map((p) => p.name)).toEqual([]);
  });

  it("einvoice_documents (ZATCA, 0295): members may only read; cleared/reported is written by the server", () => {
    const list = [...(policies.get("einvoice_documents")?.values() ?? [])];
    expect(list.filter(writes).map((p) => p.name)).toEqual([]);
    expect(list.some((p) => p.cmd === "select")).toBe(true);
  });

  it("integration_messages has no policy at all: the app reads and writes it only through the service role", () => {
    expect([...(policies.get("integration_messages")?.values() ?? [])].map((p) => p.name)).toEqual([]);
  });

  it("tenant_connectors: every write policy is admin-only, members may only read", () => {
    const list = [...(policies.get("tenant_connectors")?.values() ?? [])];
    expect(list.length).toBeGreaterThan(0);
    for (const p of list.filter(writes)) expect(adminOnly(p), `${p.name} must require role = 'admin'`).toBe(true);
    expect(list.some((p) => p.cmd === "all")).toBe(false);
    expect(list.some((p) => p.cmd === "select")).toBe(true);
  });

  it.each(["business_roles", "business_role_grants", "business_user_roles"])(
    "%s (audit 2026-10-22 M2): every write policy is admin-only, members may only read", (table) => {
      const list = [...(policies.get(table)?.values() ?? [])];
      expect(list.length).toBeGreaterThan(0);
      for (const p of list.filter(writes)) expect(adminOnly(p), `${p.name} must require role = 'admin'`).toBe(true);
      expect(list.some((p) => p.cmd === "all")).toBe(false);
      expect(list.some((p) => p.cmd === "select")).toBe(true);
      expect(list.map((p) => p.cmd).sort()).toEqual(["delete", "insert", "select", "update"]);
    },
  );

  it("no route writes the Business Role tables with the member's session client", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        const src = readFileSync(p, "utf8");
        const re = /\bsupabase\s*\.from\(\s*"(business_roles|business_role_grants|business_user_roles)"\s*\)\s*\.(insert|update|delete|upsert)\(/g;
        if (re.test(src)) offenders.push(path.relative(path.resolve(__dirname, "../.."), p));
      }
    };
    walk(path.resolve(__dirname, ".."));
    expect(offenders).toEqual([]);
  }, 30_000);

  it("0207's bundle carries the migration verbatim", () => {
    const file = readFileSync(path.join(DIR, "0207_business_roles_rls.sql"), "utf8");
    const bundle = readFileSync(path.resolve(__dirname, "../../scripts/run-bundle-16-security-2026-10-22.sql"), "utf8");
    expect(bundle.replace(/\r\n/g, "\n")).toContain(file.replace(/\r\n/g, "\n").trim());
  });

  it("change_log (audit 2026-10-22 AI, M1): members may only read; the only writer is changeLog.ts", () => {
    const list = [...(policies.get("change_log")?.values() ?? [])];
    expect(list.filter(writes).map((p) => p.name)).toEqual([]);
    expect(list.some((p) => p.cmd === "select")).toBe(true);

    const offenders: string[] = [];
    const root = path.resolve(__dirname, "../..");
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(e.name) || /\.test\./.test(e.name) || e.name === "changeLog.ts") continue;
        if (/\.from\(\s*["'`]change_log["'`]\s*\)\s*\.(insert|update|delete|upsert)\(/.test(readFileSync(p, "utf8"))) offenders.push(path.relative(root, p));
      }
    };
    walk(path.resolve(__dirname, ".."));
    expect(offenders).toEqual([]);

    const file = readFileSync(path.join(DIR, "0208_change_log_member_insert.sql"), "utf8");
    expect(file).toMatch(/to_regclass\('public\.change_log'\)/);
    const bundle = readFileSync(path.resolve(__dirname, "../../scripts/run-bundle-17-changelog-2026-10-22.sql"), "utf8");
    expect(bundle.replace(/\r\n/g, "\n")).toContain(file.replace(/\r\n/g, "\n").trim());
  }, 30_000);

  it("record_comments (audit 2026-10-21 L1): members may only read; the only writer is the comments route, with the service role", () => {
    const list = [...(policies.get("record_comments")?.values() ?? [])];
    expect(list.filter(writes).map((p) => p.name)).toEqual([]);
    expect(list.some((p) => p.cmd === "select")).toBe(true);

    const root = path.resolve(__dirname, "../..");
    const route = readFileSync(path.join(root, "src/app/api/nova/comments/route.ts"), "utf8");
    expect(route).toMatch(/createAdminSupabase\(\)\.from\("record_comments"\)\.insert\(/);
    expect(route).not.toMatch(/\bsupabase\s*\.from\("record_comments"\)\s*\.insert\(/);

    const file = readFileSync(path.join(DIR, "0211_record_comments_member_insert.sql"), "utf8");
    expect(file).toMatch(/to_regclass\('public\.record_comments'\)/);
    const bundle = readFileSync(path.join(root, "scripts/run-bundle-20-record-comments-2026-10-23.sql"), "utf8");
    expect(bundle.replace(/\r\n/g, "\n")).toContain(file.replace(/\r\n/g, "\n").trim());
  });

  it("0202 (webhooks library) adds no policy to webhooks, and its bundle carries the migration verbatim", () => {
    // The library puts header values and a signing secret on `webhooks`: a member must still not be able to write them.
    const file = readFileSync(path.join(DIR, "0202_webhooks_library.sql"), "utf8");
    expect(/create\s+policy/i.test(file.replace(/--[^\n]*/g, ""))).toBe(false);
    expect([...(policies.get("webhooks")?.values() ?? [])]).toEqual([]);
    const bundle = readFileSync(path.resolve(__dirname, "../../scripts/run-bundle-11-webhooks-2026-10-21.sql"), "utf8");
    expect(bundle.replace(/\r\n/g, "\n")).toContain(file.replace(/\r\n/g, "\n").trim());
  });

  it("0203 (mapping engine): integration_mappings and integration_value_lists have no policy at all, and the file adds none", () => {
    // A mapping steers what the server sends to a third party: a member must never write one with their own session.
    expect([...(policies.get("integration_mappings")?.values() ?? [])]).toEqual([]);
    expect([...(policies.get("integration_value_lists")?.values() ?? [])]).toEqual([]);
    const file = readFileSync(path.join(DIR, "0203_mapping_engine.sql"), "utf8");
    expect(/create\s+policy/i.test(file.replace(/--[^\n]*/g, ""))).toBe(false);
    expect(file).toMatch(/alter table integration_mappings enable row level security/);
    expect(file).toMatch(/alter table integration_value_lists enable row level security/);
    const bundle = readFileSync(path.resolve(__dirname, "../../scripts/run-bundle-12-mapping-2026-10-21.sql"), "utf8");
    expect(bundle.replace(/\r\n/g, "\n")).toContain(file.replace(/\r\n/g, "\n").trim());
  });

  it("0212 (sales orders): every table has RLS and a tenant policy in the same file; order types are admin-write, members read", () => {
    const file = readFileSync(path.join(DIR, "0212_sales_orders.sql"), "utf8");
    const sql = file.replace(/--[^\n]*/g, "");
    for (const table of ["sales_order_types", "sales_orders", "sales_order_lines", "sales_order_attachments"]) {
      expect(sql, table).toMatch(new RegExp(`alter table ${table} enable row level security`));
      expect(new RegExp(`create table if not exists ${table} \\([^;]*tenant_id\\s+uuid not null references tenants\\(id\\)`).test(sql), `${table} has tenant_id`).toBe(true);
      expect([...(policies.get(table)?.values() ?? [])].length, `${table} has a policy`).toBeGreaterThan(0);
    }
    // Documents edited by their users carry the standard tenant-isolation policy.
    // sales_order_attachments holds a storage path: 0266 narrowed it to member SELECT (checked below).
    for (const table of ["sales_orders", "sales_order_lines"]) {
      const list = [...(policies.get(table)?.values() ?? [])];
      expect(list.map((p) => p.cmd), table).toEqual(["all"]);
      expect(list[0].text, table).toMatch(/tenant_id in \(select tenant_id from tenant_users where user_id = auth\.uid\(\)\)/);
    }
    // The type steers how every order prints and prices: a member may read it, only a workspace admin may write it.
    const types = [...(policies.get("sales_order_types")?.values() ?? [])];
    for (const p of types.filter(writes)) expect(adminOnly(p), `${p.name} must require role = 'admin'`).toBe(true);
    expect(types.some((p) => p.cmd === "all")).toBe(false);
    expect(types.some((p) => p.cmd === "select")).toBe(true);
    expect(types.map((p) => p.cmd).sort()).toEqual(["delete", "insert", "select", "update"]);
    expect(file).toMatch(/to_regclass\('public\.email_log'\)/);
    const bundle = readFileSync(path.resolve(__dirname, "../../scripts/run-bundle-21-sales-orders-2026-10-23.sql"), "utf8");
    expect(bundle.replace(/\r\n/g, "\n")).toContain(file.replace(/\r\n/g, "\n").trim());
  });

  it("0243 (WBS): the three new tables have RLS and a member SELECT policy and nothing that writes; the bundle carries the file verbatim", () => {
    // The grouping decides where money is allocated, so a member must not rewrite it through PostgREST; every write is a service-role route.
    const file = readFileSync(path.join(DIR, "0243_wbs.sql"), "utf8");
    const sql = file.replace(/--[^\n]*/g, "");
    for (const table of ["tender_wbs_items", "tender_wbs_line_parts", "project_work_package_line_parts"]) {
      expect(sql, table).toMatch(new RegExp(`alter table ${table} enable row level security`));
      expect(new RegExp(`create table if not exists ${table} \\([^;]*tenant_id\\s+uuid not null references tenants\\(id\\)`).test(sql), `${table} has tenant_id`).toBe(true);
      const list = [...(policies.get(table)?.values() ?? [])];
      expect(list.map((p) => p.cmd), table).toEqual(["select"]);
      expect(list[0].text, table).toMatch(/tenant_id in \(select tenant_id from tenant_users where user_id = auth\.uid\(\)\)/);
    }
    // The existing project tables keep exactly the policies 0240 gave them.
    for (const table of ["project_work_packages", "project_work_package_lines"]) expect([...(policies.get(table)?.values() ?? [])].map((p) => p.cmd), table).toEqual(["select"]);
    const bundle = readFileSync(path.resolve(__dirname, "../../scripts/run-bundle-51-wbs-2026-11-02.sql"), "utf8");
    expect(bundle.replace(/\r\n/g, "\n")).toContain(file.replace(/\r\n/g, "\n").trim());
  });

  it("0291 (quality): five tables have tenant_id, RLS and a SELECT policy and nothing that writes; quality_files and quality_ncrs have no policy", () => {
    // A result, a sign-off and an approval are things a person has a reason to forge: every write is a service-role route.
    const file = readFileSync(path.join(DIR, "0291_quality.sql"), "utf8");
    const sql = file.replace(/--[^\n]*/g, "");
    for (const table of ["quality_templates", "quality_checks", "quality_test_samples", "quality_test_results", "quality_ncrs", "quality_subjects", "quality_files"]) {
      expect(sql, table).toMatch(new RegExp(`alter table ${table}\\s+enable row level security`));
      expect(new RegExp(`create table if not exists ${table} \\([^;]*tenant_id\\s+uuid not null references tenants\\(id\\)`).test(sql), `${table} has tenant_id`).toBe(true);
      const list = [...(policies.get(table)?.values() ?? [])];
      // quality_ncrs carries cost for admins and approvers only: 0293 withdrew its member read.
      if (table === "quality_files" || table === "quality_ncrs") { expect(list).toEqual([]); continue; }
      expect(list.map((p) => p.cmd), table).toEqual(["select"]);
      expect(list[0].text, table).toMatch(/tenant_id in \(select tenant_id from tenant_users where user_id = auth\.uid\(\)\)/);
    }
  });

  it("0216 (ERP documents): erp_documents has RLS and a member SELECT policy and nothing that writes; the bundle carries the file verbatim", () => {
    const file = readFileSync(path.join(DIR, "0216_erp_documents.sql"), "utf8");
    const sql = file.replace(/--[^\n]*/g, "");
    expect(sql).toMatch(/alter table erp_documents enable row level security/);
    expect(new RegExp("create table if not exists erp_documents \\([^;]*tenant_id\\s+uuid not null references tenants\\(id\\)").test(sql)).toBe(true);
    // The ERP is the source of truth: a member must not be able to forge a document that lights Invoiced or Paid on the order path.
    const list = [...(policies.get("erp_documents")?.values() ?? [])];
    expect(list.map((p) => p.cmd)).toEqual(["select"]);
    expect(list[0].text).toMatch(/tenant_id in \(select tenant_id from tenant_users where user_id = auth\.uid\(\)\)/);
    const bundle = readFileSync(path.resolve(__dirname, "../../scripts/run-bundle-27-erp-documents-2026-10-24.sql"), "utf8");
    expect(bundle.replace(/\r\n/g, "\n")).toContain(file.replace(/\r\n/g, "\n").trim());
  });

  it("0217 (order checks and transfers): both tables have RLS and a member SELECT policy and nothing that writes; the bundle carries the file verbatim", () => {
    const file = readFileSync(path.join(DIR, "0217_sales_order_checks.sql"), "utf8");
    const sql = file.replace(/--[^\n]*/g, "");
    for (const table of ["sales_order_checks", "sales_order_transfers"]) {
      expect(sql, table).toMatch(new RegExp(`alter table ${table} enable row level security`));
      expect(new RegExp(`create table if not exists ${table} \\([^;]*tenant_id\\s+uuid not null references tenants\\(id\\)`).test(sql), table).toBe(true);
      // A check result or a transfer row is evidence of what the ERP said and did: a member must not be able to forge one.
      const list = [...(policies.get(table)?.values() ?? [])];
      expect(list.map((p) => p.cmd), table).toEqual(["select"]);
      expect(list[0].text).toMatch(/tenant_id in \(select tenant_id from tenant_users where user_id = auth\.uid\(\)\)/);
    }
    const bundle = readFileSync(path.resolve(__dirname, "../../scripts/run-bundle-28-sales-order-checks-2026-10-24.sql"), "utf8");
    expect(bundle.replace(/\r\n/g, "\n")).toContain(file.replace(/\r\n/g, "\n").trim());
  });

  it("no route writes sales_order_checks or sales_order_transfers with the member's session client", () => {
    const offenders: string[] = [];
    const root = path.resolve(__dirname, "../..");
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        if (/\bsupabase\s*\.from\(\s*"(sales_order_checks|sales_order_transfers)"\s*\)\s*\.(insert|update|delete|upsert)\(/.test(readFileSync(p, "utf8"))) offenders.push(path.relative(root, p));
      }
    };
    walk(path.resolve(__dirname, ".."));
    expect(offenders).toEqual([]);
  }, 30_000);

  it("no route writes erp_documents with the member's session client: only the connector code, on the service role", () => {
    const offenders: string[] = [];
    const root = path.resolve(__dirname, "../..");
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        if (/\bsupabase\s*\.from\(\s*"erp_documents"\s*\)\s*\.(insert|update|delete|upsert)\(/.test(readFileSync(p, "utf8"))) offenders.push(path.relative(root, p));
      }
    };
    walk(path.resolve(__dirname, ".."));
    expect(offenders).toEqual([]);
  }, 30_000);

  it("no route writes sales_order_types with the member's session client: only the service role, after the admin check", () => {
    const offenders: string[] = [];
    const root = path.resolve(__dirname, "../..");
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        if (/\bsupabase\s*\.from\(\s*"sales_order_types"\s*\)\s*\.(insert|update|delete|upsert)\(/.test(readFileSync(p, "utf8"))) offenders.push(path.relative(root, p));
      }
    };
    walk(path.resolve(__dirname, ".."));
    expect(offenders).toEqual([]);
  }, 30_000);

  // Tenant isolation 2026-12-05: a row that names a stored file steers what the server does with the service role.
  const PATH_TABLES = [
    "standard_quote_attachments", "sales_order_attachments", "case_photos", "rfq_messages", "inbound_email_attachments", "record_files",
    "deal_room_files", "tender_boq_sources", "wfm_presence_events", "wfm_face_enrollments", "drawing_revisions", "site_files", "customer_pos", "quality_files", "wfm_employee_photos",
  ];

  it.each(PATH_TABLES)("%s holds a storage path: no member write policy", (table) => {
    expect([...(policies.get(table)?.values() ?? [])].filter(writes).map((p) => p.name)).toEqual([]);
  });

  it("every table with a path column is on that list (a new one must be added, and have no member write policy)", () => {
    // employees.enrolled_photo_path is admin-write and no server code opens it.
    const exempt = new Set(["employees"]);
    const found = new Set<string>();
    for (const f of readdirSync(DIR).filter((x) => x.endsWith(".sql"))) {
      let table = "";
      for (const line of readFileSync(path.join(DIR, f), "utf8").replace(/--[^\n]*/g, "").split("\n")) {
        const t = /(?:create table(?: if not exists)?|alter table(?: if exists)?)\s+(?:public\.)?(\w+)/i.exec(line);
        if (t) table = t[1];
        if (/^\s*(?:add column (?:if not exists )?)?(?:\w*storage_path|selfie_path|photo_paths|enrolled_photo_path|file_path)\s+text/i.test(line)) found.add(table);
      }
    }
    expect([...found].filter((t) => !PATH_TABLES.includes(t) && !exempt.has(t))).toEqual([]);
    expect(found.has("standard_quote_attachments")).toBe(true);
  });

  it("members still read the three tables 0266 narrowed, and cannot upload or delete company assets directly", () => {
    for (const table of ["standard_quote_attachments", "sales_order_attachments", "case_photos"]) {
      const list = [...(policies.get(table)?.values() ?? [])];
      expect(list.map((p) => p.cmd), table).toEqual(["select"]);
      expect(list[0].text, table).toMatch(/tenant_id in \(select tenant_id from tenant_users where user_id = auth\.uid\(\)\)/);
    }
    const storage = [...(policies.get("storage")?.keys() ?? [])];
    expect(storage).not.toContain("tenant users can upload company assets");
    expect(storage).not.toContain("tenant users can delete company assets");
  });

  it("no route writes those tables with the member's session client (so the app works before and after 0266)", () => {
    const offenders: string[] = [];
    const root = path.resolve(__dirname, "../..");
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        if (/\bsupabase\s*\.from\(\s*"(standard_quote_attachments|sales_order_attachments|case_photos)"\s*\)\s*\.(insert|update|delete|upsert)\(/.test(readFileSync(p, "utf8"))) offenders.push(path.relative(root, p));
      }
    };
    walk(path.resolve(__dirname, ".."));
    expect(offenders).toEqual([]);
  }, 30_000);

  it("the policy replay understands the migrations it is judging", () => {
    // 0081 created the open policy and 0199 dropped it: the replay must see both.
    expect(policies.get("webhook_deliveries")?.size).toBeGreaterThan(0);
    expect(policies.get("tenants")?.size).toBeGreaterThan(0);
  });
});
