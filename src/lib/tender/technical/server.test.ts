import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryDb } from "@/lib/inbox/testing/memoryDb";

// The technical bid's server side against an in-memory database, through the real routes: the door (module off, another workspace, view
// only), the migration pending, who may govern, foreign ids, caps, assigning, the internal allowance in the history, the files, and the
// block on sending a bid.

const state = vi.hoisted(() => ({
  db: null as unknown as MemoryDb,
  features: {} as Record<string, boolean>,
  touched: [] as string[],
  changes: [] as { objectType: string; objectId: string; changes?: { field: string; from: unknown; to: unknown }[] }[],
  notes: [] as { mentionEmails: string[]; body: string }[],
  mails: [] as { to: string[]; text: string }[],
  user: { id: "u1", email: "me@t1.test" },
  role: "member" as "admin" | "member",
  edit: true,
}));

const T1 = "t1";
const T2 = "t2";
const ME = "11111111-1111-4111-8111-111111111111"; // owns the deal
const COLLEAGUE = "22222222-2222-4222-8222-222222222222";
const BOSS = "33333333-3333-4333-8333-333333333333"; // admin
const STRANGER = "44444444-4444-4444-8444-444444444444"; // a member of the other workspace only
const OPP = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const OPP_B = "cccccccc-cccc-4ccc-8ccc-ccccccccccc4"; // a second tender of the same workspace
const OPP_T2 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";
const uid = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TABLES = ["tender_bid_setup", "tender_requirements", "tender_bid_files", "tender_bid_actions", "tender_schedule_activities", "tender_bid_register"];

// The column defaults of migration 0264, which the in-memory database does not know.
const DEFAULTS: Record<string, Record<string, unknown>> = {
  tender_bid_setup: { pass_mark: null, supervision_people: 0, ai_reading: false, ai_allowed_by: null, ai_allowed_at: null, files_checked_by: null, files_checked_at: null, override_reason: null, override_by: null, override_at: null, technical_result: "pending", technical_result_at: null },
  tender_requirements: { points: 0, mandatory: false, department: null, owner_user_id: null, due_date: null, status: "todo", answer_note: null, source_file_id: null, source_ref: null, source_page: null },
  tender_bid_files: { kind: "client", requirement_id: null, doc_type: null, addendum_no: null, mime: null, pages: null, sha256: null, state: "uploading", state_note: null, summary: null, ask_hint: null },
  tender_bid_actions: { detail: null, status: "open", owner_user_id: null, department: null, due_date: null, points: null, mandatory: false, source_file_id: null, source_page: null, source_quote: null, source_checked: false, requirement_id: null, created_via: "person" },
  tender_schedule_activities: { people: 0, man_hours: 0, equipment: null, source: "planner" },
  tender_bid_register: { department: null, status: "todo", cover: null, likelihood: null, impact: null, amount: null, owner_user_id: null },
};

function client() {
  return {
    from: (t: string) => {
      state.touched.push(t);
      const query = state.db.from(t);
      if (DEFAULTS[t]) {
        const insert = query.insert.bind(query);
        query.insert = (p) => insert(Array.isArray(p) ? p.map((r) => ({ ...DEFAULTS[t], ...r })) : { ...DEFAULTS[t], ...p });
      }
      return query;
    },
    auth: state.db.auth,
    storage: {
      from: (bucket: string) => {
        const base = state.db.storage.from(bucket);
        return {
          ...base,
          createSignedUploadUrl: async (path: string) => ({ data: { path, token: `token-for-${path}` }, error: null }),
          download: async (path: string) => {
            const o = state.db.storageObjects.get(`${bucket}/${path}`);
            return o ? { data: new Blob([new Uint8Array(o.content)], { type: o.contentType ?? "" }), error: null } : { data: null, error: { message: "not found" } };
          },
        };
      },
    },
  };
}

