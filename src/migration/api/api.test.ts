import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OnlineClient, ProjectRow, SourceCompany, Store, TargetAdapter } from "../contract";
import { memoryStore, newMemoryWorld } from "../store/memory";
import type { MemoryWorld } from "../store/memory";
import { hashToken } from "../bridge/token";
import type { ApiDeps, Gate } from "./deps";

const calls: string[] = [];
const state = { tickWorked: 3, rowsError: null as string | null };

vi.mock("../runner/plan", () => ({
  unansweredBatches: vi.fn(async () => []),
  planRead: vi.fn(async (_s: Store, p: ProjectRow) => { calls.push(`read:${p.id}`); }),
  planCheck: vi.fn(async (_s: Store, _p: ProjectRow, o?: string[]) => { calls.push(`check:${(o ?? ["all"]).join(",")}`); }),
  planRun: vi.fn(async (s: Store, p: ProjectRow, kind: "test" | "final", userId: string | null) => { calls.push(`run:${kind}`); return s.createRun(p.id, { kind, started_by: userId }); }),
}));
vi.mock("../runner/tick", () => ({ tick: vi.fn(async () => ({ worked: state.tickWorked })) }));
vi.mock("../runner/bridgeRows", () => ({
  acceptRows: vi.fn(async () => { if (state.rowsError) throw new Error(state.rowsError); }),
  nextBridgeJob: vi.fn(async () => ({ job: null, wait: 5 })),
}));

const { handle } = await import("./router");
const { dependents } = await import("./guard");

const SECRET = "s3cr3t-value-123";
const COMPANIES: SourceCompany[] = [{ code: "NOR", name: "Norway", currency: "NOK" }];
const client = {} as OnlineClient;
const target = (over: Partial<TargetAdapter> = {}): TargetAdapter => ({
  type: "fo", batch: 100, supports: (o) => o !== "ledger_history", fieldName: (_o, f) => f.toUpperCase(),
  test: async () => ({ ok: true, companies: COMPANIES }),
  listValues: async () => [], ensureCompany: async () => ({ created: false }),
  start: async () => ({ ticket: "t" }), poll: async () => ({ status: "done", errors: [] }), totals: async () => ({}), ...over,
});

let world: MemoryWorld;
const clock = new Date("2026-12-16T10:00:00Z");
const depsFor = (tenant: string): ApiDeps => {
  const store = memoryStore(tenant, { world, now: () => clock });
  const audits: string[] = [];
  const d: ApiDeps & { audits: string[] } = {
    store, userId: "user-1", seal: (t) => `sealed:${t}`, unseal: (t) => t.replace(/^sealed:/, ""), now: () => clock,
    audit: async (n) => { audits.push(`${n.action}:${n.note ?? ""}`); },
    audits,
    runner: {
      store, bridgePacks: {}, targets: { fo: target(), bc: target() }, now: () => clock, client: async () => client,
      onlinePacks: { fo: { id: "fo", ownTotals: ["debit"], columns: () => ({ number: "CUSTACCOUNT", name: "NAME" }), companies: async () => COMPANIES, read: async () => ({ rows: [], next: null }), total: async () => null } },
    },
  };
  return d;
};
const audits = (d: ApiDeps): string[] => (d as ApiDeps & { audits: string[] }).audits;

type Mode = "ok" | "member" | "off";
let mode: Mode;
let a: ApiDeps;
const cronSecret = "cron-ok";
let tenantsList: string[];
const gate = (): Gate => ({
  admin: async () => {
    if (mode === "member") throw Object.assign(new Error("Only an admin can use Migration"), { name: "HostError", status: 403 });
    if (mode === "off") throw Object.assign(new Error("Not found"), { name: "HostError", status: 404 });
    return a;
  },
  bridge: async (token) => {
    const row = world.bridges.find((b) => b.token_hash === hashToken(token) && !b.revoked_at);
    if (!row) return null;
    const p = world.projects.find((x) => x.id === row.project_id);
    if (!p || p.stage === "cleared") return null;
    return { deps: depsFor(row.tenant_id), projectId: row.project_id };
  },
  cron: async (auth) => (auth === `Bearer ${cronSecret}` ? tenantsList : null),
  forTenant: async (t) => depsFor(t),
});

type Reply = { status: number; body: any; text: string; res: Response };
async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, g: Gate = gate()): Promise<Reply> {
  const url = `https://app.example.com/api/migration/${path}`;
  const init: RequestInit = { method, headers: { ...headers } };
  if (body !== undefined && method !== "GET") {
    if (body instanceof FormData) init.body = body;
    else {
      init.body = JSON.stringify(body);
      (init.headers as Record<string, string>)["content-type"] = "application/json";
    }
  }
  const res = await handle(new Request(url, init), path.split("?")[0].split("/"), g);
  const text = await res.clone().text();
  let parsed: unknown = null;
  try { parsed = JSON.parse(text); } catch { /* a download */ }
  return { status: res.status, body: parsed, text, res };
}

const newProject = async (over: Record<string, unknown> = {}): Promise<string> => {
  const r = await call("POST", "projects", { name: "Norway to D365", kind: "full", source_type: "fo", target_type: "fo", access: "online", ...over });
  expect(r.status).toBe(201);
  return r.body.id as string;
};
const CONNECT = { url: "https://old.operations.dynamics.com", directory_id: "contoso.onmicrosoft.com", client_id: "11111111-1111-1111-1111-111111111111", client_secret: SECRET };
const company = (o: Record<string, unknown> = {}) => ({ old_code: "NOR", old_name: "Norway", old_currency: "NOK", mode: "as_is", new_code: "NOR", new_name: "Norway", new_currency: "NOK", key_prefix: "", restart_numbers: true, ...o });

beforeEach(() => {
  world = newMemoryWorld();
  calls.length = 0;
  state.tickWorked = 3;
  state.rowsError = null;
  mode = "ok";
  a = depsFor("tenant-a");
  tenantsList = ["tenant-a"];
});

