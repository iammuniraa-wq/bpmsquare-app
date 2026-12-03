import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { MemoryDb, type Row } from "@/lib/inbox/testing/memoryDb";

// The four technical-bid objects on Data Workbench, through the real routes and the real writers of the screens: the gate (module, tender
// edition, Pipeline rights), the tender looked up in this workspace only, the kind of bid, owners by e-mail, no mail from a file, Update by
// Record ID only, the internal allowance, the round trip and a pending migration.

const state = vi.hoisted(() => ({
  db: null as unknown as MemoryDb,
  canView: true,
  canEdit: true,
  touched: [] as string[],
  changes: [] as { objectId: string; changes?: { field: string; from: unknown; to: unknown }[] }[],
  told: 0,
}));

const T1 = "t1";
const TABLES = ["tender_requirements", "tender_bid_actions", "tender_schedule_activities", "tender_bid_register"] as const;
const U = (n: number) => `00000000-0000-4000-9000-${n.toString(16).padStart(12, "0")}`;
const ME = U(1), OMAR = U(2), STRANGER = U(3), GONE = U(4);
const O1 = U(11), O2 = U(12), SIMPLE = U(13), COMMERCIAL = U(14), UNCHOSEN = U(15), PLAIN = U(16), FOREIGN = U(19);
const R = { a: U(101), b: U(102), foreign: U(103), hidden: U(104) };
const A = { task: U(201), suggested: U(202) };
const S = { a: U(301) };
const E = { risk: U(401), review: U(402) };

// The column defaults of migration 0264, which the in-memory database does not know.
const DEFAULTS: Record<string, Row> = {
  tender_requirements: { points: 0, mandatory: false, department: null, owner_user_id: null, due_date: null, status: "todo", answer_note: null, source_file_id: null, source_ref: null, source_page: null },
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
  };
}

const featuresNow = () => state.db.rows("tenants")[0].features as Record<string, boolean>;

vi.mock("@/lib/supabase-server", () => ({
  createAdminSupabase: () => client(),
  getAuthUser: async () => ({ id: ME, email: "me@t1.test" }),
  requireTenantUser: async () => ({ tenantId: T1, userId: ME, role: "member", supabase: client() }),
}));
vi.mock("@/lib/tenant", () => ({
  tenantHasFeature: async (_s: unknown, _t: string, key: string) => featuresNow()[key] === true,
  getTenant: async () => ({ config: {}, features: featuresNow() }),
}));
vi.mock("@/lib/permissions", () => ({
  resolvePermissions: async () => ({ unrestricted: false, grants: new Map() }),
  canViewWorkcenter: () => state.canView,
  canEditWorkcenter: () => state.canEdit,
}));
vi.mock("@/lib/changeLog", () => ({
  diffForLog: () => [],
  diffLineItems: () => [],
  logChange: async (_c: unknown, p: (typeof state.changes)[number]) => { state.changes.push(p); },
  logChangeBatch: async () => {},
}));
vi.mock("@/lib/tender/notify", async () => {
  const real = await vi.importActual<typeof import("@/lib/tender/notify")>("@/lib/tender/notify");
  return { ...real, inboxNote: async () => { state.told += 1; return true; }, sendTenderMail: async () => { state.told += 1; return true; } };
});

type Handler = (r: never) => Promise<Response>;
const route = async (mode: string, id: string) => ((await import(`../../app/api/${mode}/${id}/route.ts`)) as { POST: Handler }).POST;
const handlers: Record<string, Handler> = {};
for (const mode of ["import", "export", "update"]) for (const id of TABLES) handlers[`${mode}/${id}`] = await route(mode, id);

const { REGISTRY_OBJECT_TYPE } = await import("./registrySchema");
const { DW_CATALOG, ownedObjectIds } = await import("./catalog");
const { featureForObject } = await import("@/lib/objectFeatureMap");
const { TENDER_TECHNICAL_SPECS, TENDER_TECHNICAL_IDS, TENDER_TECHNICAL_UPDATE_KEYS } = await import("./tenderTechnicalSchema");
const { buildExportCsv } = await import("./template");