vi.mock("@/lib/supabase-server", () => ({
  createAdminSupabase: () => client(),
  getAuthUser: async () => state.user,
  requireTenantUser: async () => ({ tenantId: T1, userId: state.user.id, role: state.role, supabase: client() }),
}));
vi.mock("@/lib/tenant", () => ({
  tenantHasFeature: async (_s: unknown, _t: string, key: string) => !!state.features[key],
  getTenant: async () => ({ config: {}, features: state.features }),
}));
vi.mock("@/lib/permissions", () => ({
  resolvePermissions: async () => ({ unrestricted: true, grants: new Map() }),
  canViewWorkcenter: () => true,
  canEditWorkcenter: () => state.edit,
}));
vi.mock("@/lib/changeLog", () => ({
  diffForLog: () => [],
  diffLineItems: () => [],
  logChange: async (_c: unknown, p: (typeof state.changes)[number]) => { state.changes.push(p); },
}));
vi.mock("@/lib/events/emitters", () => ({
  emitOpportunityStageChanged: async () => {}, emitOpportunityClosed: async () => {}, emitOpportunityUpdated: async () => {}, emitOpportunityCreated: async () => {},
}));
vi.mock("@/lib/tender/notify", () => ({
  dealLink: () => "https://kamco.example.com/pipeline/x",
  loadNotifyTenant: async () => ({ id: T1, slug: "kamco", name: "KAMCO", is_demo: false, config: {}, custom_domain: "kamco.example.com" }),
  memberEmails: async (_a: unknown, _t: string, ids: string[]) => ids.map((id) => ({ user_id: id, email: `${id.slice(0, 2)}@t1.test` })),
  inboxNote: async (_a: unknown, p: { mentionEmails: string[]; body: string }) => { state.notes.push(p); return true; },
  sendTenderMail: async (_a: unknown, _t: unknown, m: { to: string[]; text: string }) => { state.mails.push(m); return true; },
}));

import { NextRequest } from "next/server";
import { PATCH as dealPatch } from "@/app/api/opportunities/[id]/route";
import { POST as bidsPost } from "@/app/api/opportunities/[id]/tender/bids/route";
import { POST as sendsPost } from "@/app/api/opportunities/[id]/tender/bids/sends/route";
import { GET as workspaceGet } from "@/app/api/opportunities/[id]/technical/route";
import { PUT as setupPut } from "@/app/api/opportunities/[id]/technical/setup/route";
import { PUT as aiPut } from "@/app/api/opportunities/[id]/technical/setup/ai-reading/route";
import { POST as reqPost } from "@/app/api/opportunities/[id]/technical/requirements/route";
import { PATCH as reqPatch, DELETE as reqDelete } from "@/app/api/opportunities/[id]/technical/requirements/[rid]/route";
import { POST as actionPost } from "@/app/api/opportunities/[id]/technical/actions/route";
import { PATCH as actionPatch } from "@/app/api/opportunities/[id]/technical/actions/[aid]/route";
import { POST as assignPost } from "@/app/api/opportunities/[id]/technical/actions/assign/route";
import { POST as filePost } from "@/app/api/opportunities/[id]/technical/files/route";
import { GET as fileGet, PATCH as filePatch, DELETE as fileDelete } from "@/app/api/opportunities/[id]/technical/files/[fid]/route";
import { POST as fileComplete } from "@/app/api/opportunities/[id]/technical/files/[fid]/complete/route";
import { POST as activityPost } from "@/app/api/opportunities/[id]/technical/schedule/route";
import { PATCH as activityPatch, DELETE as activityDelete } from "@/app/api/opportunities/[id]/technical/schedule/[sid]/route";
import { POST as entryPost } from "@/app/api/opportunities/[id]/technical/register/route";
import { PATCH as entryPatch, DELETE as entryDelete } from "@/app/api/opportunities/[id]/technical/register/[eid]/route";
import { GET as submissionGet, POST as submissionPost } from "@/app/api/opportunities/[id]/technical/submission/route";
import { technicalSubmitProblem } from "./gate";
import { BID_BUCKET, BID_LIMITS } from "./types";