describe("access", () => {
  it("refuses a member, hides the module when it is off, and an unknown address is 404", async () => {
    mode = "member";
    expect((await call("GET", "projects")).status).toBe(403);
    mode = "off";
    expect((await call("GET", "projects")).status).toBe(404);
    mode = "ok";
    expect((await call("GET", "nothing")).status).toBe(404);
    expect((await call("DELETE", "projects")).status).toBe(404);
  });

  it("never finds another workspace's project, on any address", async () => {
    const other = depsFor("tenant-b");
    const p = await other.store.createProject({ name: "Theirs", kind: "full", source_type: "fo", target_type: "fo", access: "online", options: {}, created_by: null, cutover: null });
    const sys = `projects/${p.id}/systems/target_test`;
    const addresses: [string, string, unknown?][] = [
      ["GET", `projects/${p.id}`], ["PATCH", `projects/${p.id}`, { name: "x" }], ["DELETE", `projects/${p.id}`],
      ["PUT", sys, CONNECT], ["POST", `${sys}/test`], ["POST", `projects/${p.id}/bridge`], ["GET", `projects/${p.id}/bridge/program`],
      ["PUT", `projects/${p.id}/companies`, { rows: [] }], ["PATCH", `projects/${p.id}/objects/customers`, { included: false }], ["GET", `projects/${p.id}/objects/customers`],
      ["GET", `projects/${p.id}/objects/customers/records`], ["GET", `projects/${p.id}/objects/customers/template`],
      ["PUT", `projects/${p.id}/values`, { rows: [{ list: "currency", old_value: "A", new_value: "B" }] }],
      ...["read", "check", "runs", "stop", "sign", "final", "clear", "tick"].map((x): [string, string] => ["POST", `projects/${p.id}/${x}`]),
      ["GET", `projects/${p.id}/totals`],
    ];
    for (const [m, path, body] of addresses) {
      const r = await call(m, path, body);
      expect(`${m} ${path} ${r.status}`).toBe(`${m} ${path} 404`);
    }
    expect((await other.store.project(p.id))?.name).toBe("Theirs");
  });

  it("answers 503 needs_update while the tables are missing", async () => {
    a.store.projects = async () => { throw Object.assign(new Error('relation "dm_projects" does not exist'), { code: "42P01" }); };
    const r = await call("GET", "projects");
    expect(r.status).toBe(503);
    expect(r.body.needs_update).toBe(true);
  });
});

describe("projects", () => {
  it("creates, lists and shows a migration with its objects switched on", async () => {
    const id = await newProject({ cutover: "2026-12-31" });
    expect(audits(a)).toContain("create:Migration");
    const list = await call("GET", "projects");
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id, name: "Norway to D365", stage: "setup", total: 0 });
    const v = (await call("GET", `projects/${id}`)).body;
    expect(v.project.tenant_id).toBeUndefined();
    expect(v.objects).toHaveLength(22);
    expect(v.objects.find((o: { id: string }) => o.id === "customers")).toMatchObject({ included: true, supported: true });
    expect(v.objects.find((o: { id: string }) => o.id === "ledger_history")).toMatchObject({ included: false, supported: false });
    expect(v.steps).toHaveLength(5);
    expect(v.next.action).toBe("connect:source");
  });

  it("validates the body with clear messages", async () => {
    const bad = (over: Record<string, unknown>) => call("POST", "projects", { name: "N", kind: "full", source_type: "fo", target_type: "fo", access: "online", ...over });
    expect((await bad({ name: "" })).body.error).toBe("Name is required");
    expect((await bad({ source_type: "oracle" })).body.error).toMatch(/Old system must be one of/);
    expect((await bad({ access: "bridge" })).body.error).toMatch(/cannot be read by bridge/);
    expect((await bad({ cutover: "tomorrow" })).body.error).toMatch(/date/);
    expect((await bad({ kind: "copy" })).body.error).toMatch(/copy must be an object/);
    expect((await bad({ name: "x".repeat(101) })).status).toBe(422);
    const r = await handle(new Request("https://x/api", { method: "POST", body: "{bad" }), ["projects"], gate());
    expect(r.status).toBe(400);
  });

  it("makes a company copy with everything prepared, and copies connection settings with the sealed secret", async () => {
    const from = await newProject({ name: "Base" });
    await call("PUT", `projects/${from}/systems/target_test`, CONNECT);
    await call("PUT", `projects/${from}/systems/target_live`, { ...CONNECT, url: "https://live.operations.dynamics.com" });
    const copy = { from_project: from, old_code: "NOR", new_code: "NOR2", new_name: "Norway copy", currency: "NOK", objects: ["setup", "master"], restart_numbers: false };
    const id = (await call("POST", "projects", { name: "Copy NOR", kind: "copy", source_type: "fo", target_type: "fo", access: "online", copy })).body.id;
    const p = (await call("GET", `projects/${id}`)).body;
    expect(p.project.options).toEqual({ copy_company: "NOR" });
    expect(p.companies).toEqual([{ old_code: "NOR", old_name: "NOR", old_currency: null, mode: "change", new_code: "NOR2", new_name: "Norway copy", new_currency: "NOK", key_prefix: "", restart_numbers: false }]);
    const on = (g: string) => p.objects.filter((o: { group: string; included: boolean }) => o.group === g && o.included).length;
    expect([on("setup"), on("master"), on("documents"), on("balances")]).toEqual([8, 4, 0, 0]);
    expect(p.systems.map((s: { role: string }) => s.role).sort()).toEqual(["source", "target_live", "target_test"]);
    expect(p.systems.every((s: { has_secret: boolean }) => s.has_secret)).toBe(true);
    expect(p.systems.find((s: { role: string }) => s.role === "source").config.url).toBe("https://live.operations.dynamics.com");
    expect((await a.store.systems(id)).find((s) => s.role === "source")?.secrets).toBe(`sealed:${JSON.stringify({ client_secret: SECRET })}`);
    expect(JSON.stringify(p)).not.toContain(SECRET);
    expect((await call("POST", "projects", { name: "C", kind: "copy", source_type: "fo", target_type: "bc", access: "online", copy })).status).toBe(422);
    const theirs = await depsFor("tenant-b").store.createProject({ name: "T", kind: "full", source_type: "fo", target_type: "fo", access: "online", options: {}, created_by: null, cutover: null });
    expect((await call("POST", "projects", { name: "C", kind: "copy", source_type: "fo", target_type: "fo", access: "online", copy: { ...copy, from_project: theirs.id } })).status).toBe(404);
  });

  it("asks for a new test and sign-off when the cut-over day changes after the sign-off", async () => {
    const id = await newProject({ cutover: "2026-12-31" });
    await a.store.updateProject(id, { stage: "signed_off", signed_off_by: "user-1", signed_off_at: clock.toISOString() });
    const same = await call("PATCH", `projects/${id}`, { cutover: "2026-12-31" });
    expect(same.body.project.stage).toBe("signed_off");
    const moved = await call("PATCH", `projects/${id}`, { cutover: "2027-03-31" });
    expect(moved.body.project).toMatchObject({ stage: "testing", cutover: "2027-03-31", signed_off_at: null });
    expect((await call("POST", `projects/${id}/final`)).status).toBe(409);
  });

  it("switches the bridge key off, after which the program is refused", async () => {
    const id = await newProject({ source_type: "ax2012", access: "bridge" });
    const auth = { authorization: `Bearer ${(await call("POST", `projects/${id}/bridge`)).body.token}` };
    expect((await call("POST", "bridge/next", {}, auth)).status).toBe(200);
    expect((await call("DELETE", `projects/${id}/bridge`)).status).toBe(200);
    expect((await call("POST", "bridge/next", {}, auth)).status).toBe(401);
  });

  it("renames, deletes and audits", async () => {
    const id = await newProject();
    expect((await call("PATCH", `projects/${id}`, { name: "Renamed", cutover: "2027-01-01" })).body.project).toMatchObject({ name: "Renamed", cutover: "2027-01-01" });
    expect((await call("PATCH", `projects/${id}`, { name: "" })).status).toBe(422);
    expect((await call("DELETE", `projects/${id}`)).status).toBe(200);
    expect(await a.store.project(id)).toBeNull();
    expect(audits(a)).toContain("delete:");
  });
});

