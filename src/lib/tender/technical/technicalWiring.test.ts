import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { BID_BUCKET, BID_LIMITS } from "./types";

// The technical bid (migration 0264): the shape of the migration, the ledger, the gate every route goes through, the isolation shape of
// every query on the six tables, and every place a bid can be sent. Source-level, like wbsWiring.test.ts.

const ROOT = path.resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const lf = (s: string) => s.replace(/\r\n/g, "\n");
const walk = (dir: string): string[] => readdirSync(path.join(ROOT, dir)).flatMap((n) => {
  const rel = `${dir}/${n}`;
  return statSync(path.join(ROOT, rel)).isDirectory() ? walk(rel) : [rel];
});
const sql = lf(read("supabase/migrations/0264_technical_bid.sql"));
const code = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ");

const TABLES = ["tender_bid_setup", "tender_requirements", "tender_bid_files", "tender_bid_actions", "tender_schedule_activities", "tender_bid_register"];

describe("migration 0264", () => {
  it("is idempotent", () => {
    for (const m of code.matchAll(/create table (if not exists )?(\w+)/gi)) expect(m[1], `create table ${m[2]}`).toBeTruthy();
    for (const m of code.matchAll(/create (unique )?index (if not exists )?(\w+)/gi)) expect(m[2], `index ${m[3]}`).toBeTruthy();
    for (const m of code.matchAll(/add column (if not exists )?(\w+)/gi)) expect(m[1], `add column ${m[2]}`).toBeTruthy();
    for (const m of code.matchAll(/create policy "([^"]+)"/gi)) expect(code, m[1]).toContain(`drop policy if exists "${m[1]}"`);
    expect(code).toMatch(/insert into storage\.buckets [^;]*on conflict \(id\) do nothing;/);
    expect(code).toMatch(/to_regclass\('public\.opportunity_tenders'\) is null/);
  });

  it("every table has tenant_id, a deal, and RLS with one tenant SELECT policy and NOTHING that writes", () => {
    expect([...code.matchAll(/create table if not exists (\w+)/gi)].map((m) => m[1]).sort()).toEqual([...TABLES].sort());
    for (const t of TABLES) {
      expect(code, t).toMatch(new RegExp(`create table if not exists ${t} \\([^;]*?tenant_id +uuid not null references tenants\\(id\\)`));
      expect(code, t).toMatch(new RegExp(`create table if not exists ${t} \\([^;]*?opportunity_id +uuid [^,]*references opportunities\\(id\\) on delete cascade`));
      expect(code, t).toMatch(new RegExp(`alter table ${t} enable row level security`));
      const policies = [...code.matchAll(new RegExp(`create policy "([^"]+)" on ${t} for (\\w+)`, "gi"))];
      expect(policies, t).toHaveLength(1);
      expect(policies[0][2].toLowerCase()).toBe("select");
    }
    expect(code).not.toMatch(/for (all|insert|update|delete)/i);
  });

  it("the bucket is private, holds the file limit the server checks, and has no storage policy", () => {
    expect(code).toContain(`values ('${BID_BUCKET}', '${BID_BUCKET}', false, ${BID_LIMITS.fileBytes})`);
    expect(code).not.toMatch(/on storage\.objects/i);
  });

  it("the bundle is one transaction that carries the migration verbatim, and the ledger lists it as pending", () => {
    const bundle = lf(read("scripts/run-bundle-59-technical-bid-2026-12-03.sql"));
    expect(bundle).toContain(sql.trim());
    expect(bundle).toMatch(/^begin;$/m);
    expect(bundle.trimEnd().endsWith("commit;")).toBe(true);
    expect(read("PROJECT.md")).toMatch(/PENDING on dev AND production AND KAMCO\. Run `scripts\/run-bundle-59-technical-bid-2026-12-03\.sql` \(= 0264\)/);
  });

  it("the demo seed touches demo workspaces only and deletes nothing", () => {
    const seed = lf(read("scripts/seed-technical-bid-demo.sql")).replace(/--[^\n]*/g, "");
    expect(seed).toMatch(/for t in select id from tenants where is_demo = true loop/);
    expect(seed).not.toMatch(/\b(delete from|drop |truncate )/i);
    expect(seed).toMatch(/continue when exists \(select 1 from tender_bid_setup where tenant_id = t\)/);
  });
});