const req = (method: string, body?: unknown) => new NextRequest(new URL("http://internal.invalid/x"), { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id = OPP) => ({ params: Promise.resolve({ id }) });
const sub = <K extends string>(key: K, value: string, id = OPP) => ({ params: Promise.resolve({ id, [key]: value } as { id: string } & Record<K, string>) });
const as = (id: string, role: "admin" | "member" = "member") => { state.user = { id, email: `${id.slice(0, 2)}@t1.test` }; state.role = role; };
const rows = (t: string) => state.db.rows(t);
const logged = () => state.changes.flatMap((c) => c.changes ?? []);

function oppRow(id: string, over: Record<string, unknown> = {}) {
  return {
    id, tenant_id: T1, ref: `OPP-${id.slice(-1)}`, title: "Pumping station", account_id: "acc", contact_id: null, stage: "estimating", outcome: "open", loss_reason: null,
    loss_note: null, probability: 25, probability_override: null, owner_id: ME, team: [], expected_close: null, amount: 0, currency: "SAR", competitor: null, custom_data: null,
    created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z", closed_at: null, ...over,
  };
}
const tenderFor = (opportunity_id: string, tenant_id = T1) => ({
  opportunity_id, tenant_id, tender_no: `T-${opportunity_id.slice(-1)}`, issuer_name: "Client", portal: "ariba", closing_at: "2026-12-30T09:00:00.000Z", addenda_count: 0,
  decision: "go", custom_data: null, reminders_sent: [], bond_status: "held", created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z",
});

beforeEach(() => {
  state.db = new MemoryDb({
    tenants: [{ id: T1, slug: "kamco", name: "KAMCO", is_demo: false, config: {}, features: {}, custom_domain: "kamco.example.com" }],
    tenant_users: [
      { tenant_id: T1, user_id: ME, role: "member", display_name: "Sara Khan", employee_id: null },
      { tenant_id: T1, user_id: COLLEAGUE, role: "member", display_name: "Omar Ali", employee_id: "e1" },
      { tenant_id: T1, user_id: BOSS, role: "admin", display_name: "The Boss", employee_id: null },
      { tenant_id: T2, user_id: STRANGER, role: "admin", display_name: "Stranger", employee_id: null },
    ],
    employees: [
      { id: "e1", tenant_id: T1, first_name: "Omar", last_name: "Ali", department: "Safety", status: "active" },
      { id: "e9", tenant_id: T2, first_name: "Else", last_name: "Where", department: "Secret", status: "active" },
    ],
    opportunities: [oppRow(OPP), oppRow(OPP_B), oppRow(OPP_T2, { tenant_id: T2, owner_id: STRANGER })],
    opportunity_tenders: [tenderFor(OPP), tenderFor(OPP_B), tenderFor(OPP_T2, T2)],
    opportunity_lines: [{ id: uid(11), tenant_id: T1, opportunity_id: OPP, sl_no: "1", description: "Pump", uom: "Nos", qty: 2, rate: 100, discount_pct: 0, amount: 200, product_id: null, group_id: null, group_type: null, break_of: null, is_selected: true, show_on_pdf: true }],
  });
  state.features = { pipeline: true, gcc_tender: true, technical_bid: true, ai_assistant: true };
  state.touched = []; state.changes = []; state.notes = []; state.mails = [];
  state.edit = true;
  as(ME);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const choose = async (ask = "both") => expect((await setupPut(req("PUT", { ask, size: "complex" }), ctx())).status).toBe(200);
const addRequirement = async (body: Record<string, unknown>) => (await (await reqPost(req("POST", body), ctx())).json()).requirement as { id: string; title: string; status: string; owner_user_id: string | null };
const suggestion = (id: string, over: Record<string, unknown> = {}) => ({ ...DEFAULTS.tender_bid_actions, id, tenant_id: T1, opportunity_id: OPP, kind: "task", title: `Line ${id.slice(-2)}`, status: "suggested", created_via: "ai", created_at: "2026-12-01T00:00:00Z", ...over });
const PDF = Buffer.from("%PDF-1.7\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n", "latin1");

async function upload(name: string, bytes: Buffer, extra: Record<string, unknown> = {}) {
  const started = await filePost(req("POST", { name, size: bytes.length, kind: "client", ...extra }), ctx());
  const body = await started.json();
  if (started.status !== 201) return { started, body, completed: null };
  await state.db.storage.from(BID_BUCKET).upload(body.upload.path, bytes, { contentType: "application/octet-stream" });
  const completed = await fileComplete(req("POST"), sub("fid", body.file.id));
  return { started, body, completed };
}

describe("the door", () => {
  const everything = (id: string) => [
    workspaceGet(req("GET"), ctx(id)), setupPut(req("PUT", { ask: "both", size: "simple" }), ctx(id)), aiPut(req("PUT", { allow: true }), ctx(id)),
    reqPost(req("POST", { title: "x" }), ctx(id)), reqPatch(req("PATCH", { title: "y" }), sub("rid", uid(1), id)), reqDelete(req("DELETE"), sub("rid", uid(1), id)),
    actionPost(req("POST", { kind: "task", title: "x" }), ctx(id)), actionPatch(req("PATCH", { status: "done" }), sub("aid", uid(1), id)), assignPost(req("POST", { ids: [uid(1)] }), ctx(id)),
    filePost(req("POST", { name: "a.pdf", size: 10, kind: "client" }), ctx(id)), fileGet(req("GET"), sub("fid", uid(1), id)), filePatch(req("PATCH", { doc_type: "x" }), sub("fid", uid(1), id)),
    fileDelete(req("DELETE"), sub("fid", uid(1), id)), fileComplete(req("POST"), sub("fid", uid(1), id)),
    activityPost(req("POST", { name: "x", start_week: 1, weeks: 1 }), ctx(id)), activityPatch(req("PATCH", { weeks: 2 }), sub("sid", uid(1), id)), activityDelete(req("DELETE"), sub("sid", uid(1), id)),
    entryPost(req("POST", { kind: "risk", title: "x" }), ctx(id)), entryPatch(req("PATCH", { status: "done" }), sub("eid", uid(1), id)), entryDelete(req("DELETE"), sub("eid", uid(1), id)),
    submissionGet(req("GET"), ctx(id)), submissionPost(req("POST", { op: "files_checked", value: true }), ctx(id)),
  ];

  it("with the module off every route is a 404 and none of the six tables is read", async () => {
    state.features = { pipeline: true, gcc_tender: true };
    const responses = await Promise.all(everything(OPP));
    expect(responses.map((r) => r.status)).toEqual(Array(responses.length).fill(404));
    for (const t of TABLES) expect(state.touched, t).not.toContain(t);
  });

  it("another workspace's tender is a 404 on every route", async () => {
    const responses = await Promise.all(everything(OPP_T2));
    expect(responses.map((r) => r.status)).toEqual(Array(responses.length).fill(404));
    for (const t of TABLES) expect(state.touched, t).not.toContain(t);
  });

  it("a view-only person reads and changes nothing", async () => {
    state.edit = false;
    expect((await workspaceGet(req("GET"), ctx())).status).toBe(200);
    expect((await submissionGet(req("GET"), ctx())).status).toBe(200);
    expect((await reqPost(req("POST", { title: "x" }), ctx())).status).toBe(403);
    expect((await setupPut(req("PUT", { ask: "both", size: "simple" }), ctx())).status).toBe(403);
    expect(rows("tender_requirements")).toHaveLength(0);
  });

  it("while 0264 is pending: the read says so with empty lists, a write is a 503, and nothing blocks a send", async () => {
    for (const t of TABLES) state.db.missing.add(t);
    const body = await (await workspaceGet(req("GET"), ctx())).json();
    expect(body).toMatchObject({ pending: true, setup: null, requirements: [], actions: [], files: [], activities: [], register: [] });
    for (const r of await Promise.all([
      setupPut(req("PUT", { ask: "both", size: "simple" }), ctx()), reqPost(req("POST", { title: "x" }), ctx()), actionPost(req("POST", { kind: "task", title: "x" }), ctx()),
      entryPost(req("POST", { kind: "risk", title: "x" }), ctx()), filePost(req("POST", { name: "a.pdf", size: 10, kind: "client" }), ctx()),
    ])) {
      expect(r.status).toBe(503);
      expect((await r.json()).error).toMatch(/migration 0264/);
    }
    expect(await technicalSubmitProblem(client() as never, T1, OPP)).toBeNull();
  });
});

describe("the kind of bid and who may govern it", () => {
  it("saves one row for the tender from the session, whatever the body names, and logs it", async () => {
    const res = await setupPut(req("PUT", { ask: "technical", size: "complex", pass_mark: "70", tenant_id: T2, opportunity_id: OPP_T2, ai_reading: true }), ctx());
    expect((await res.json()).setup).toMatchObject({ ask: "technical", size: "complex", pass_mark: 70, ai_reading: false });
    expect(rows("tender_bid_setup")).toEqual([expect.objectContaining({ tenant_id: T1, opportunity_id: OPP, ai_reading: false })]);
    expect(logged().map((c) => c.field)).toContain("kind of bid");
    expect((await setupPut(req("PUT", { ask: "everything", size: "complex" }), ctx())).status).toBe(422);
    expect((await setupPut(req("PUT", { ask: "both", size: "simple", supervision_people: -1 }), ctx())).status).toBe(422);
  });

  it("AI reading: only the deal owner or an admin allows it, anyone who can edit stops it", async () => {
    expect((await aiPut(req("PUT", { allow: true }), ctx())).status).toBe(409); // no kind chosen yet
    await choose();
    as(COLLEAGUE);
    expect((await aiPut(req("PUT", { allow: true }), ctx())).status).toBe(403);
    as(ME);
    expect((await aiPut(req("PUT", { allow: true }), ctx())).status).toBe(200);
    expect(rows("tender_bid_setup")[0]).toMatchObject({ ai_reading: true, ai_allowed_by: ME });
    expect(rows("tender_bid_setup")[0].ai_allowed_at).toBeTruthy();
    as(COLLEAGUE);
    expect((await aiPut(req("PUT", { allow: false }), ctx())).status).toBe(200);
    expect(rows("tender_bid_setup")[0]).toMatchObject({ ai_reading: false, ai_allowed_by: null });
    as(BOSS, "admin");
    state.features.ai_assistant = false;
    expect((await aiPut(req("PUT", { allow: true }), ctx())).status).toBe(409);
  });

  it("override and technical result: owner or admin only, with who and when; nothing to override is a 409", async () => {
    await choose();
    as(COLLEAGUE);
    expect((await submissionPost(req("POST", { op: "override", reason: "Client agreed" }), ctx())).status).toBe(403);
    expect((await submissionPost(req("POST", { op: "clear_override" }), ctx())).status).toBe(403);
    expect((await submissionPost(req("POST", { op: "technical_result", result: "passed" }), ctx())).status).toBe(403);
    expect((await submissionPost(req("POST", { op: "files_checked", value: true }), ctx())).status).toBe(200);
    as(BOSS, "admin");
    expect((await submissionPost(req("POST", { op: "override", reason: "" }), ctx())).status).toBe(422);
    const over = await (await submissionPost(req("POST", { op: "override", reason: "Client agreed" }), ctx())).json();
    expect(over.check).toMatchObject({ overridden: true, blocked: false });
    expect(rows("tender_bid_setup")[0]).toMatchObject({ override_by: BOSS, override_reason: "Client agreed" });
    await submissionPost(req("POST", { op: "clear_override" }), ctx());
    expect((await submissionPost(req("POST", { op: "technical_result", result: "passed" }), ctx())).status).toBe(200);
    expect(rows("tender_bid_setup")[0].technical_result_at).toBeTruthy();
    const r = await addRequirement({ title: "Method", status: "ready" });
    expect(r.status).toBe("ready");
    expect((await submissionPost(req("POST", { op: "override", reason: "x" }), ctx())).status).toBe(409);
  });
});

describe("requirements, ids from a body, and limits", () => {
  it("adds, changes and removes one, and logs each", async () => {
    const r = await addRequirement({ title: " Safety plan ", points: 15, mandatory: true, owner_user_id: COLLEAGUE, tenant_id: T2, opportunity_id: OPP_T2, created_by: STRANGER });
    expect(rows("tender_requirements")[0]).toMatchObject({ tenant_id: T1, opportunity_id: OPP, created_by: ME, title: "Safety plan", points: 15 });
    expect((await reqPatch(req("PATCH", { status: "ready" }), sub("rid", r.id))).status).toBe(200);
    expect(logged()).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'requirement "Safety plan" status', from: "Not started", to: "Ready" })]));
    expect((await reqDelete(req("DELETE"), sub("rid", r.id))).status).toBe(200);
    expect(rows("tender_requirements")).toHaveLength(0);
    expect(state.changes.every((c) => c.objectType === "opportunity_tenders" && c.objectId === OPP)).toBe(true);
  });

  it("refuses an owner from another workspace and a source document of another deal", async () => {
    rows("tender_bid_files").push({ ...DEFAULTS.tender_bid_files, id: uid(50), tenant_id: T1, opportunity_id: OPP_B, name: "other.pdf", state: "not_read" });
    expect((await reqPost(req("POST", { title: "x", owner_user_id: STRANGER }), ctx())).status).toBe(422);
    expect((await reqPost(req("POST", { title: "x", source_file_id: uid(50) }), ctx())).status).toBe(404);
    expect((await actionPost(req("POST", { kind: "task", title: "x", owner_user_id: STRANGER }), ctx())).status).toBe(422);
    expect((await entryPost(req("POST", { kind: "risk", title: "x", owner_user_id: STRANGER }), ctx())).status).toBe(422);
    expect(rows("tender_requirements")).toHaveLength(0);
    expect(rows("tender_bid_actions")).toHaveLength(0);
    expect(rows("tender_bid_register")).toHaveLength(0);
  });

  it("a row of another deal or another workspace cannot be changed or removed through this one", async () => {
    rows("tender_requirements").push(
      { ...DEFAULTS.tender_requirements, id: uid(60), tenant_id: T1, opportunity_id: OPP_B, title: "Other deal", points: 1 },
      { ...DEFAULTS.tender_requirements, id: uid(61), tenant_id: T2, opportunity_id: OPP, title: "Other workspace", points: 1 },
    );
    rows("tender_schedule_activities").push({ ...DEFAULTS.tender_schedule_activities, id: uid(62), tenant_id: T1, opportunity_id: OPP_B, name: "Other", start_week: 1, weeks: 1 });
    rows("tender_bid_register").push({ ...DEFAULTS.tender_bid_register, id: uid(63), tenant_id: T2, opportunity_id: OPP_T2, kind: "risk", title: "Theirs", amount: 9 });
    for (const id of [uid(60), uid(61), "not-an-id"]) {
      expect((await reqPatch(req("PATCH", { title: "mine now" }), sub("rid", id))).status).toBe(404);
      expect((await reqDelete(req("DELETE"), sub("rid", id))).status).toBe(404);
    }
    expect((await activityDelete(req("DELETE"), sub("sid", uid(62)))).status).toBe(404);
    expect((await entryPatch(req("PATCH", { amount: 1 }), sub("eid", uid(63)))).status).toBe(404);
    expect(rows("tender_requirements").map((r) => r.title)).toEqual(["Other deal", "Other workspace"]);
    expect(rows("tender_bid_register")[0].amount).toBe(9);
    const workspace = await (await workspaceGet(req("GET"), ctx())).json();
    expect(workspace).toMatchObject({ requirements: [], activities: [], register: [] });
    expect(workspace.people.map((p: { name: string }) => p.name)).toEqual(["Omar Ali", "Sara Khan", "The Boss"]);
    expect(workspace.departments).toEqual(["Safety"]);
  });

  it("holds the per-tender limit and the lengths and ranges of the table", async () => {
    for (let i = 0; i < BID_LIMITS.requirements; i++) rows("tender_requirements").push({ ...DEFAULTS.tender_requirements, id: uid(1000 + i), tenant_id: T1, opportunity_id: OPP, title: "x" });
    const over = await reqPost(req("POST", { title: "one more" }), ctx());
    expect(over.status).toBe(409);
    expect((await over.json()).error).toContain(String(BID_LIMITS.requirements));
    for (const bad of [{ title: "" }, { title: "x".repeat(201) }, { title: "x", points: 1001 }, { title: "x", status: "done" }, { title: "x", due_date: "2026-02-30" }, null]) {
      expect((await reqPost(req("POST", bad), ctx())).status, JSON.stringify(bad)).toBe(422);
    }
    expect((await activityPost(req("POST", { name: "x", start_week: 0, weeks: 1 }), ctx())).status).toBe(422);
    expect((await activityPost(req("POST", { name: "x", start_week: 1 }), ctx())).status).toBe(422);
  });
});