describe("systems and secrets", () => {
  it("saves a connection, never returns the secret, and tests it", async () => {
    const id = await newProject();
    const put = await call("PUT", `projects/${id}/systems/target_test`, CONNECT);
    expect(put.status).toBe(200);
    expect(put.text).not.toContain(SECRET);
    expect(put.body.systems[0]).toMatchObject({ role: "target_test", has_secret: true, status: "new" });
    expect((await a.store.systems(id))[0].secrets).toContain("sealed:");
    const t = await call("POST", `projects/${id}/systems/target_test/test`);
    expect(t.body).toEqual({ ok: true, message: "Connected. 1 company found" });
    expect((await a.store.systems(id))[0]).toMatchObject({ status: "ok", info: { companies: COMPANIES } });
    expect((await a.store.jobs(id)).map((j) => j.kind)).toEqual(["target_values"]);
    expect((await call("GET", `projects/${id}`)).text).not.toContain(SECRET);
  });

  it("keeps the secret when the address is unchanged and drops it when the address, directory or application changes", async () => {
    const id = await newProject();
    const url = `projects/${id}/systems/target_test`;
    await call("PUT", url, CONNECT);
    await call("POST", `${url}/test`);
    await call("PUT", url, { ...CONNECT, client_secret: "" });
    expect((await a.store.systems(id))[0]).toMatchObject({ status: "ok" });
    expect((await a.store.systems(id))[0].secrets).not.toBeNull();
    for (const change of [{ url: "https://other.operations.dynamics.com" }, { directory_id: "evil.onmicrosoft.com" }, { client_id: "22222222-2222-2222-2222-222222222222" }]) {
      await call("PUT", url, CONNECT);
      await call("PUT", url, { ...CONNECT, ...change, client_secret: "" });
      const s = (await a.store.systems(id))[0];
      expect(s.secrets).toBeNull();
      expect(s.status).toBe("new");
      expect((await call("GET", `projects/${id}`)).body.systems[0].has_secret).toBe(false);
    }
  });

  it("checks the address, and a failing test is reported, not thrown", async () => {
    const id = await newProject();
    const url = `projects/${id}/systems/target_test`;
    expect((await call("PUT", url, { ...CONNECT, url: "http://127.0.0.1" })).status).toBe(422);
    expect((await call("PUT", url, { ...CONNECT, directory_id: "" })).body.error).toBe("Directory is required");
    expect((await call("POST", `${url}/test`)).status).toBe(404);
    await call("PUT", url, { ...CONNECT, client_secret: "" });
    expect((await call("POST", `${url}/test`)).body).toEqual({ ok: false, message: "Enter the secret of the application" });
    await call("PUT", url, CONNECT);
    a.runner.targets.fo = target({ test: async () => ({ ok: false, message: "AADSTS7000215 bad secret" }) });
    expect((await call("POST", `${url}/test`)).body).toEqual({ ok: false, message: "AADSTS7000215 bad secret" });
    expect((await a.store.systems(id))[0]).toMatchObject({ status: "failed", message: "AADSTS7000215 bad secret" });
    a.runner.client = async () => { throw new Error("x".repeat(500)); };
    expect((await call("POST", `${url}/test`)).body.message.length).toBeLessThan(310);
    expect((await call("PUT", `projects/${id}/systems/source`, CONNECT)).status).toBe(200);
    expect((await call("PUT", `projects/${id}/systems/nonsense`, CONNECT)).status).toBe(422);
  });

  it("tests the old system as source and as the same system as the target", async () => {
    const id = await newProject();
    for (const role of ["source", "target_test", "target_live"]) {
      await call("PUT", `projects/${id}/systems/${role}`, CONNECT);
      expect((await call("POST", `projects/${id}/systems/${role}/test`)).body.ok).toBe(true);
    }
    const v = (await call("GET", `projects/${id}`)).body;
    expect(v.systems.map((s: { status: string }) => s.status)).toEqual(["ok", "ok", "ok"]);
  });

  it("refuses a source system for a bridge migration, and a connection once the migration is live", async () => {
    const id = await newProject({ source_type: "ax2012", access: "bridge" });
    expect((await call("PUT", `projects/${id}/systems/source`, CONNECT)).status).toBe(422);
    await a.store.updateProject(id, { stage: "live" });
    expect((await call("PUT", `projects/${id}/systems/target_test`, CONNECT)).status).toBe(409);
  });
});

