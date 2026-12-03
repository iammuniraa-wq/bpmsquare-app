import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { MemoryDb } from "@/lib/inbox/testing/memoryDb";

// POST /api/opportunities/[id]/technical/files/[fid]/read against an in-memory database: the order of the gates, nothing downloaded or
// sent without permission, the workspace and the deal on every file, what is written and what is left alone, and two reads at once.
// The model is a stub: no real call is made.

const state = vi.hoisted(() => ({
  db: null as unknown as MemoryDb,
  features: {} as Record<string, boolean>,
  configured: true,
  calls: [] as Record<string, unknown>[],
  answer: null as unknown,
  error: null as unknown,
  downloads: [] as string[],
  changes: [] as { changes?: { field: string; to: unknown }[] }[],
}));

const T1 = "t1";
const T2 = "t2";
const ME = "11111111-1111-4111-8111-111111111111";
const OPP = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const OPP_OTHER = "cccccccc-cccc-4ccc-8ccc-ccccccccccc4";
const FILE = "f0000000-0000-4000-8000-000000000001";

vi.mock("@/lib/supabase-server", () => ({
  createAdminSupabase: () => ({
    from: (t: string) => state.db.from(t),
    storage: { from: (b: string) => { const s = state.db.storage.from(b); return { ...s, download: (p: string) => { state.downloads.push(p); return s.download(p); } }; } },
  }),
  getAuthUser: async () => ({ id: ME, email: "me@t1.test" }),
  requireTenantUser: async () => ({ tenantId: T1, userId: ME, role: "member", supabase: {} }),
}));
vi.mock("@/lib/tenant", () => ({
  tenantHasFeature: async (_s: unknown, _t: string, key: string) => !!state.features[key],
  getTenant: async () => ({ config: {}, features: state.features }),
}));
vi.mock("@/lib/permissions", () => ({
  resolvePermissions: async () => ({ unrestricted: true, grants: new Map() }),
  canViewWorkcenter: () => true,
  canEditWorkcenter: () => true,
}));
vi.mock("@/lib/changeLog", () => ({ logChange: async (_c: unknown, p: (typeof state.changes)[number]) => { state.changes.push(p); } }));
vi.mock("@/lib/ai/structured", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/structured")>()),
  aiConfigured: () => state.configured,
  askStructuredMetered: async (call: Record<string, unknown>) => {
    state.calls.push(call);
    if (state.error) throw state.error;
    return state.answer;
  },
}));

import { AiError } from "@/lib/ai/structured";
import { POST } from "@/app/api/opportunities/[id]/technical/files/[fid]/read/route";
import { BUSY_MESSAGE, READING_NOTE } from "./limits";

const read = (fid = FILE, id = OPP) => POST(new NextRequest(new URL("http://internal.invalid/x"), { method: "POST" }), { params: Promise.resolve({ id, fid }) });
const file = () => state.db.rows("tender_bid_files").find((f) => f.id === FILE)!;
const actions = () => state.db.rows("tender_bid_actions");
const TEXT = "The bidder shall submit a method statement. A site visit is required.";
const PATH = `${T1}/${OPP}/${FILE}-itb.txt`;

const answerItem = (title: string, over: Record<string, unknown> = {}) => ({ kind: "requirement", title, detail: "", department: "engineering", due_date: "", points: 10, mandatory: true, page: 0, quote: "shall submit a method statement", ...over });
const actionRow = (n: number, title: string, status: string, over: Record<string, unknown> = {}) => ({
  id: `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`, tenant_id: T1, opportunity_id: OPP, kind: "requirement", title, status, created_via: "ai", source_file_id: FILE, ...over,
});

function seed(fileOver: Record<string, unknown> = {}, body = TEXT) {
  state.db = new MemoryDb({
    tenants: [{ id: T1, config: {} }],
    opportunities: [OPP, OPP_OTHER].map((id) => ({ id, tenant_id: T1, ref: "OPP-1", title: "Plant 4", account_id: "acc", stage: "estimating", outcome: "open", owner_id: ME, team: [], amount: 0, currency: "SAR" })),
    opportunity_tenders: [OPP, OPP_OTHER].map((id) => ({ opportunity_id: id, tenant_id: T1, tender_no: "A", custom_data: null, reminders_sent: [] })),
    tender_bid_setup: [{ opportunity_id: OPP, tenant_id: T1, ask: "both", size: "complex", pass_mark: null, ai_reading: true }],
    employees: [{ tenant_id: T1, department: "Engineering", status: "active" }, { tenant_id: T1, department: "Closed Unit", status: "inactive" }, { tenant_id: T2, department: "Secret Team", status: "active" }],
    tender_bid_files: [{
      id: FILE, tenant_id: T1, opportunity_id: OPP, kind: "client", name: "itb.txt", doc_type: null, mime: "text/plain", size_bytes: body.length, storage_path: PATH, pages: null,
      state: "not_read", state_note: null, summary: null, ask_hint: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", ...fileOver,
    }],
    tender_bid_actions: [],
  });
  state.db.storageObjects.set(`tender-bid-files/${PATH}`, { content: Buffer.from(body) });
}