describe("the breakdown", () => {
  it("assigning accepts what waits: a requirement is created, other kinds open, the decided are left alone, each person is told once", async () => {
    rows("tender_bid_actions").push(
      suggestion(uid(71), { kind: "requirement", title: "HSE plan", department: "Safety", points: 15, mandatory: true }),
      suggestion(uid(72), { title: "Visit the site", department: "Safety" }),
      suggestion(uid(73), { title: "Check the bond" }),
      suggestion(uid(74), { title: "Already refused", status: "dismissed" }),
    );
    const res = await assignPost(req("POST", { ids: [uid(71), uid(72), uid(73), uid(74)], owners: { [uid(73)]: ME } }), ctx());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.actions.map((a: { status: string; owner_user_id: string }) => [a.status, a.owner_user_id])).toEqual([["done", COLLEAGUE], ["open", COLLEAGUE], ["open", ME]]);
    expect(body.requirements).toEqual([expect.objectContaining({ title: "HSE plan", points: 15, mandatory: true, owner_user_id: COLLEAGUE, status: "todo" })]);
    expect(rows("tender_bid_actions").find((a) => a.id === uid(71))!.requirement_id).toBe(body.requirements[0].id);
    expect(rows("tender_bid_actions").find((a) => a.id === uid(74))!.status).toBe("dismissed");
    // One person besides the caller: one note and one e-mail, however many items.
    expect(body.notified).toBe(1);
    expect(state.notes).toHaveLength(1);
    expect(state.mails).toHaveLength(1);
    expect(state.mails[0].text).toContain("HSE plan");
    const again = await (await assignPost(req("POST", { ids: [uid(71), uid(72)] }), ctx())).json();
    expect(again).toMatchObject({ actions: [], requirements: [], notified: 0 });
    expect(rows("tender_requirements")).toHaveLength(1);
  });

  it("refuses an item of another deal or an owner of another workspace, and changes nothing", async () => {
    rows("tender_bid_actions").push(suggestion(uid(75)), suggestion(uid(76), { opportunity_id: OPP_B }));
    expect((await assignPost(req("POST", { ids: [uid(75), uid(76)] }), ctx())).status).toBe(404);
    expect((await assignPost(req("POST", { ids: [uid(75)], owners: { [uid(75)]: STRANGER } }), ctx())).status).toBe(422);
    expect(rows("tender_bid_actions").map((a) => a.status)).toEqual(["suggested", "suggested"]);
    expect(state.mails).toHaveLength(0);
  });

  it("accepting a suggested requirement by hand makes it once; a line never goes back to suggested", async () => {
    rows("tender_bid_actions").push(suggestion(uid(77), { kind: "requirement", title: "Quality plan" }));
    expect((await actionPatch(req("PATCH", { status: "suggested" }), sub("aid", uid(77)))).status).toBe(422);
    const accepted = await (await actionPatch(req("PATCH", { status: "open" }), sub("aid", uid(77)))).json();
    expect(accepted.action.status).toBe("done");
    expect(accepted.action.requirement_id).toBeTruthy();
    await actionPatch(req("PATCH", { status: "open" }), sub("aid", uid(77)));
    expect(rows("tender_requirements")).toHaveLength(1);
    expect(rows("tender_bid_actions")[0]).toMatchObject({ decided_by: ME });
  });
});