describe("bridge", () => {
  it("hands out a token once, stores only its hash, and serves the program", async () => {
    const id = await newProject({ source_type: "ax2012", access: "bridge" });
    const r = await call("POST", `projects/${id}/bridge`);
    expect(r.status).toBe(201);
    const token = r.body.token as string;
    expect((await a.store.bridge(id))?.token_hash).toBe(hashToken(token));
    expect(JSON.stringify(await a.store.bridge(id))).not.toContain(token);
    const prog = await call("GET", `projects/${id}/bridge/program`);
    expect(prog.res.headers.get("content-disposition")).toContain("attachment");
    expect(prog.text).toContain("https://app.example.com");
    expect((await call("POST", `projects/${await newProject()}/bridge`)).status).toBe(422);
    expect(audits(a)).toContain("update:Bridge connected");
  });

  it("serves the program's own calls: hello, next, rows; anything else is 401", async () => {
    const id = await newProject({ source_type: "ax2012", access: "bridge" });
    const token = (await call("POST", `projects/${id}/bridge`)).body.token as string;
    const auth = { authorization: `Bearer ${token}` };
    expect((await call("POST", "bridge/next", {})).status).toBe(401);
    expect((await call("POST", "bridge/next", {}, { authorization: "Bearer mig_wrongwrongwrongwrongwrong" })).status).toBe(401);
    expect((await call("GET", "bridge/next", undefined, auth)).status).toBe(404);
    expect((await call("POST", "bridge/other", {}, auth)).status).toBe(404);
    expect((await call("POST", "bridge/hello", { version: "1.0", machine: "SQLSRV01" }, auth)).body).toEqual({ ok: true });
    const view = (await call("GET", `projects/${id}`)).body;
    expect(view.bridge).toMatchObject({ connected: true, machine: "SQLSRV01", version: "1.0" });
    expect((await call("POST", "bridge/next", {}, auth)).body).toEqual({ job: null, wait: 5 });
    const rows = { job: "j1", seq: 1, columns: ["A", "B"], rows: [["x", 1], [null, 2.5]], done: true };
    expect((await call("POST", "bridge/rows", rows, auth)).body).toEqual({ ok: true });
    expect((await call("POST", "bridge/rows", { ...rows, rows: [["x"]] }, auth)).status).toBe(422);
    expect((await call("POST", "bridge/rows", { ...rows, seq: 0 }, auth)).status).toBe(422);
    expect((await call("POST", "bridge/rows", { ...rows, rows: [[{}, 1]] }, auth)).status).toBe(422);
    state.rowsError = "Unknown job";
    expect((await call("POST", "bridge/rows", rows, auth)).status).toBe(400);
    await call("POST", `projects/${id}/clear`);
    expect((await call("POST", "bridge/next", {}, auth)).status).toBe(401);
  });

  it("takes gzip bodies", async () => {
    const { gzipSync } = await import("node:zlib");
    const id = await newProject({ source_type: "ax2012", access: "bridge" });
    const token = (await call("POST", `projects/${id}/bridge`)).body.token as string;
    const body = gzipSync(JSON.stringify({ job: "j", seq: 1, columns: ["A"], rows: [["1"]], done: true }));
    const send = (b: BodyInit) => handle(new Request("https://x/api/migration/bridge/rows", { method: "POST", body: b, headers: { authorization: `Bearer ${token}`, "content-encoding": "gzip" } }), ["bridge", "rows"], gate());
    expect((await send(body)).status).toBe(200);
    expect((await send("not gzip")).status).toBe(400);
  });
});

describe("companies, objects and values", () => {
  it("saves companies, checks merges, and sends a signed-off migration back to testing", async () => {
    const id = await newProject();
    const put = (rows: unknown[]) => call("PUT", `projects/${id}/companies`, { rows });
    expect((await put([company(), company({ old_code: "SWE", mode: "merge", new_code: "XXX" })])).body.error).toBe("SWE merges into XXX, but no other company creates XXX");
    expect((await put([company(), company()])).body.error).toBe("Company NOR is listed twice");
    expect((await put([company({ new_code: "" })])).body.error).toBe("New code of NOR is required");
    expect((await put([company({ key_prefix: "TOOLONG" })])).status).toBe(422);
    expect((await put([company({ mode: "weird" })])).status).toBe(422);
    await a.store.updateProject(id, { stage: "signed_off" });
    const ok = await put([company(), company({ old_code: "SWE", mode: "merge", new_code: "NOR", key_prefix: "S" }), company({ old_code: "DEN", mode: "skip", new_code: "" })]);
    expect(ok.status).toBe(200);
    expect(ok.body.companies).toHaveLength(3);
    expect((await a.store.project(id))?.stage).toBe("testing");
    expect(calls).toContain("check:all");
    calls.length = 0;
    await put(ok.body.companies);
    expect(calls).toEqual([]);
  });

  it("switches objects on and off, changes field rules and checks again", async () => {
    const id = await newProject();
    const url = `projects/${id}/objects/customers`;
    expect((await call("PATCH", `projects/${id}/objects/ledger_history`, { included: true })).status).toBe(422);
    expect((await call("PATCH", `projects/${id}/objects/bogus`, { included: true })).status).toBe(404);
    const off = await call("PATCH", url, { included: false });
    expect(off.body.object.included).toBe(false);
    expect(calls[0]).toMatch(/^check:customers,/);
    const bad = (fields: unknown) => call("PATCH", url, { fields });
    expect((await bad([{ field: "bogus", source: null, rule: "as_is" }])).body.error).toBe("bogus is not a field of Customers");
    expect((await bad([{ field: "name", source: "N", rule: "weird" }])).status).toBe(422);
    expect((await bad([{ field: "name", source: null, rule: "as_is" }])).body.error).toBe("Choose the old column of Name");
    expect((await bad([{ field: "name", source: "N", rule: "map" }])).body.error).toBe("Name has no list of values to map");
    expect((await bad([{ field: "name", source: "N", rule: "fixed" }])).body.error).toBe("Give the fixed value of Name");
    expect((await bad([{ field: "x:Region", source: "R", rule: "as_is" }])).body.error).toBe("New field name of x:Region is required");
    await a.store.updateProject(id, { stage: "signed_off" });
    const ok = await bad([{ field: "name", source: "CUSTNAME", rule: "as_is" }, { field: "group", source: null, rule: "fixed", fixed: "DEF" }, { field: "x:Region", source: "REGION", rule: "as_is", target: "Region", label: "Region" }]);
    expect(ok.status).toBe(200);
    const byField = Object.fromEntries(ok.body.fields.map((f: { field: string }) => [f.field, f]));
    expect(byField.name).toMatchObject({ source: "CUSTNAME", rule: "as_is", label: "Name", target_name: "NAME", required: true });
    expect(byField.group).toMatchObject({ rule: "fixed", fixed: "DEF", list: "customer_group" });
    expect(byField["x:Region"]).toMatchObject({ label: "Region", target_name: "Region" });
    expect(byField.number.rule).toBeDefined();
    expect((await a.store.project(id))?.stage).toBe("testing");
  });

  it("shows an object with its value lists, and saves values", async () => {
    const id = await newProject();
    await a.store.saveValues(id, [{ list: "customer_group", old_value: "OLD", new_value: null, origin: "auto", used: 12 }]);
    await a.store.replaceTargetValues(id, "customer_group", [{ value: "RETAIL", label: "Retail" }]);
    const d = (await call("GET", `projects/${id}/objects/customers`)).body;
    expect(d.object.id).toBe("customers");
    expect(d.values.find((v: { list: string }) => v.list === "customer_group")).toMatchObject({ rows: [{ old_value: "OLD", new_value: null, used: 12 }], options: [{ value: "RETAIL", label: "Retail" }] });
    expect(d.values.map((v: { list: string }) => v.list)).toContain("dimension_name");
    const v = (await call("GET", `projects/${id}`)).body;
    expect(v.waiting).toEqual([{ list: "customer_group", object: "customers", field: "group", value: "OLD", label: "OLD has no new value", count: 12 }]);
    expect((await call("PUT", `projects/${id}/values`, { rows: [{ list: "customer_group", old_value: "OLD", new_value: "RETAIL" }] })).status).toBe(200);
    expect(await a.store.values(id, "customer_group")).toMatchObject([{ new_value: "RETAIL", origin: "user", used: 12 }]);
    expect(calls.some((c) => c.startsWith("check:") && c.includes("customers"))).toBe(true);
    expect((await call("PUT", `projects/${id}/values`, { rows: [{ list: "nope", old_value: "A", new_value: "B" }] })).status).toBe(422);
    expect((await call("PUT", `projects/${id}/values`, { rows: [] })).status).toBe(422);
    expect((await call("PUT", `projects/${id}/values`, { rows: [{ list: "currency", old_value: "", new_value: "B" }] })).body.error).toBe("Old value is required");
  });

  it("pages through records with their old and new values", async () => {
    const id = await newProject();
    const rows = Array.from({ length: 60 }, (_, i) => ({ old_company: "NOR", old_key: `C${String(i).padStart(3, "0")}`, title: `Customer ${i}`, raw: { CUSTACCOUNT: `C${i}`, NAME: `Customer ${i}` } }));
    await a.store.putRaw(id, "customers", rows);
    await a.store.saveObject(id, "customers", { fields: [{ field: "number", source: "CUSTACCOUNT", rule: "as_is" }, { field: "name", source: "NAME", rule: "as_is" }] });
    const first = (await call("GET", `projects/${id}/objects/customers/records`)).body;
    expect(first.rows).toHaveLength(50);
    expect(first.next).toBe(first.rows[49].id);
    expect(first.rows[0].rows.find((r: { label: string }) => r.label === "Name")).toEqual({ label: "Name", old: first.rows[0].title, new: null });
    const second = (await call("GET", `projects/${id}/objects/customers/records?after=${first.next}`)).body;
    expect(second.rows).toHaveLength(10);
    expect(second.next).toBeNull();
    expect((await call("GET", `projects/${id}/objects/customers/records?q=Customer 7`)).body.rows.length).toBeGreaterThan(0);
    expect((await call("GET", `projects/${id}/objects/customers/records?state=weird`)).status).toBe(422);
    expect((await call("GET", `projects/${id}/objects/customers/records?state=ready`)).body.rows).toEqual([]);
  });
});