beforeEach(() => {
  seed();
  state.features = { pipeline: true, gcc_tender: true, technical_bid: true, ai_assistant: true };
  state.configured = true;
  state.calls = []; state.downloads = []; state.changes = []; state.error = null;
  state.answer = { doc_type: "Instructions to bidders", summary: "Two envelopes.", ask_hint: "both", items: [answerItem("Method statement")] };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const untouched = () => { expect(state.downloads).toEqual([]); expect(state.calls).toEqual([]); };

describe("the gates, before anything is downloaded", () => {
  it("needs the module, ai_assistant and a key", async () => {
    state.features.technical_bid = false;
    expect((await read()).status).toBe(404);
    state.features.technical_bid = true; state.features.ai_assistant = false;
    expect((await read()).status).toBe(404);
    state.features.ai_assistant = true; state.configured = false;
    expect((await read()).status).toBe(503);
    untouched();
  });

  it("says the database is behind while 0264 is not applied", async () => {
    state.db.missing.add("tender_bid_setup");
    expect((await read()).status).toBe(503);
    untouched();
  });

  it("needs the tender's own permission", async () => {
    state.db.rows("tender_bid_setup")[0].ai_reading = false;
    const res = await read();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/not switched on/);
    state.db.tables.tender_bid_setup = [];
    expect((await read()).status).toBe(403);
    untouched();
  });

  it("reads only a client file of this workspace and this deal, stored under both", async () => {
    for (const over of [{ tenant_id: T2 }, { opportunity_id: OPP_OTHER }, { storage_path: `${T2}/${OPP}/x.txt` }, { storage_path: `${T1}/${OPP_OTHER}/x.txt` }, { storage_path: `${T1}/${OPP}/../x.txt` }]) {
      seed(over);
      expect((await read()).status).toBe(404);
    }
    for (const [over, status] of [[{ kind: "answer" }, 422], [{ state: "uploading" }, 409], [{ state: "duplicate" }, 409]] as const) {
      seed(over);
      expect((await read()).status).toBe(status);
    }
    expect((await read("not-an-id")).status).toBe(404);
    untouched();
  });

  it("stops at the monthly allowance and at the daily cap, leaving the file as it was", async () => {
    const at = new Date().toISOString();
    state.db.rows("ai_usage_log").push({ id: "u1", tenant_id: T1, surface: "assistant", study_id: null, input_tokens: 2_000_000, output_tokens: 0, created_at: at });
    expect((await read()).status).toBe(429);
    state.db.tables.ai_usage_log = Array.from({ length: 400 }, (_, i) => ({ id: `d${i}`, tenant_id: T1, surface: "tender_bid_read", study_id: OPP, input_tokens: 1, output_tokens: 1, created_at: at }));
    const res = await read();
    expect((await res.json()).code).toBe("daily_cap");
    expect(file()).toMatchObject({ state: "not_read", state_note: null });
    untouched();
  });
});

describe("a read", () => {
  it("saves the file's reading and suggestions, and nothing else", async () => {
    const res = await read();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.file).toMatchObject({ state: "read", doc_type: "Instructions to bidders", summary: "Two envelopes.", ask_hint: "both", state_note: null });
    expect(body.actions).toHaveLength(1);
    expect(actions()[0]).toMatchObject({ tenant_id: T1, opportunity_id: OPP, source_file_id: FILE, status: "suggested", created_via: "ai", department: "Engineering", points: 10, source_checked: true, source_page: null });
    expect(actions()[0].owner_user_id).toBeUndefined();
    expect(state.calls[0]).toMatchObject({ tenantId: T1, userId: ME, surface: "tender_bid_read", studyId: OPP });
    // Only this workspace's departments reach the model.
    expect(state.calls[0].prompt).toContain("Engineering");
    expect(state.calls[0].prompt).not.toMatch(/Secret Team|Closed Unit/);
    expect(state.changes[0].changes).toEqual([{ field: "AI reading", from: null, to: "itb.txt: 1 suggestion" }]);
  });

  it("replaces this file's own suggestions and leaves what a person decided", async () => {
    state.db.tables.tender_bid_actions = [
      actionRow(1, "Old suggestion", "suggested"),
      actionRow(2, "Method Statement", "open"),
      actionRow(3, "Site visit", "dismissed", { source_file_id: "other" }),
      actionRow(4, "From another file", "suggested", { source_file_id: "other" }),
      actionRow(5, "Typed by a person", "suggested", { created_via: "person" }),
    ];
    state.answer = { items: [answerItem("Method statement"), answerItem("Site visit"), answerItem("Quality plan")] };
    expect((await read()).status).toBe(200);
    expect(actions().map((a) => a.title).sort()).toEqual(["From another file", "Method Statement", "Quality plan", "Site visit", "Typed by a person"]);
    expect(actions().filter((a) => a.title === "Site visit")).toHaveLength(1);
  });

  it("stays within the limit of lines on a tender", async () => {
    state.db.tables.tender_bid_actions = Array.from({ length: 999 }, (_, i) => actionRow(i + 10, `Kept ${i}`, "open", { source_file_id: null }));
    state.answer = { items: [answerItem("One"), answerItem("Two")] };
    const body = await (await read()).json();
    expect(body.actions).toHaveLength(1);
    expect(body.file.state_note).toMatch(/limit of 1000/);
  });

  it("lists a drawing without downloading it, and fails a locked PDF", async () => {
    seed({ name: "plan.dwg" });
    expect((await (await read()).json()).file).toMatchObject({ state: "listed", state_note: "Drawing: not measured" });
    expect(state.downloads).toEqual([]);
    seed({ name: "locked.pdf" }, "%PDF-1.7 trailer << /Encrypt 5 0 R >>");
    expect((await (await read()).json()).file).toMatchObject({ state: "failed", state_note: "Password protected" });
    expect(state.calls).toEqual([]);
  });

  it("marks the file failed with a short reason when the answer cannot be used", async () => {
    state.error = new AiError("The AI's answer could not be read.");
    expect((await (await read()).json()).file).toMatchObject({ state: "failed", state_note: "The AI's answer could not be read" });
    seed();
    state.error = null; state.answer = "not an object";
    expect((await (await read()).json()).file.state).toBe("failed");
    expect(actions()).toEqual([]);
  });

  it("leaves the file as it was on an allowance refusal or a service that is down", async () => {
    for (const [error, status] of [[new AiError("Allowance used.", 429, "over_budget"), 429], [new AiError("Could not reach the AI service. Try again.", 502), 502]] as const) {
      seed();
      state.error = error;
      expect((await read()).status).toBe(status);
      expect(file()).toMatchObject({ state: "not_read", state_note: null });
    }
  });

  it("does not turn a file that was read into one that cannot be read", async () => {
    seed({ state: "read", summary: "Earlier." });
    state.error = new AiError("The AI declined this request.");
    expect((await read()).status).toBe(422);
    expect(file()).toMatchObject({ state: "read", summary: "Earlier.", state_note: null });
  });

  it("lets only one of two reads of a file through", async () => {
    const [a, b] = await Promise.all([read(), read()]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(actions()).toHaveLength(1);
    expect(state.calls).toHaveLength(1);
  });

  it("refuses while a read is running, and takes over a claim whose request died", async () => {
    seed({ state_note: READING_NOTE, updated_at: new Date().toISOString() });
    const res = await read();
    expect((await res.json()).error).toBe(BUSY_MESSAGE);
    seed({ state_note: READING_NOTE, updated_at: "2026-01-01T00:00:00Z" });
    expect((await read()).status).toBe(200);
  });
});

describe("the route's source", () => {
  const source = readFileSync(path.resolve(__dirname, "../../../../app/api/opportunities/[id]/technical/files/[fid]/read/route.ts"), "utf8");

  it("checks the tender's permission before it downloads or calls the model", () => {
    const consent = source.indexOf("setup?.ai_reading !== true");
    expect(consent).toBeGreaterThan(0);
    expect(source.indexOf(".download(")).toBeGreaterThan(consent);
    expect(source.indexOf("askStructuredMetered({")).toBeGreaterThan(consent);
  });

  it("names the workspace on every query", () => {
    const queries = [...source.matchAll(/admin\.from\("([a-z_]+)"\)[\s\S]*?(?=;\n|,\n\s+admin\.from|\n\s+\]\);)/g)];
    expect(queries.length).toBeGreaterThanOrEqual(10);
    expect(queries.length).toBe([...source.matchAll(/admin\.from\(/g)].length);
    for (const [query, table] of queries) {
      const scoped = table === "tenants" ? /\.eq\("id", tenantId\)/ : /\.eq\("tenant_id", tenantId\)|tenant_id: tenantId/;
      expect(query, `${table}: ${query}`).toMatch(scoped);
    }
    expect(source).not.toMatch(/request\.json|searchParams/);
  });
});