describe("the internal allowance", () => {
  it("is in the history only under register_amount, never in another field or value", async () => {
    const entry = (await (await entryPost(req("POST", { kind: "risk", title: "Dewatering", amount: 65000, cover: "Allow 65000 in the estimate" }), ctx())).json()).entry;
    await entryPatch(req("PATCH", { amount: 71234, status: "doing", cover: "Now 71234" }), sub("eid", entry.id));
    await entryDelete(req("DELETE"), sub("eid", entry.id));
    const amounts = logged().filter((c) => c.field === "register_amount");
    expect(amounts.map((c) => [c.from, c.to])).toEqual([[null, "65000 (Dewatering)"], ["65000 (Dewatering)", "71234 (Dewatering)"], ["71234 (Dewatering)", null]]);
    const rest = JSON.stringify(logged().filter((c) => c.field !== "register_amount"));
    expect(rest).not.toMatch(/65000|71234/);
  });
});

describe("files", () => {
  it("the server picks the path, checks what arrived, and serves it by a short link", async () => {
    const { body, completed } = await upload("../../Scope of work.PDF", PDF, { path: "x", storage_path: "t2/evil.pdf" });
    expect(body.upload.path).toMatch(new RegExp(`^${T1}/${OPP}/[0-9a-f-]{36}\\.pdf$`));
    expect(completed!.status).toBe(200);
    const file = (await completed!.json()).file;
    expect(file).toMatchObject({ state: "not_read", size_bytes: PDF.length, mime: "application/pdf" });
    expect(state.db.storageObjects.get(`${BID_BUCKET}/${body.upload.path}`)!.contentType).toBe("application/pdf");
    const link = await fileGet(req("GET"), sub("fid", file.id));
    expect(link.status).toBe(303);
    expect(link.headers.get("location")).toContain("?t=60");
    expect(link.headers.get("location")).not.toContain("download=");
    // Asking again for a settled file changes nothing.
    expect((await (await fileComplete(req("POST"), sub("fid", file.id))).json()).file.state).toBe("not_read");

    const twin = await upload("Copy.pdf", PDF);
    expect((await twin.completed!.json()).file.state).toBe("duplicate");

    expect((await fileDelete(req("DELETE"), sub("fid", file.id))).status).toBe(200);
    expect(state.db.objectsIn(BID_BUCKET)).not.toContain(body.upload.path);
    // The copy takes the place of the removed original, so the content can still be read.
    expect(rows("tender_bid_files")).toEqual([expect.objectContaining({ name: "Copy.pdf", state: "not_read", state_note: null })]);
  });

  it("refuses what is not allowed, and removes a file that is not what its name says", async () => {
    for (const name of ["a.zip", "a.html", "a.svg", "a.exe", "noext"]) expect((await filePost(req("POST", { name, size: 10, kind: "client" }), ctx())).status, name).toBe(422);
    expect((await filePost(req("POST", { name: "a.pdf", size: BID_LIMITS.fileBytes + 1, kind: "client" }), ctx())).status).toBe(422);
    const fake = await upload("fake.pdf", Buffer.from("<html><script>alert(1)</script></html>"));
    expect(fake.completed!.status).toBe(422);
    expect(rows("tender_bid_files")).toHaveLength(0);
    expect(state.db.objectsIn(BID_BUCKET)).toEqual([]);
  });

  it("a drawing is listed and downloads; a file whose bytes never arrived is not complete", async () => {
    const drawing = await upload("plan.dwg", Buffer.from("AC1032\u0000\u0000 drawing bytes", "latin1"));
    const file = (await drawing.completed!.json()).file;
    expect(file.state).toBe("listed");
    expect((await fileGet(req("GET"), sub("fid", file.id))).headers.get("location")).toContain("download=plan.dwg");
    const started = await (await filePost(req("POST", { name: "late.pdf", size: 10, kind: "client" }), ctx())).json();
    expect((await fileComplete(req("POST"), sub("fid", started.file.id))).status).toBe(409);
    expect((await fileGet(req("GET"), sub("fid", started.file.id))).status).toBe(404);
  });

  it("never links, changes or removes a file of another deal, or one whose path is not under this deal", async () => {
    rows("tender_bid_files").push(
      { ...DEFAULTS.tender_bid_files, id: uid(80), tenant_id: T1, opportunity_id: OPP_B, name: "b.pdf", state: "not_read", storage_path: `${T1}/${OPP_B}/b.pdf` },
      { ...DEFAULTS.tender_bid_files, id: uid(81), tenant_id: T1, opportunity_id: OPP, name: "c.pdf", state: "not_read", storage_path: `${T2}/${OPP_T2}/c.pdf` },
    );
    await state.db.storage.from(BID_BUCKET).upload(`${T1}/${OPP_B}/b.pdf`, PDF);
    await state.db.storage.from(BID_BUCKET).upload(`${T2}/${OPP_T2}/c.pdf`, PDF);
    expect((await fileGet(req("GET"), sub("fid", uid(80)))).status).toBe(404);
    expect((await fileDelete(req("DELETE"), sub("fid", uid(80)))).status).toBe(404);
    expect((await filePatch(req("PATCH", { doc_type: "x" }), sub("fid", uid(80)))).status).toBe(404);
    expect((await fileGet(req("GET"), sub("fid", uid(81)))).status).toBe(404);
    await fileDelete(req("DELETE"), sub("fid", uid(81)));
    expect(state.db.objectsIn(BID_BUCKET).sort()).toEqual([`${T1}/${OPP_B}/b.pdf`, `${T2}/${OPP_T2}/c.pdf`].sort());
  });
});