describe("files", () => {
  const csv = (text: string) => {
    const f = new FormData();
    f.set("file", new File([text], "ledger.csv", { type: "text/csv" }));
    f.set("company", "NOR");
    return f;
  };

  it("serves a template and takes an upload: rows, company, columns, control totals and a check", async () => {
    const id = await newProject({ source_type: "files", access: "files" });
    const t = await call("GET", `projects/${id}/objects/ledger_balances/template`);
    expect(t.res.headers.get("content-type")).toContain("spreadsheetml");
    expect(t.res.headers.get("content-disposition")).toContain("ledger_balances-template.xlsx");
    const up = await call("POST", `projects/${id}/objects/ledger_balances/file`, csv('Account,Debit,Credit\n1000,100.50,0\n2000,0,100.50\n3000,"1,000.00",0\n'));
    expect(up.status).toBe(200);
    expect(up.body.rows).toBe(3);
    expect(up.body.columns).toEqual(["Account", "Debit", "Credit"]);
    expect((await a.store.companies(id)).map((c) => c.old_code)).toEqual(["NOR"]);
    expect((await a.store.countRecords(id, "ledger_balances")).read).toBe(3);
    const obj = (await a.store.objects(id)).find((o) => o.object === "ledger_balances");
    expect(obj?.columns).toEqual(["Account", "Debit", "Credit"]);
    expect(obj?.total).toBe(3);
    expect(obj?.fields.find((f) => f.field === "debit")?.source).toBe("Debit");
    const control = await a.store.totals(id, null);
    expect(control.find((c) => c.metric === "debit")).toMatchObject({ company: "NOR", old_amount: 1100.5 });
    expect(control.find((c) => c.metric === "credit")?.old_amount).toBe(100.5);
    expect(calls.some((c) => c.startsWith("check:ledger_balances"))).toBe(true);
    await call("POST", `projects/${id}/objects/ledger_balances/file`, csv("Account,Debit,Credit\n1000,5,0\n"));
    expect((await a.store.countRecords(id, "ledger_balances")).read).toBe(1);
    expect((await a.store.totals(id, null)).find((c) => c.metric === "debit")?.old_amount).toBe(5);
    await call("PATCH", `projects/${id}/objects/ledger_balances`, { fields: [{ field: "debit", source: "Credit", rule: "as_is" }] });
    expect((await a.store.totals(id, null)).find((c) => c.metric === "debit")?.old_amount).toBe(0);
  });

  it("takes a gzip-packed CSV, and refuses a broken pack and a bomb", async () => {
    const { gzipSync } = await import("node:zlib");
    const id = await newProject({ source_type: "files", access: "files" });
    const url = `projects/${id}/objects/ledger_balances/file`;
    const pack = (bytes: Uint8Array | Buffer) => {
      const f = new FormData();
      f.set("file", new File([new Uint8Array(bytes)], "ledger.csv"));
      f.set("company", "NOR");
      f.set("packed", "1");
      return f;
    };
    const ok = await call("POST", url, pack(gzipSync("Account,Debit,Credit\n1000,7,0\n")));
    expect(ok.status).toBe(200);
    expect(ok.body.rows).toBe(1);
    expect((await call("POST", url, pack(Buffer.from("not a gzip")))).status).toBe(400);
    const bomb = await call("POST", url, pack(gzipSync(Buffer.alloc(21 * 1024 * 1024, 97))));
    expect(bomb.status).toBe(400);
    expect((await a.store.countRecords(id, "ledger_balances")).read).toBe(1);
  });

  it("refuses wrong uploads", async () => {
    const online = await newProject();
    expect((await call("POST", `projects/${online}/objects/customers/file`, csv("a\n1\n"))).body.error).toBe("This migration does not read files");
    const id = await newProject({ source_type: "files", access: "files" });
    const url = `projects/${id}/objects/customers/file`;
    expect((await call("POST", url, { x: 1 })).status).toBe(415);
    const none = new FormData();
    none.set("company", "NOR");
    expect((await call("POST", url, none)).body.error).toBe("Choose a file");
    const f = csv("a\n1\n");
    f.set("company", "");
    expect((await call("POST", url, f)).body.error).toBe("Company is required");
    const wrong = new FormData();
    wrong.set("file", new File(["x"], "notes.pdf"));
    wrong.set("company", "NOR");
    expect((await call("POST", url, wrong)).body.error).toBe("Upload an Excel or CSV file");
    await call("PATCH", `projects/${id}/objects/customers`, { included: false });
    expect((await call("POST", url, csv("a\n1\n"))).status).toBe(422);
  });
});