const ROUTE_DIR = "src/app/api/opportunities/[id]/technical";
const routes = walk(ROUTE_DIR).filter((f) => f.endsWith("route.ts"));

describe("the technical bid routes", () => {
  it("are the ones types.ts lists", () => {
    expect(routes.map((f) => f.slice(ROUTE_DIR.length + 1).replace(/\/?route\.ts$/, "")).sort()).toEqual([
      "", "actions", "actions/[aid]", "actions/assign", "files", "files/[fid]", "files/[fid]/complete", "files/[fid]/read",
      "register", "register/[eid]", "requirements", "requirements/[rid]", "schedule", "schedule/[sid]", "setup", "setup/ai-reading", "submission",
    ]);
  });

  it("each goes through the one gate and takes no workspace, deal or person id of the caller from the request", () => {
    for (const f of routes) {
      const src = lf(read(f));
      expect(src, f).toMatch(/openBidRequest\(id, (true|false)\)/);
      expect(src, f).not.toMatch(/requireTenantUser|createAdminSupabase/);
      expect(src, f).not.toMatch(/body\??\.(tenant_id|opportunity_id|user_id|created_by)/);
      expect(src, f).not.toMatch(/searchParams/);
    }
  });

  it("every handler opens the gate itself: a read needs view, anything else edit", () => {
    for (const f of routes) {
      const handlers = lf(read(f)).split(/^export async function /m).slice(1);
      expect(handlers.length, f).toBeGreaterThan(0);
      for (const h of handlers) {
        const method = h.slice(0, h.indexOf("("));
        const gate = /openBidRequest\(id, (true|false)\)/.exec(h);
        expect(gate?.[1], `${f} ${method}`).toBe(method === "GET" ? "false" : "true");
        // Nothing of the library runs before the gate has been checked.
        expect(h.indexOf("if (!gate.ok)"), `${f} ${method}`).toBeGreaterThan(h.indexOf("openBidRequest("));
      }
    }
  });
});

// The modules this part owns, and apiRows.ts (workspace-wide reads for the API and Talk to data: tenant only).
const SERVER = ["server.ts", "files.ts", "shared.ts", "people.ts", "gate.ts"].map((f) => `src/lib/tender/technical/${f}`);
const statements = (src: string, from: RegExp) => [...src.matchAll(from)].map((m) => {
  const rest = src.slice(m.index);
  const end = rest.search(/;[ \t]*(\/\/[^\n]*)?\n/);
  return rest.slice(0, end < 0 ? undefined : end + 1);
});
const ON_A_TABLE = new RegExp(`\\.from\\((?:"(?:${TABLES.join("|")})"|table)\\)`, "g");

