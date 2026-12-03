import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/tenantClock", () => ({ tenantToday: vi.fn(async () => "2026-12-03") }));
vi.mock("@/lib/supabase-server", () => ({ createAdminSupabase: () => db.client }));
vi.mock("@/lib/objectFeatures", async (load) => ({
  ...(await load<typeof import("@/lib/objectFeatures")>()),
  tenantObjectAccess: vi.fn(async () => ({ owned: true, middleware: false })),
}));

import { createHash } from "node:crypto";
import { fakeAdmin, T1, T2, type Row } from "@/lib/middleware/testHarness";
import {
  TENDER_ACTION_FIELDS, TENDER_DOCUMENT_FIELDS, TENDER_REGISTER_FIELDS, TENDER_REQUIREMENT_FIELDS, TENDER_SCHEDULE_FIELDS,
  loadActionRowsForApi, loadDocumentRowsForApi, loadReadinessForApi, loadRegisterRowsForApi, loadRequirementRowsForApi, loadScheduleRowsForApi,
} from "./apiRows";
import type { SupabaseClient } from "@supabase/supabase-js";

const DEAL = "aaaaaaaa-1111-4111-8111-111111111111";
const PLAIN = "bbbbbbbb-1111-4111-8111-111111111111"; // a deal that is not a tender
const OTHER = "cccccccc-2222-4222-8222-222222222222"; // another workspace's tender
const USER = "dddddddd-1111-4111-8111-111111111111";
const ON = { pipeline: true, gcc_tender: true, technical_bid: true };
const hash = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** The shared fake, made to return only the selected columns (as the real client does) and to answer `.is()`. */
function projecting(seed: Record<string, Row[]>, opts: Parameters<typeof fakeAdmin>[1] = {}) {
  const base = fakeAdmin(seed, opts);
  const inner = base.client as unknown as { from: (t: string) => Record<string, (...a: unknown[]) => unknown> };
  const client = {
    from: (t: string) => {
      const q = inner.from(t);
      let cols: string[] | null = null;
      const select = q.select.bind(q);
      const then = q.then.bind(q);
      q.select = (c: unknown, o: unknown) => { cols = typeof c === "string" && c !== "*" ? c.split(",").map((x) => x.trim()) : null; select(c, o); return q; };
      q.is = (c: unknown, v: unknown) => q.eq(c, v);
      q.then = (res: unknown, rej: unknown) => (then((out: { data: unknown }) => {
        const pick = (r: Row) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : r);
        return { ...out, data: Array.isArray(out.data) ? (out.data as Row[]).map(pick) : out.data ? pick(out.data as Row) : out.data };
      }) as Promise<unknown>).then(res as never, rej as never);
      return q;
    },
  };
  return { client: client as unknown as SupabaseClient, tables: base.tables, log: base.log };
}