describe("actions", () => {
  it("reads only when the old system is connected, and plans the reading", async () => {
    const id = await newProject();
    expect((await call("POST", `projects/${id}/read`)).body.error).toBe("Connect and test the old system first");
    await call("PUT", `projects/${id}/systems/source`, CONNECT);
    await call("POST", `projects/${id}/systems/source/test`);
    const r = await call("POST", `projects/${id}/read`);
    expect(r.status).toBe(200);
    expect(calls).toContain(`read:${id}`);
    expect(r.body.project.stage).toBe("testing");
    const files = await newProject({ source_type: "files", access: "files" });
    expect((await call("POST", `projects/${files}/read`)).status).toBe(422);
    const bridge = await newProject({ source_type: "ax2012", access: "bridge" });
    expect((await call("POST", `projects/${bridge}/read`)).body.error).toBe("Connect the bridge program first");
  });

  it("starts a test run, refuses a second one, and stops", async () => {
    const id = await newProject();
    expect((await call("POST", `projects/${id}/runs`)).body.error).toBe("Connect and test the new test system first");
    await call("PUT", `projects/${id}/systems/target_test`, CONNECT);
    await call("POST", `projects/${id}/systems/target_test/test`);
    const r = await call("POST", `projects/${id}/runs`);
    expect(r.status).toBe(200);
    expect(r.body.runs[0]).toMatchObject({ no: 1, kind: "test", status: "running" });
    expect(r.body.runs[0].tenant_id).toBeUndefined();
    expect((await call("POST", `projects/${id}/runs`)).status).toBe(409);
    expect((await call("PATCH", `projects/${id}/objects/customers`, { included: false })).status).toBe(409);
    const s = await call("POST", `projects/${id}/stop`);
    expect(s.body.runs[0].status).toBe("stopped");
    expect(await a.store.jobs(id, { status: ["queued", "leased"] })).toEqual([]);
  });

  async function finishedTest(id: string, totalsMatch: boolean): Promise<string> {
    await call("PUT", `projects/${id}/systems/target_test`, CONNECT);
    await call("POST", `projects/${id}/systems/target_test/test`);
    await a.store.saveCompanies(id, [{ old_code: "NOR", old_name: "N", old_currency: "NOK", mode: "as_is", new_code: "NOR", new_name: "N", new_currency: "NOK", key_prefix: "", restart_numbers: true }]);
    await a.store.saveObject(id, "customers", { total: 1, ready: 1, loaded: 1 });
    for (const o of ["sales_orders", "customer_invoices", "vendor_invoices", "stock_on_hand", "bank_balances"] as const) await a.store.saveObject(id, o, { included: false });
    await a.store.saveObject(id, "ledger_balances", { included: true, total: 2, ready: 2, loaded: 2 });
    const run = await a.store.createRun(id, { kind: "test", started_by: "user-1" });
    await a.store.updateRun(run.id, { status: "done", finished_at: clock.toISOString() });
    await a.store.saveTotals(id, null, [{ metric: "debit", company: "NOR", old_amount: 100, new_amount: null }, { metric: "credit", company: "NOR", old_amount: 100, new_amount: null }]);
    await a.store.saveTotals(id, run.id, [{ metric: "debit", company: "NOR", old_amount: null, new_amount: 100 }, { metric: "credit", company: "NOR", old_amount: null, new_amount: totalsMatch ? 100 : 90 }]);
    return run.id;
  }

  it("signs only a finished test run whose totals match, then goes live after the final load, once", async () => {
    const id = await newProject();
    expect((await call("POST", `projects/${id}/sign`)).body.error).toBe("There is no test run yet");
    const run = await finishedTest(id, false);
    const t = (await call("GET", `projects/${id}/totals`)).body;
    expect(t).toMatchObject({ can_sign: false, why_not: "1 total does not match", currency: "NOK", run: { id: run } });
    expect(t.rows).toHaveLength(2);
    expect(t.rows.find((r: { metric: string }) => r.metric === "credit")).toMatchObject({ old_amount: 100, new_amount: 90, difference: -10, match: false, object: "ledger_balances" });
    expect((await call("POST", `projects/${id}/sign`)).status).toBe(409);
    await a.store.saveTotals(id, run, [{ metric: "credit", company: "NOR", old_amount: null, new_amount: 100 }]);
    expect((await call("GET", `projects/${id}/totals`)).body.can_sign).toBe(true);
    const signed = await call("POST", `projects/${id}/sign`);
    expect(signed.status).toBe(200);
    expect(signed.body.project).toMatchObject({ stage: "signed_off", signed_off_by: "user-1", signed_off_run: run });
    expect(audits(a)).toContain("update:Signed off");

    expect((await call("POST", `projects/${id}/final`)).body.error).toBe("Connect and test the new live system first");
    await call("PUT", `projects/${id}/systems/target_live`, CONNECT);
    await call("POST", `projects/${id}/systems/target_live/test`);
    const f = await call("POST", `projects/${id}/final`);
    expect(f.status).toBe(200);
    expect(calls).toContain("run:final");
    expect(f.body.runs[0]).toMatchObject({ kind: "final", status: "running" });
    await a.store.updateRun(f.body.runs[0].id, { status: "done", finished_at: clock.toISOString() });
    const ticked = await call("POST", `projects/${id}/tick`);
    expect(ticked.body.project.stage).toBe("live");
    expect((await call("POST", `projects/${id}/final`)).status).toBe(409);
    expect((await call("PUT", `projects/${id}/companies`, { rows: [] })).status).toBe(409);
  });

  it("says which old totals only add up the records read", async () => {
    const flags = async (id: string) => Object.fromEntries((await call("GET", `projects/${id}/totals`)).body.rows.map((r: { metric: string; from_rows: boolean }) => [r.metric, r.from_rows]));
    const online = await newProject();
    await finishedTest(online, true);
    expect(await flags(online)).toEqual({ debit: false, credit: true });
    const files = await newProject({ source_type: "files", access: "files" });
    await finishedTest(files, true);
    expect(await flags(files)).toEqual({ debit: true, credit: true });
    a.runner.bridgePacks.ax2012 = { id: "ax2012", companiesSql: "", schemaSql: "", columns: () => ({}), sql: () => null, totalSql: (m, c) => (m === "debit" && c.company === "NOR" ? "SELECT 1" : null) };
    const bridge = await newProject({ source_type: "ax2012", access: "bridge" });
    await finishedTest(bridge, true);
    expect(await flags(bridge)).toEqual({ debit: false, credit: true });
  });

  it("refuses a final load before a sign-off, and a sign-off after a change", async () => {
    const id = await newProject();
    expect((await call("POST", `projects/${id}/final`)).body.error).toBe("Sign off the migration before the final load");
    await finishedTest(id, true);
    expect((await call("GET", `projects/${id}/totals`)).body.can_sign).toBe(true);
    await a.store.addJobs([{ project_id: id, kind: "check", worker: "server", object: "customers" }]);
    const t = (await call("GET", `projects/${id}/totals`)).body;
    expect(t.can_sign).toBe(false);
    expect(t.why_not).toMatch(/changed after the last test run/);
  });

  it("clears the data and the secrets, keeps runs and totals as proof", async () => {
    const id = await newProject();
    await call("PUT", `projects/${id}/systems/target_test`, CONNECT);
    await a.store.putRaw(id, "customers", [{ old_company: "NOR", old_key: "C1", title: "C1", raw: { A: 1 } }]);
    const run = await a.store.createRun(id, { kind: "test", started_by: null });
    await a.store.saveTotals(id, run.id, [{ metric: "debit", company: "NOR", old_amount: 1, new_amount: 1 }]);
    expect((await call("POST", `projects/${id}/clear`)).status).toBe(409);
    await a.store.updateRun(run.id, { status: "done", finished_at: clock.toISOString() });
    const r = await call("POST", `projects/${id}/clear`);
    expect(r.status).toBe(200);
    expect(r.body.project.stage).toBe("cleared");
    expect(r.body.systems.every((s: { has_secret: boolean }) => !s.has_secret)).toBe(true);
    expect((await a.store.countRecords(id, "customers")).read).toBe(0);
    expect(await a.store.runs(id)).toHaveLength(1);
    expect(await a.store.totals(id, run.id)).toHaveLength(1);
    expect(audits(a)).toContain("update:Data cleared");
    expect((await call("POST", `projects/${id}/clear`)).status).toBe(409);
    expect((await call("POST", `projects/${id}/read`)).status).toBe(409);
    expect((await call("POST", `projects/${id}/tick`)).status).toBe(200);
  });

  it("ticks with a budget and answers the project view, showing what runs now", async () => {
    const id = await newProject();
    await a.store.addJobs([{ project_id: id, kind: "read", worker: "server", object: "customers", company: "NOR" }, { project_id: id, kind: "check", worker: "server", object: "customers" }]);
    await a.store.finishJob((await a.store.jobs(id))[0].id, { status: "done" });
    const r = await call("POST", `projects/${id}/tick`);
    expect(r.status).toBe(200);
    expect(r.body.activity).toEqual({ label: "Checking customers", done: 1, total: 2 });
    expect(r.body.next.action).toBe("none");
    const { tick } = await import("../runner/tick");
    expect(tick).toHaveBeenCalledWith(a.runner, id, 45_000);
  });

  it("shows a failed step as the problem of the project", async () => {
    const id = await newProject();
    await a.store.addJobs([{ project_id: id, kind: "read", worker: "server", object: "customers", company: "NOR" }]);
    await a.store.finishJob((await a.store.jobs(id))[0].id, { status: "failed", message: "403 Forbidden from the old system" });
    expect((await call("GET", `projects/${id}`)).body.problem).toBe("403 Forbidden from the old system");
  });
});