const root = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const deal = (id: string, ref: string, over: Row = {}): Row => ({
  id, tenant_id: T1, ref, title: `Deal ${ref}`, stage: "estimating", outcome: "open", owner_id: ME, team: [], currency: "SAR", ...over,
});
const tender = (id: string, no: string, over: Row = {}): Row => ({ opportunity_id: id, tenant_id: T1, tender_no: no, issuer_name: "Client", portal: "email", addenda_count: 0, ...over });
const setup = (opportunity_id: string, ask: string, size: string, over: Row = {}): Row => ({
  opportunity_id, tenant_id: T1, ask, size, pass_mark: null, supervision_people: 0, ai_reading: false, technical_result: "pending", ...over,
});
const requirement = (id: string, opportunity_id: string, title: string, over: Row = {}): Row => ({
  ...DEFAULTS.tender_requirements, id, tenant_id: T1, opportunity_id, title, sort_order: 0, created_at: "2026-12-01T00:00:00Z", ...over,
});

function seed() {
  state.db = new MemoryDb({
    tenants: [{ id: T1, slug: "kamco", config: {}, features: { data_workbench: true, pipeline: true, gcc_tender: true, technical_bid: true } }],
    tenant_users: [{ tenant_id: T1, user_id: ME }, { tenant_id: T1, user_id: OMAR }, { tenant_id: "t2", user_id: STRANGER }],
    opportunities: [
      deal(O1, "OPP-0001"), deal(O2, "OPP-0002", { outcome: "lost" }), deal(SIMPLE, "OPP-0003"), deal(COMMERCIAL, "OPP-0004"), deal(UNCHOSEN, "OPP-0005"), deal(PLAIN, "OPP-0006"),
      deal(FOREIGN, "OPP-0099", { tenant_id: "t2" }),
    ],
    opportunity_tenders: [tender(O1, "T-1"), tender(O2, "T-2"), tender(SIMPLE, "T-3"), tender(COMMERCIAL, "T-4"), tender(UNCHOSEN, "T-5"), tender(FOREIGN, "T-99", { tenant_id: "t2" })],
    tender_bid_setup: [setup(O1, "both", "complex"), setup(O2, "technical", "complex"), setup(SIMPLE, "technical", "simple"), setup(COMMERCIAL, "commercial", "complex"), setup(FOREIGN, "both", "complex", { tenant_id: "t2" })],
    tender_requirements: [
      requirement(R.a, O1, "Method statement", { points: 20, mandatory: true, owner_user_id: OMAR, due_date: "2026-12-20", answer_note: "- crane\n- rigging" }),
      requirement(R.b, O1, "=HYPERLINK(1)", { sort_order: 1, owner_user_id: GONE }),
      requirement(R.foreign, FOREIGN, "Other workspace secret", { tenant_id: "t2" }),
      requirement(R.hidden, COMMERCIAL, "Hidden on a commercial bid"),
    ],
    tender_bid_actions: [
      { ...DEFAULTS.tender_bid_actions, id: A.task, tenant_id: T1, opportunity_id: O1, kind: "task", title: "Get accounts", created_at: "2026-12-01T00:00:00Z" },
      { ...DEFAULTS.tender_bid_actions, id: A.suggested, tenant_id: T1, opportunity_id: O1, kind: "requirement", title: "Safety plan", status: "suggested", points: 10, mandatory: true, created_via: "ai", created_at: "2026-12-02T00:00:00Z" },
    ],
    tender_schedule_activities: [{ ...DEFAULTS.tender_schedule_activities, id: S.a, tenant_id: T1, opportunity_id: O1, name: "Erection", start_week: 3, weeks: 8, people: 14, man_hours: "4480", source: "costing", sort_order: 0 }],
    tender_bid_register: [
      { ...DEFAULTS.tender_bid_register, id: E.risk, tenant_id: T1, opportunity_id: O1, kind: "risk", title: "Ground water", amount: "5000", likelihood: "medium", impact: "high", sort_order: 0 },
      { ...DEFAULTS.tender_bid_register, id: E.review, tenant_id: T1, opportunity_id: O1, kind: "review", title: "Safety review", sort_order: 0 },
    ],
  });
  state.db.users.set(ME, { email: "me@t1.test" });
  state.db.users.set(OMAR, { email: "Omar@t1.test" });
  state.db.users.set(STRANGER, { email: "far@t2.test" });
}