const row = (id: string, over: Row = {}): Row => ({ id, tenant_id: T1, opportunity_id: DEAL, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z", ...over });

const seed = (features: Record<string, boolean> = ON, objects: string[] = ["tenders"]): Record<string, Row[]> => ({
  tenants: [{ id: T1, features, config: {}, api_key: "legacy-key" }],
  api_keys: [{ id: "k1", tenant_id: T1, token_hash: hash("good-key"), scopes: { read: true, objects }, expires_at: null, revoked_at: null }],
  opportunities: [{ id: DEAL, tenant_id: T1, ref: "OPP-0001" }, { id: PLAIN, tenant_id: T1, ref: "OPP-0002" }, { id: OTHER, tenant_id: T2, ref: "OPP-0900" }],
  opportunity_tenders: [{ opportunity_id: DEAL, tenant_id: T1, tender_no: "T-77" }, { opportunity_id: OTHER, tenant_id: T2, tender_no: "T-900" }],
  tenant_users: [{ user_id: USER, tenant_id: T1, display_name: "Sara Ali", employee_id: null }],
  tender_bid_setup: [row("s", { ask: "both", size: "complex", pass_mark: "70", files_checked_at: null, override_reason: null, technical_result: "pending", technical_result_at: null })],
  tender_requirements: [
    row("r1", { title: "Method statement", points: "30", mandatory: true, owner_user_id: USER, due_date: "2026-12-01", status: "todo", sort_order: 1, answer_note: "SECRET-NOTE", custom_data: { x: "SECRET-CUSTOM" } }),
    row("r2", { title: "Safety plan", points: 10, mandatory: false, owner_user_id: null, due_date: null, status: "ready", sort_order: 2 }),
    row("r3", { title: "Not a tender", opportunity_id: PLAIN, status: "todo", sort_order: 1 }),
    row("r4", { title: "Other workspace", tenant_id: T2, opportunity_id: OTHER, status: "todo", sort_order: 1 }),
  ],
  tender_bid_actions: [
    row("a1", { kind: "task", title: "Visit the site", detail: null, status: "open", due_date: "2026-11-20", source_quote: "SECRET-QUOTE", mandatory: false, source_checked: true, created_via: "ai" }),
    row("a2", { kind: "risk", title: "Late steel", status: "suggested", due_date: "2026-11-20", mandatory: false, source_checked: false, created_via: "ai" }),
  ],
  tender_bid_files: [
    row("f1", { kind: "client", name: "Scope.pdf", size_bytes: 100, state: "read", storage_path: "SECRET-PATH/scope.pdf", sha256: "SECRET-HASH", summary: "SECRET-SUMMARY" }),
    row("f2", { kind: "client", name: "Half.pdf", size_bytes: 5, state: "uploading", storage_path: "SECRET-PATH/half.pdf" }),
  ],
  tender_schedule_activities: [row("c1", { name: "Mobilise", start_week: 1, weeks: 2, people: 6, man_hours: "480", equipment: "Crane", source: "planner", sort_order: 1 })],
  tender_bid_register: [row("g1", { kind: "risk", title: "Ground water", status: "todo", cover: "Dewatering", likelihood: "high", impact: "medium", amount: 987654, owner_user_id: USER, sort_order: 1 })],
});

const LOADERS = [
  [loadRequirementRowsForApi, TENDER_REQUIREMENT_FIELDS],
  [loadActionRowsForApi, TENDER_ACTION_FIELDS],
  [loadDocumentRowsForApi, TENDER_DOCUMENT_FIELDS],
  [loadScheduleRowsForApi, TENDER_SCHEDULE_FIELDS],
  [loadRegisterRowsForApi, TENDER_REGISTER_FIELDS],
] as const;

describe("technical bid rows for machines", () => {
  it("each row carries exactly the whitelisted fields, and nothing internal in any value", async () => {
    const { client } = projecting(seed());
    for (const [load, fields] of LOADERS) {
      for (const opp of [DEAL, undefined]) {
        const rows = await load(client, T1, opp);
        expect(rows.length).toBeGreaterThan(0);
        for (const r of rows) expect(Object.keys(r).filter((k) => k !== "_links").sort()).toEqual(fields.map((f) => f.path).sort());
        expect(JSON.stringify(rows)).not.toMatch(/SECRET|987654|storage_path|sha256|signedUrl|amount/);
      }
    }
  });

  it("names the deal, the tender number and the owner, says what is late, and stays inside the workspace and its tenders", async () => {
    const { client } = projecting(seed());
    const reqs = await loadRequirementRowsForApi(client, T1);
    expect(reqs.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(reqs[0]).toMatchObject({ tender_id: DEAL, tender_ref: "OPP-0001", tender_no: "T-77", owner_name: "Sara Ali", points: 30, late: true });
    expect(reqs[1]).toMatchObject({ owner_name: null, late: false });
    const actions = await loadActionRowsForApi(client, T1, DEAL);
    expect(actions.map((a) => [a.id, a.late])).toEqual([["a1", true], ["a2", false]]);
    expect((await loadDocumentRowsForApi(client, T1, DEAL)).map((d) => d.name)).toEqual(["Scope.pdf"]);
    expect(await loadRequirementRowsForApi(client, T1, OTHER)).toEqual([]);
    expect(await loadRequirementRowsForApi(client, T1, PLAIN)).toEqual([]);
  });

  it("readiness counts by the screen's rules and never returns why a block was overridden", async () => {
    const s = seed();
    const { client } = projecting(s);
    const got = await loadReadinessForApi(client, T1, DEAL);
    expect(got).toMatchObject({ ask: "both", size: "complex", pass_mark: 70, pending: false });
    expect(got!.requirements).toMatchObject({ total: 2, ready: 1, late: 1, points_total: 40, mandatory_open: 1 });
    expect(got!.submission).toMatchObject({ applies: true, blocked: true, overridden: false });
    expect(got!.submission.blockers.map((b) => b.code)).toEqual(["mandatory_open"]);
    s.tender_bid_setup[0].override_reason = "SECRET-REASON";
    const over = await loadReadinessForApi(projecting(s).client, T1, DEAL);
    expect(over!.submission).toMatchObject({ blocked: false, overridden: true });
    expect(JSON.stringify(over)).not.toMatch(/SECRET|override_reason/);
    expect(await loadReadinessForApi(client, T1, PLAIN)).toBeNull();
    expect(await loadReadinessForApi(client, T1, OTHER)).toBeNull();
  });

  it("a workspace without the module gets nothing, and the tables are never read", async () => {
    const partial: Record<string, boolean>[] = [{ pipeline: true, gcc_tender: true }, { pipeline: true, technical_bid: true }, { gcc_tender: true, technical_bid: true }];
    for (const features of partial) {
      const { client, log } = projecting(seed(features));
      for (const [load] of LOADERS) expect(await load(client, T1)).toEqual([]);
      expect(await loadReadinessForApi(client, T1, DEAL)).toBeNull();
      expect([...new Set(log.map((l) => l.table))]).toEqual(["tenants"]);
    }
  });

  it("with migration 0264 pending the lists are empty and readiness says so", async () => {
    const missing = ["tender_bid_setup", "tender_requirements", "tender_bid_files", "tender_bid_actions", "tender_schedule_activities", "tender_bid_register"];
    const { client } = projecting(seed(), { missing });
    for (const [load] of LOADERS) expect(await load(client, T1)).toEqual([]);
    expect(await loadReadinessForApi(client, T1, DEAL)).toMatchObject({ pending: true, ask: null });
  });

  it("every query on a technical table names the workspace, and no select is a star or names an internal column", () => {
    const src = readFileSync(path.resolve(__dirname, "apiRows.ts"), "utf8");
    for (const m of src.matchAll(/const [A-Z]+_COLS = "([^"]+)"/g)) {
      expect(m[1]).not.toMatch(/\*|amount|storage_path|sha256|summary|source_quote|answer_note|custom_data|ai_allowed/);
    }
    for (const m of src.matchAll(/admin\.from\(([^)]*)\)\.select\([^)]*\)[^\n]*/g)) {
      if (m[1] !== '"tenants"') expect(m[0]).toContain('.eq("tenant_id", tenantId)');
    }
  });
});