describe("cron", () => {
  it("needs the cron secret and works every workspace with work, one failing project never stopping the others", async () => {
    expect((await call("GET", "cron")).status).toBe(401);
    expect((await call("GET", "cron", undefined, { authorization: "Bearer nope" })).status).toBe(401);
    expect((await call("POST", "cron", {}, { authorization: "Bearer cron-ok" })).status).toBe(404);
    const p1 = await newProject({ name: "One" });
    const p2 = await newProject({ name: "Two" });
    for (const p of [p1, p2]) await a.store.addJobs([{ project_id: p, kind: "check", worker: "server", object: "customers" }]);
    const b = depsFor("tenant-b");
    const p3 = await b.store.createProject({ name: "B", kind: "full", source_type: "fo", target_type: "fo", access: "online", options: {}, created_by: null, cutover: null });
    await b.store.addJobs([{ project_id: p3.id, kind: "check", worker: "server", object: "customers" }]);
    tenantsList = ["tenant-a", "tenant-broken", "tenant-b"];
    const { tick } = await import("../runner/tick");
    vi.mocked(tick).mockImplementationOnce(async () => { throw new Error("D365 is down"); });
    const base = gate();
    const g: Gate = { ...base, forTenant: async (t) => { if (t === "tenant-broken") throw new Error("no tables"); return base.forTenant(t); } };
    const res = await call("GET", "cron", undefined, { authorization: "Bearer cron-ok" }, g);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tenants: 2, projects: 2, worked: 6 });
    expect(res.body.errors).toHaveLength(2);
  });
});

describe("what is checked again after an upload", () => {
  it("includes everything that looks values up in the set-up data, not only what needs it first", () => {
    expect(dependents("dimension_values")).toEqual(expect.arrayContaining(["customers", "vendors", "ledger_balances"]));
    expect(dependents("customer_groups")).toContain("customers");
    expect(dependents("payment_terms")).toEqual(expect.arrayContaining(["customer_groups", "customers", "sales_orders"]));
    expect(dependents("main_accounts")).not.toContain("main_accounts");
  });
});