beforeEach(() => {
  seed();
  state.canView = true;
  state.canEdit = true;
  state.touched = [];
  state.changes = [];
  state.told = 0;
});

const send = (key: string, body: unknown) => handlers[key](new Request("http://x", { method: "POST", body: JSON.stringify(body) }) as never);
const rowsOf = (values: Record<string, string>[]) => ({ fileName: "x.csv", rows: values.map((v, i) => ({ rowNum: i + 2, values: v })) });
const json = async (key: string, body: unknown) => (await send(key, body)).json();
const imp = (id: string, values: Record<string, string>[]) => json(`import/${id}`, rowsOf(values));
const upd = (id: string, values: Record<string, string>[]) => json(`update/${id}`, rowsOf(values));
const exp = async (id: string) => (await json(`export/${id}`, {})).rows as Record<string, string>[];
const table = (t: string) => state.db.rows(t);
const on = (t: string, opp: string) => table(t).filter((r) => r.opportunity_id === opp && r.tenant_id === T1);
const reasons = (j: { outcomes: { reason?: string }[] }) => j.outcomes.map((o) => o.reason);
const logged = () => state.changes.flatMap((c) => c.changes ?? []);
const T = (over: Record<string, string>) => ({ tender_ref: "OPP-0001", ...over });

describe("the objects", () => {
  it("are static specs in the catalog (Sales, under Deals) with all three modes, owned by technical_bid", () => {
    expect([...TENDER_TECHNICAL_IDS]).toEqual([...TABLES]);
    for (const id of TENDER_TECHNICAL_IDS) {
      expect(REGISTRY_OBJECT_TYPE[id], id).toBeNull();
      expect(DW_CATALOG[id].modes, id).toEqual(["import", "export", "update"]);
      expect(featureForObject(id), id).toBe("technical_bid");
      const spec = TENDER_TECHNICAL_SPECS[id];
      expect(spec.fields[0]).toMatchObject({ key: "tender_ref", type: "ref", required: true });
      const settable = new Set(spec.fields.filter((f) => !f.exportOnly && f.type !== "ref").map((f) => f.key));
      for (const k of TENDER_TECHNICAL_UPDATE_KEYS[id]) expect(settable.has(k), `${id}.${k}`).toBe(true);
    }
  });

  it("only the internal review has an amount, and none can set a source file, a sort order or a person's user id", () => {
    for (const id of TENDER_TECHNICAL_IDS) {
      const keys = TENDER_TECHNICAL_SPECS[id].fields.map((f) => f.key);
      expect(keys.includes("amount"), id).toBe(id === "tender_bid_register");
      for (const k of keys) expect(k, id).not.toMatch(/user_id|source_file|sort_order|tenant|requirement_id/);
    }
  });

  it("are offered only with the module, the tender edition and the Pipeline", () => {
    const all = { technical_bid: true, gcc_tender: true, pipeline: true };
    expect(ownedObjectIds(all, featureForObject)).toEqual(expect.arrayContaining([...TABLES]));
    for (const off of Object.keys(all)) {
      const owned = ownedObjectIds({ ...all, [off]: false }, featureForObject);
      for (const id of TABLES) expect(owned, `${id} without ${off}`).not.toContain(id);
    }
  });

  it("the page builds them, hides them while 0264 is pending and does not name them while they are off", () => {
    const page = read("src/app/(app)/data-workbench/page.tsx");
    expect(page).toContain("...TENDER_TECHNICAL_SPECS");
    expect(page).toMatch(/from\("tender_bid_setup"\)\.select\("opportunity_id"\)\.eq\("tenant_id", tenantId\)\.limit\(1\)/);
    expect(page).toContain("!owned.has(id) && !isTechnicalBid(id)");
  });

  it.each(TABLES.flatMap((id) => ["import", "export", "update"].map((m) => [m, id])))("%s/%s resolves the workspace from the session, then the module, then the tender gate", (mode, id) => {
    const src = read(`src/app/api/${mode}/${id}/route.ts`);
    expect(src.indexOf("requireTenantUser()")).toBeGreaterThan(-1);
    expect(src.indexOf("requireTenantUser()")).toBeLessThan(src.indexOf(`assertObjectFeature(tenantId, "${id}")`));
    expect(src.indexOf("assertObjectFeature(tenantId")).toBeLessThan(src.indexOf("technicalDwGate(supabase"));
    expect(src).toContain(`"${mode === "export" ? "view" : "edit"}"`);
    expect(src).toContain(`${mode}Technical("${id}", tenantId,`);
  });

  it("every query of the shared helper names the workspace, and it writes through the screens' functions only", () => {
    const src = read("src/lib/import/tenderTechnicalServer.ts");
    const queries = [...src.matchAll(/\.from\([^;]*?;\n/g)];
    expect(queries.length).toBeGreaterThan(1);
    for (const m of queries) expect(m[0]).toMatch(/tenant_id/);
    for (const m of src.matchAll(/fetchAllRows<[^\n]*?>\(([^)\n]*)\)/g)) expect(m[1]).toContain("tenantId");
    expect(src).not.toMatch(/\.(insert|update|upsert|delete)\(\{/);
    expect(src).not.toMatch(/assignActions\(|sendTenderMail\(|inboxNote\(/);
  });
});

describe("the gate", () => {
  const keys = TABLES.flatMap((id) => ["import", "export", "update"].map((m) => `${m}/${id}`));
  const body = rowsOf([T({ id: R.a, title: "x", name: "x", kind: "task" })]);

  it.each(["technical_bid", "gcc_tender", "pipeline"])("every route is a 404 with %s off, and no table of the technical bid is read", async (flag) => {
    featuresNow()[flag] = false;
    for (const key of keys) expect((await send(key, body)).status, key).toBe(404);
    for (const t of [...TABLES, "tender_bid_setup"]) expect(state.touched, t).not.toContain(t);
  });

  it("a view-only person exports and cannot import or update; without the view nothing is answered", async () => {
    state.canEdit = false;
    for (const key of keys) expect((await send(key, body)).status, key).toBe(key.startsWith("export/") ? 200 : 403);
    state.canView = false;
    for (const key of keys) expect((await send(key, body)).status, key).toBe(403);
    expect(table("tender_requirements")).toHaveLength(4);
  });

  it("no rows is a 400", async () => {
    expect((await send("import/tender_requirements", {})).status).toBe(400);
    expect((await send("update/tender_requirements", { rows: [] })).status).toBe(400);
  });
});

describe("Import", () => {
  it("adds requirements to a tender named by Deal ID or tender number, owner by e-mail, and tells nobody", async () => {
    const j = await imp("tender_requirements", [
      T({ title: "HSE plan", points: "15", mandatory: "yes", owner_email: "omar@T1.test", due_date: "20/12/2026", status: "doing", department: "Safety" }),
      { tender_ref: "t-3", title: "Company profile" },
    ]);
    expect(j).toMatchObject({ inserted: 2, failed: 0, skipped: 0 });
    expect(on("tender_requirements", O1).find((r) => r.title === "HSE plan")).toMatchObject({
      points: 15, mandatory: true, owner_user_id: OMAR, due_date: "2026-12-20", status: "doing", department: "Safety", created_by: ME,
    });
    expect(on("tender_requirements", SIMPLE).map((r) => r.title)).toEqual(["Company profile"]);
    expect(logged().filter((c) => c.field === "requirement added")).toHaveLength(2);
    expect(state.told).toBe(0);
  });

  it("loading the same file twice adds nothing the second time", async () => {
    const file = [T({ title: "HSE plan" }), T({ title: "hse  PLAN" })];
    expect(await imp("tender_requirements", file)).toMatchObject({ inserted: 1, skipped: 1 });
    expect(await imp("tender_requirements", file)).toMatchObject({ inserted: 0, skipped: 2 });
    expect(await imp("tender_requirements", [T({ title: "Method statement" })])).toMatchObject({ skipped: 1 });
  });

  it("says why: a commercial bid, no kind chosen, not a tender, another workspace, a stranger as owner, a bad value", async () => {
    const before = table("tender_requirements").length;
    const j = await imp("tender_requirements", [
      { tender_ref: "OPP-0004", title: "x" }, { tender_ref: "OPP-0005", title: "x" }, { tender_ref: "OPP-0006", title: "x" }, { tender_ref: "OPP-0099", title: "x" }, { title: "x" },
      T({ title: "x", owner_email: "far@t2.test" }), T({ title: "x", points: "many" }), T({ title: "x", due_date: "31/02/2026" }), T({ title: "" }),
    ]);
    expect(j).toMatchObject({ inserted: 0, failed: 9 });
    const why = reasons(j);
    expect(why[0]).toMatch(/commercial bid only/);
    expect(why[1]).toMatch(/Nobody has chosen the kind of bid/);
    expect(why[2]).toBe('"OPP-0006" is not a tender');
    expect(why[3]).toMatch(/was not found/);
    expect(why[4]).toMatch(/Tender is required/);
    expect(why[5]).toBe("No user of this workspace has the email far@t2.test");
    expect(why[6]).toBe("Points must be a number");
    expect(why[7]).toMatch(/date/);
    expect(why[8]).toBe("The title is required");
    expect(table("tender_requirements")).toHaveLength(before);
  });

  it("bid actions need a complex bid, are open, and are never requirements", async () => {
    const j = await imp("tender_bid_actions", [
      T({ kind: "task", title: "Visit the site", status: "done" }), T({ kind: "requirement", title: "Scored" }), T({ kind: "task", title: "Get accounts" }), { tender_ref: "OPP-0003", kind: "task", title: "x" },
    ]);
    expect(j).toMatchObject({ inserted: 1, skipped: 1, failed: 2 });
    expect(on("tender_bid_actions", O1).find((r) => r.title === "Visit the site")).toMatchObject({ status: "open", created_via: "person" });
    expect(j.outcomes[1].reason).toMatch(/Add a requirement with Tender requirements/);
    expect(j.outcomes[3].reason).toBe("Bid breakdown is only on a complex bid");
    expect(state.told).toBe(0);
  });

  it("schedule rows are marked as imported and held to the screen's limits", async () => {
    const j = await imp("tender_schedule_activities", [
      T({ name: "Mobilisation", start_week: "1", weeks: "2", people: "6", man_hours: "480", source: "costing" }), T({ name: "Bad", start_week: "0", weeks: "1" }),
      T({ name: "Erection", start_week: "3", weeks: "8" }), { tender_ref: "OPP-0003", name: "x", start_week: "1", weeks: "1" },
    ]);
    expect(j).toMatchObject({ inserted: 1, skipped: 1, failed: 2 });
    expect(on("tender_schedule_activities", O1).find((r) => r.name === "Mobilisation")).toMatchObject({ source: "import", man_hours: 480 });
    expect(j.outcomes[1].reason).toBe("The start week must be between 1 and 520");
    expect(j.outcomes[3].reason).toBe("Schedule and resources is only on a complex bid");
  });

  it("an internal review entry keeps its allowance, logged only as register_amount", async () => {
    const j = await imp("tender_bid_register", [T({ kind: "deviation", title: "Vendor pumps", amount: "SAR 7,500", cover: "Allowance" }), { tender_ref: "OPP-0004", kind: "risk", title: "x" }]);
    expect(j).toMatchObject({ inserted: 1, failed: 1 });
    expect(on("tender_bid_register", O1).find((r) => r.title === "Vendor pumps")).toMatchObject({ amount: 7500 });
    for (const c of logged()) if (String(c.from).includes("7500") || String(c.to).includes("7500")) expect(c.field).toBe("register_amount");
    expect(j.outcomes[1].reason).toMatch(/commercial bid only/);
  });

  it("a closed tender is treated as the screen treats it", async () => {
    expect(await imp("tender_requirements", [{ tender_ref: "OPP-0002", title: "Lessons" }])).toMatchObject({ inserted: 1 });
  });

  it("while 0264 is pending every row says why and nothing is written", async () => {
    state.db.missing.add("tender_bid_setup");
    const j = await imp("tender_requirements", [T({ title: "x" })]);
    expect(j).toMatchObject({ inserted: 0, failed: 1 });
    expect(j.outcomes[0].reason).toMatch(/migration 0264/);
    expect(table("tender_requirements")).toHaveLength(4);
  });
});

describe("Export", () => {
  it("carries ids, the Deal ID and the owner's e-mail, of this workspace and of tenders that show the list", async () => {
    const out = await exp("tender_requirements");
    expect(out.map((r) => r.id)).toEqual([R.a, R.b]);
    expect(out[0]).toEqual({
      id: R.a, tender_ref: "OPP-0001", title: "Method statement", points: "20", mandatory: "true", department: "", owner_email: "Omar@t1.test",
      due_date: "2026-12-20", status: "todo", answer_note: "- crane\n- rigging", source_ref: "", source_page: "",
    });
    expect(out[1].owner_email).toBe("");
    const text = JSON.stringify(out);
    for (const secret of ["Other workspace secret", "far@t2.test", "Hidden on a commercial bid", GONE]) expect(text).not.toContain(secret);
  });

  it("the internal review carries its allowance to someone who sees it on the screen, and the others carry no amount", async () => {
    const out = await exp("tender_bid_register");
    expect(out.find((r) => r.id === E.risk)).toMatchObject({ amount: "5000", likelihood: "medium" });
    for (const id of ["tender_requirements", "tender_bid_actions", "tender_schedule_activities"]) {
      for (const r of await exp(id)) expect(Object.keys(r)).not.toContain("amount");
    }
    table("tender_bid_setup")[0].size = "simple";
    expect(await exp("tender_bid_register")).toEqual([]);
  });

  it("filters, and the CSV neutralises a formula", async () => {
    const only = await json("export/tender_requirements", { filters: [{ field: "title", op: "contains", value: "hyper" }] });
    expect(only.rows.map((r: Record<string, string>) => r.id)).toEqual([R.b]);
    expect(buildExportCsv([{ key: "title", label: "Requirement" }], only.rows)).toContain("'=HYPERLINK(1)");
  });

  it.each([...TABLES])("%s: what an export wrote is No change when loaded back, even through the CSV guard", async (id) => {
    const out = await exp(id);
    expect(out.length).toBeGreaterThan(0);
    // The screen leaves empty cells out and never maps the tender or the export-only columns on Update.
    const keys = new Set(["id", ...TENDER_TECHNICAL_UPDATE_KEYS[id]]);
    const back = out.map((r) => Object.fromEntries(Object.entries(r)
      .filter(([k, v]) => keys.has(k) && v !== "")
      .map(([k, v]) => [k, /^[=+\-@]/.test(v) ? `'${v}` : v])));
    const j = await upd(id, back);
    expect(j).toMatchObject({ updated: 0, failed: 0, skipped: out.length });
    expect(logged()).toEqual([]);
  });

  it("answers an empty list while 0264 is pending", async () => {
    for (const t of [...TABLES, "tender_bid_setup"]) state.db.missing.add(t);
    for (const id of TABLES) {
      const res = await send(`export/${id}`, {});
      expect(res.status).toBe(200);
      expect((await res.json()).rows).toEqual([]);
    }
  });
});

describe("Update (by id only)", () => {
  it("changes what the file says, owner by e-mail, and tells nobody", async () => {
    const j = await upd("tender_requirements", [{ id: R.a, status: "ready", points: "25", owner_email: "me@t1.test" }]);
    expect(j).toMatchObject({ updated: 1, failed: 0 });
    expect(table("tender_requirements").find((r) => r.id === R.a)).toMatchObject({ status: "ready", points: 25, owner_user_id: ME });
    expect(logged().length).toBeGreaterThan(0);
    expect(state.changes.every((c) => c.objectId === O1)).toBe(true);
    expect(state.told).toBe(0);
  });

  it("matches nothing but a Record ID of this workspace and this object", async () => {
    const j = await upd("tender_requirements", [{ title: "x" }, { id: "Method statement", title: "x" }, { id: R.foreign, title: "Hijacked" }, { id: E.risk, title: "x" }, { id: R.hidden, title: "x" }]);
    expect(j).toMatchObject({ updated: 0, failed: 5 });
    expect(reasons(j)[0]).toBe("Record ID is required to update a row");
    for (const i of [1, 2, 3]) expect(reasons(j)[i]).toMatch(/No record with id/);
    expect(reasons(j)[4]).toMatch(/commercial bid only/);
    expect(table("tender_requirements").find((r) => r.id === R.foreign)!.title).toBe("Other workspace secret");
    expect(table("tender_requirements").find((r) => r.id === R.hidden)!.title).toBe("Hidden on a commercial bid");
  });

  it("an empty value clears where it can; a required one cannot be emptied", async () => {
    const j = await upd("tender_requirements", [{ id: R.a, owner_email: "", due_date: "" }, { id: R.b, title: "" }]);
    expect(j).toMatchObject({ updated: 1, failed: 1 });
    expect(table("tender_requirements").find((r) => r.id === R.a)).toMatchObject({ owner_user_id: null, due_date: null });
    expect(reasons(j)[1]).toBe("The title is required");
  });

  it("deciding a suggested requirement line makes the requirement, and a decided line cannot go back", async () => {
    const j = await upd("tender_bid_actions", [{ id: A.suggested, status: "open" }, { id: A.task, status: "suggested" }, { id: A.task, kind: "requirement" }, { id: A.task, status: "done" }]);
    expect(j).toMatchObject({ updated: 2, failed: 2 });
    expect(on("tender_requirements", O1).map((r) => r.title)).toContain("Safety plan");
    expect(table("tender_bid_actions").find((r) => r.id === A.suggested)).toMatchObject({ status: "done" });
    expect(reasons(j)[1]).toBe("A decided line cannot go back to suggested");
    expect(reasons(j)[2]).toMatch(/cannot be turned into a requirement/);
    expect(state.told).toBe(0);
  });

  it("changes a schedule row and keeps where it came from", async () => {
    expect(await upd("tender_schedule_activities", [{ id: S.a, weeks: "10", source: "import" }])).toMatchObject({ updated: 1 });
    expect(table("tender_schedule_activities")[0]).toMatchObject({ weeks: 10, source: "costing" });
  });

  it("changes an allowance, logged as register_amount, and never the kind of an entry", async () => {
    const j = await upd("tender_bid_register", [{ id: E.risk, kind: "risk", amount: "6000" }, { id: E.review, kind: "risk" }]);
    expect(j).toMatchObject({ updated: 1, failed: 1 });
    expect(table("tender_bid_register").find((r) => r.id === E.risk)).toMatchObject({ amount: 6000 });
    expect(reasons(j)[1]).toBe("The kind of an entry is not changed by a file");
    expect(logged().filter((c) => String(c.to).includes("6000")).map((c) => c.field)).toEqual(["register_amount"]);
  });

  it("says 503 while 0264 is pending", async () => {
    state.db.missing.add("tender_requirements");
    const res = await send("update/tender_requirements", rowsOf([{ id: R.a, title: "x" }]));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/migration 0264/);
  });
});