describe("the six v1 endpoints", () => {
  const PATHS = ["requirements", "bid-actions", "bid-documents", "bid-schedule", "bid-reviews", "bid-readiness"] as const;
  const get = async (name: string, id: string, token = "good-key") => {
    const mod = await import(`../../../app/api/v1/tenders/[id]/${name}/route.ts`);
    return mod.GET(new Request(`http://x/api/v1/tenders/${id}/${name}`, { headers: { Authorization: `Bearer ${token}` } }), { params: Promise.resolve({ id }) }) as Promise<Response>;
  };
  const use = (s: Record<string, Row[]>) => { db.client = projecting(s).client; };

  it.each(PATHS)("%s answers a tenders key, and carries nothing internal", async (name) => {
    use(seed());
    const res = await get(name, DEAL);
    expect(res.status).toBe(200);
    expect(await res.text()).not.toMatch(/SECRET|987654|storage_path|sha256/);
  });

  it.each(PATHS)("%s refuses a wildcard key and the legacy key", async (name) => {
    use(seed(ON, ["*"]));
    expect((await get(name, DEAL)).status).toBe(403);
    expect((await get(name, DEAL, "legacy-key")).status).toBe(403);
    expect((await get(name, DEAL, "wrong")).status).toBe(401);
  });

  it.each(PATHS)("%s is 404 without the module, without the Pipeline, and for a deal that is not a tender of this workspace", async (name) => {
    use(seed({ pipeline: true, gcc_tender: true }));
    expect((await get(name, DEAL)).status).toBe(404);
    use(seed({ gcc_tender: true, technical_bid: true }));
    expect((await get(name, DEAL)).status).toBe(404);
    use(seed());
    for (const id of [PLAIN, OTHER, "not-a-uuid"]) expect((await get(name, id)).status, id).toBe(404);
  });
});

describe("POST /api/v1/ask on the technical-bid lists", () => {
  const KEYS = ["tender_requirements", "tender_actions", "tender_documents", "tender_schedule", "tender_register"];
  beforeEach(() => { vi.stubEnv("ANTHROPIC_API_KEY", ""); });
  const ask = async (object: string, token = "good-key") => {
    const { POST } = await import("../../../app/api/v1/ask/route");
    return POST(new Request("http://x/api/v1/ask", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ object, question: "how many?" }) }));
  };

  it.each(KEYS)("%s cannot be read by a wildcard key, the legacy key or a key naming only the list", async (key) => {
    db.client = projecting(seed(ON, ["*"])).client;
    expect((await ask(key)).status).toBe(403);
    expect((await ask(key, "legacy-key")).status).toBe(403);
    db.client = projecting(seed(ON, [key])).client;
    expect((await ask(key)).status).toBe(403);
  });

  it.each(KEYS)("%s needs the module as well as the tenders scope", async (key) => {
    db.client = projecting(seed()).client;
    expect((await ask(key)).status).toBe(503); // past the gates: only the model key is missing here
    db.client = projecting(seed({ pipeline: true, gcc_tender: true })).client;
    expect((await ask(key)).status).toBe(404);
  });
});