describe("every query on the six tables", () => {
  it("names the workspace and the deal", () => {
    let seen = 0;
    for (const f of [...SERVER, "src/app/api/opportunities/[id]/technical/files/[fid]/read/route.ts"]) {
      for (const s of statements(lf(read(f)), ON_A_TABLE)) {
        seen += 1;
        if (/\.insert\(/.test(s)) {
          expect(s, `${f}: ${s.slice(0, 160)}`).toMatch(/tenant_id: (req\.)?tenantId/);
          expect(s, `${f}: ${s.slice(0, 160)}`).toMatch(/opportunity_id: (req\.)?opp\.id/);
          continue;
        }
        expect(s, `${f}: ${s.slice(0, 160)}`).toMatch(/\.eq\("tenant_id", (req\.)?tenantId\)/);
        expect(s, `${f}: ${s.slice(0, 160)}`).toMatch(/\.eq\("opportunity_id", (req\.opp\.id|opportunityId|opp\.id)\)/);
      }
    }
    expect(seen).toBeGreaterThan(20);
  });

  it("an update or delete of one row also names that row's id", () => {
    const shared = lf(read("src/lib/tender/technical/shared.ts"));
    for (const verb of ["update", "delete"]) {
      const s = statements(shared, ON_A_TABLE).find((x) => x.includes(`.${verb}(`))!;
      expect(s, verb).toMatch(/\.eq\("id", id\)\.eq\("opportunity_id", req\.opp\.id\)\.eq\("tenant_id", req\.tenantId\)/);
    }
  });

  it("the workspace-wide reads for the API name the workspace", () => {
    const f = "src/lib/tender/technical/apiRows.ts";
    const found = statements(lf(read(f)), ON_A_TABLE);
    expect(found.length).toBeGreaterThanOrEqual(7);
    for (const s of found) expect(s, s.slice(0, 160)).toMatch(/\.eq\("tenant_id", tenantId\)/);
  });

  it("no module opens its own session or reads a workspace from a body", () => {
    for (const f of SERVER) {
      const src = read(f);
      expect(src, f).not.toMatch(/requireTenantUser|createAdminSupabase/);
      expect(src, f).not.toMatch(/(body|input|value)\??\.(tenant_id|opportunity_id|created_by)/);
    }
    // The parser takes only the fields it names: none of them is an id of the workspace, the deal or the caller.
    expect(read("src/lib/tender/technical/parse.ts")).not.toMatch(/\b(tenant_id|opportunity_id|created_by|uploaded_by|storage_path)\s*:/);
  });

  it("the storage path and hash of a file are never among the columns a screen gets", () => {
    const rows = read("src/lib/tender/technical/rows.ts");
    expect(/FILE_COLUMNS = "([^"]+)"/.exec(rows)![1]).not.toMatch(/storage_path|sha256/);
  });
});

describe("the change history", () => {
  it("sits on the tender, and the internal allowance is only ever logged as register_amount", () => {
    expect(read("src/lib/tender/technical/gate.ts")).toMatch(/objectType: "opportunity_tenders"/);
    const server = lf(read("src/lib/tender/technical/server.ts"));
    expect(server).toContain('field: "register_amount"');
    // The amount is not in the generic label map, so patchChanges and the field loop can never carry it.
    expect(/const ENTRY_LABELS[^\n]*/.exec(server)![0]).not.toMatch(/amount/);
  });
});

// Every way a bid can go out or a tender be marked as sent asks the technical bid first.
const SUBMIT_PATHS = [
  "src/app/api/opportunities/[id]/tender/bids/route.ts",
  "src/app/api/opportunities/[id]/tender/bids/sends/route.ts",
  "src/app/api/opportunities/[id]/tender/interactions/route.ts",
  "src/app/api/opportunities/[id]/route.ts",
  "src/app/api/standard-quotes/[id]/email/route.ts",
  "src/app/api/standard-quotes/[id]/route.ts",
];

describe("the submission block", () => {
  it("is asked on every send path, and answers 409", () => {
    for (const f of SUBMIT_PATHS) {
      const src = lf(read(f));
      expect(src, f).toMatch(/import \{ technicalSubmitProblem \} from "@\/lib\/tender\/technical\/gate";/);
      expect(src, f).toMatch(/await technicalSubmitProblem\(/);
      expect(src.slice(src.indexOf("await technicalSubmitProblem(")), f).toMatch(/status: 409/);
    }
  });

  it("no other route inserts a bid version or a bid send, or moves a tender to submitted", () => {
    const all = walk("src/app/api").filter((f) => f.endsWith("route.ts"));
    for (const f of all) {
      const src = lf(read(f));
      const sends = /from\("tender_bid_(versions|sends)"\)[\s\S]{0,40}\.insert\(/.test(src);
      if (sends) expect(SUBMIT_PATHS, f).toContain(f);
    }
  });
});