describe("the stored type of a file", () => {
  it("is what the content is, not what the upload declared, also for a file that only downloads", async () => {
    const started = await (await filePost(req("POST", { name: "notes.txt", size: 12, kind: "client" }), ctx())).json();
    const key = `${BID_BUCKET}/${started.upload.path}`;
    await state.db.storage.from(BID_BUCKET).upload(started.upload.path, Buffer.from("plain words."), { contentType: "image/svg+xml" });
    expect((await fileComplete(req("POST"), sub("fid", started.file.id))).status).toBe(200);
    expect(state.db.storageObjects.get(key)!.contentType).toBe("text/plain");
  });
});

describe("the block on sending", () => {
  const submit = () => bidsPost(req("POST", {}), ctx());
  const send = () => sendsPost(req("POST", { channel: "portal", document: "priced_boq" }), ctx());
  const markSubmitted = () => dealPatch(req("PATCH", { stage: "submitted", outcome: "open" }), ctx());
  const stage = () => rows("opportunities").find((o) => o.id === OPP)!.stage;

  it("a technical bid with a mandatory item open stops a bid version, a send and the move to Submitted with 409", async () => {
    await choose();
    await addRequirement({ title: "Safety plan", mandatory: true });
    for (const call of [submit, send, markSubmitted]) {
      const res = await call();
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatch(/^The technical bid is not ready: 1 mandatory requirement not ready/);
    }
    expect(rows("tender_bid_versions")).toHaveLength(0);
    expect(rows("tender_bid_sends")).toHaveLength(0);
    expect(stage()).toBe("estimating");
  });

  it("goes once the item is ready", async () => {
    await choose();
    const r = await addRequirement({ title: "Safety plan", mandatory: true });
    await reqPatch(req("PATCH", { status: "ready" }), sub("rid", r.id));
    expect((await submit()).status).toBe(201);
    expect(stage()).toBe("submitted");
    expect((await send()).status).toBe(201);
  });

  it("a technical-only bid goes without priced lines and records no money, even when the deal has lines", async () => {
    await choose("technical");
    const r = await addRequirement({ title: "Method statement" });
    await reqPatch(req("PATCH", { status: "ready" }), sub("rid", r.id));
    const res = await submit();
    expect(res.status).toBe(201);
    expect(rows("tender_bid_versions")).toMatchObject([{ total: 0, line_count: 0, lines: [] }]);
    expect(stage()).toBe("submitted");
  });

  it("a technical and commercial bid still needs its lines", async () => {
    await choose("both");
    state.db.rows("opportunity_lines").length = 0;
    const res = await submit();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/Add lines/);
  });

  it("goes with an override recorded", async () => {
    await choose();
    await submissionPost(req("POST", { op: "override", reason: "Client accepts a late plan" }), ctx());
    expect((await submit()).status).toBe(201);
  });

  it("a commercial-only tender, a tender nobody set up, and a workspace without the module send as before", async () => {
    expect(await technicalSubmitProblem(client() as never, T1, OPP)).toBeNull();
    await choose("commercial");
    expect(await technicalSubmitProblem(client() as never, T1, OPP)).toBeNull();
    await choose("both");
    state.features = { pipeline: true, gcc_tender: true };
    state.touched = [];
    expect((await submit()).status).toBe(201);
    expect((await send()).status).toBe(201);
    for (const t of TABLES) expect(state.touched, t).not.toContain(t);
  });

  it("a kind of bid that cannot be read does not open the door either", async () => {
    await choose();
    const chain: Record<string, unknown> = { maybeSingle: async () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }) };
    chain.select = chain.eq = () => chain;
    expect(await technicalSubmitProblem({ from: () => chain } as never, T1, OPP)).toBe("The technical bid could not be checked. Try again.");
  });

  it("a check that cannot be read does not open the door", async () => {
    await choose();
    state.db.missingColumns.tender_requirements = new Set(["mandatory"]);
    expect(await technicalSubmitProblem(client() as never, T1, OPP)).toBe("The technical bid could not be checked. Try again.");
  });
});