describe("AI mapping", () => {
  const csv = (text: string) => {
    const f = new FormData();
    f.set("file", new File([text], "customers.csv", { type: "text/csv" }));
    f.set("company", "NOR");
    return f;
  };
  const FILE = "Customer account,Name,Group,VAT number,ID number,Credit rating,Status\nC-1,Alpha,DOMESTIC,,310548141400003,A,Active\nC-2,Beta,DOMESTIC,300000000000003,,B,Inactive\n";
  const ANSWER = {
    assignments: [
      { target: "our:tax_number", source: "VAT number", transform: "tax_id_15", param: "", also: [{ source: "ID number", transform: "tax_id_15", param: "" }], confidence: "check", why: "VAT." },
      { target: "d365:CreditRating", source: "Credit rating", transform: "none", param: "", also: [], confidence: "sure", why: "Ratings." },
    ],
    skipped: [],
    keep: [{ column: "Status", match: "equals", values: ["Active"], why: "Inactive go." }],
    note: "",
  };

  it("reads the new system's fields, proposes with AI, and applies only what is approved", async () => {
    const id = await newProject({ source_type: "files", access: "files" });
    expect((await call("POST", `projects/${id}/objects/customers/file`, csv(FILE))).status).toBe(200);

    expect((await call("POST", `projects/${id}/objects/customers/propose`)).status).toBe(503);
    const prompts: string[] = [];
    a.ai = async (c) => { prompts.push(c.prompt); return ANSWER; };

    a.runner.targets.fo = target({ entityOf: () => "CustomerV3", entityFields: async () => ({ entity: "CustomerV3", fields: [{ name: "CreditRating", label: "Credit rating", type: "String", required: false, key: false }] }) });
    expect((await call("POST", `projects/${id}/objects/customers/model`)).status).toBe(422);
    await a.store.saveSystem(id, "target_test", { product: "fo", status: "ok" });
    const m = await call("POST", `projects/${id}/objects/customers/model`);
    expect(m.status).toBe(200);
    expect(m.body.model).toMatchObject({ entity: "CustomerV3", fields: [{ name: "CreditRating" }] });
    expect(m.body.can_read_model).toBe(true);

    const p = await call("POST", `projects/${id}/objects/customers/propose`);
    expect(p.status).toBe(200);
    expect(prompts[0]).toContain("CreditRating");
    expect(prompts[0]).not.toContain("310548141400003");
    const items = p.body.proposal.items as { id: string; kind: string; field?: string }[];
    expect(items.map((i) => i.field ?? i.kind)).toEqual(["tax_number", "x:CreditRating", "skip", "keep"]);
    expect((await a.store.objects(id)).find((o) => o.object === "customers")?.fields.some((f) => f.field === "x:CreditRating")).toBe(false);

    const tax = items.find((i) => i.field === "tax_number")!;
    const keep = items.find((i) => i.kind === "keep")!;
    const d = await call("PATCH", `projects/${id}/objects/customers/proposal`, { approve: [tax.id, keep.id], reject: [items[1].id] });
    expect(d.status).toBe(200);
    const row = (await a.store.objects(id)).find((o) => o.object === "customers")!;
    expect(row.fields.find((f) => f.field === "tax_number")).toMatchObject({ source: "VAT number", transform: "tax_id_15", also: [{ source: "ID number" }] });
    expect(row.fields.some((f) => f.field === "x:CreditRating")).toBe(false);
    expect(row.keep).toEqual({ column: "Status", match: "equals", values: ["Active"] });
    expect(d.body.proposal.items.find((i: { id: string }) => i.id === items[1].id).status).toBe("rejected");
    expect(audits(a).some((x) => x.includes("AI proposals approved"))).toBe(true);
    expect(calls.some((c) => c.startsWith("check:customers"))).toBe(true);

    expect((await call("PUT", `projects/${id}/objects/customers/keep`, { keep: { column: "Nope", match: "equals", values: ["x"] } })).status).toBe(422);
    expect((await call("PUT", `projects/${id}/objects/customers/keep`, { keep: null })).body.keep).toBeNull();
    expect((await call("PATCH", `projects/${id}/objects/customers`, { fields: [{ field: "tax_number", source: "VAT number", rule: "as_is", transform: "rot13" }] })).status).toBe(422);
  });

  it("puts added fields in the template and finds them again on upload", async () => {
    const id = await newProject({ source_type: "files", access: "files" });
    await call("POST", `projects/${id}/objects/customers/file`, csv(FILE));
    await call("PATCH", `projects/${id}/objects/customers`, { fields: [{ field: "x:CreditRating", source: null, rule: "as_is", target: "CreditRating", label: "Credit rating" }] });
    const t = await call("GET", `projects/${id}/objects/customers/template`);
    expect(t.status).toBe(200);
    await call("POST", `projects/${id}/objects/customers/file`, csv("Number,Name,CreditRating\nC-1,Alpha,A\n"));
    expect((await a.store.objects(id)).find((o) => o.object === "customers")?.fields.find((f) => f.field === "x:CreditRating")?.source).toBe("CreditRating");
  });
});

describe("file headings for groups", () => {
  it("knows a D365 export's group headings, and a re-upload fills a field left empty", async () => {
    const { matchColumns } = await import("../sources/filesMatch");
    const { fillEmpty } = await import("./files");
    const m = matchColumns("customer_groups", ["Customer group", "Description", "Terms of payment", "Company"]);
    expect(m.code).toBe("Customer group");
    expect(m.name).toBe("Description");
    expect(matchColumns("customers", ["Customer account", "Organization name"]).name).toBe("Organization name");
    const filled = fillEmpty("customer_groups", [{ field: "code", source: null, rule: "empty" }, { field: "name", source: null, rule: "fixed", fixed: "X" }], m);
    expect(filled[0]).toMatchObject({ source: "Customer group", rule: "as_is" });
    expect(filled[1]).toMatchObject({ rule: "fixed", fixed: "X" });
  });
});

describe("file headings for a D365 customer export", () => {
  it("takes Customer account and Organization name over the party's Number and Name", async () => {
    const { matchColumns } = await import("../sources/filesMatch");
    const m = matchColumns("customers", ["Company", "Customer account", "Organization name", "Number", "Name", "Customer group"]);
    expect(m.number).toBe("Customer account");
    expect(m.name).toBe("Organization name");
    expect(matchColumns("customers", ["No.", "Name"]).number).toBe("No.");
  });
});

describe("a copy to several companies", () => {
  it("keeps every new company on the project, the first one as the plain copy", async () => {
    const copy = { old_code: "PCBS", new_code: "x", new_name: "x", currency: "SAR", objects: ["setup"], restart_numbers: true, targets: [{ code: "pcbc", name: "PCBS Contracting", currency: "sar" }, { code: "PCBT", name: "PCBS Trading", currency: "SAR" }] };
    const r = await call("POST", "projects", { name: "Split", kind: "copy", source_type: "fo", target_type: "fo", access: "online", copy });
    expect(r.status).toBe(201);
    const p = (await call("GET", `projects/${r.body.id}`)).body;
    expect(p.project.options).toEqual({ copy_company: "PCBS", copy_targets: [{ code: "PCBC", name: "PCBS Contracting", currency: "SAR" }, { code: "PCBT", name: "PCBS Trading", currency: "SAR" }] });
    expect(p.companies).toEqual([expect.objectContaining({ old_code: "PCBS", new_code: "PCBC", new_name: "PCBS Contracting", new_currency: "SAR", mode: "change" })]);
  });

  it("refuses a split that D365 would refuse, in plain words", async () => {
    const base = { old_code: "PCBS", new_code: "x", new_name: "x", currency: "SAR", objects: ["setup"], restart_numbers: true };
    const go = (targets: unknown[]) => call("POST", "projects", { name: "S", kind: "copy", source_type: "fo", target_type: "fo", access: "online", copy: { ...base, targets } });
    expect((await go([{ code: "PCBC", name: "A", currency: "SAR" }, { code: "pcbc", name: "B", currency: "SAR" }])).body.error).toMatch(/twice/);
    expect((await go([{ code: "PCBS", name: "A", currency: "SAR" }])).body.error).toMatch(/being copied/);
    expect((await go([{ code: "TOOLONG", name: "A", currency: "SAR" }])).body.error).toMatch(/at most 4/);
  });
});
