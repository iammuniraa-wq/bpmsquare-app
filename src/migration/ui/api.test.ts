import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProjectView } from "../contract";
import { API_BASE, ApiError, TICK_GAP_MS, api, errorText, isServerAction, needsUpdate, paths, request, startTicker } from "./api";
import { sampleView } from "./screens1.fixture";

const busyView = (): ProjectView => sampleView({ activity: { label: "Reading customers", done: 10, total: 100 } });
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

function harness(answers: (() => Promise<ProjectView>)[]) {
  const timers: { fn: () => void; ms: number }[] = [];
  const views: ProjectView[] = [], errors: unknown[] = [];
  let visible = true, calls = 0, running = 0, most = 0;
  const ticker = startTicker({
    tick: async () => {
      calls++; running++; most = Math.max(most, running);
      try { return await (answers.shift() ?? (() => Promise.resolve(sampleView())))(); } finally { running--; }
    },
    onView: (v) => views.push(v),
    onError: (e) => errors.push(e),
    visible: () => visible,
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimer: (h) => { const i = timers.indexOf(h as { fn: () => void; ms: number }); if (i >= 0) timers.splice(i, 1); },
  });
  const fire = async () => { const t = timers.shift(); t?.fn(); await flush(); return t?.ms; };
  return { ticker, timers, views, errors, fire, calls: () => calls, most: () => most, hide: (h: boolean) => { visible = !h; } };
}

describe("the tick loop", () => {
  it("waits three seconds after each answer and stops when the work is done", async () => {
    const h = harness([() => Promise.resolve(busyView()), () => Promise.resolve(sampleView())]);
    expect(h.timers.map((t) => t.ms)).toEqual([TICK_GAP_MS]);
    expect(h.calls()).toBe(0);
    await h.fire();
    expect(h.calls()).toBe(1);
    expect(h.timers.map((t) => t.ms)).toEqual([TICK_GAP_MS]);
    await h.fire();
    expect(h.views).toHaveLength(2);
    expect(h.timers).toHaveLength(0);
  });
  it("never runs two calls at once", async () => {
    let release: (v: ProjectView) => void = () => undefined;
    const h = harness([() => new Promise<ProjectView>((r) => { release = r; })]);
    void h.fire();
    await flush();
    h.ticker.wake();
    h.ticker.wake();
    expect(h.timers).toHaveLength(0);
    expect(h.calls()).toBe(1);
    release(busyView());
    await flush();
    expect(h.most()).toBe(1);
    expect(h.timers).toHaveLength(1);
  });
  it("sleeps while the tab is hidden and goes on when woken", async () => {
    const h = harness([() => Promise.resolve(busyView())]);
    h.hide(true);
    await h.fire();
    expect(h.calls()).toBe(0);
    expect(h.timers).toHaveLength(0);
    h.hide(false);
    h.ticker.wake();
    expect(await h.fire()).toBe(0);
    expect(h.calls()).toBe(1);
  });
  it("stops for good on unmount, also when an answer is still on its way", async () => {
    let release: (v: ProjectView) => void = () => undefined;
    const h = harness([() => new Promise<ProjectView>((r) => { release = r; })]);
    void h.fire();
    await flush();
    h.ticker.stop();
    release(busyView());
    await flush();
    expect(h.views).toHaveLength(0);
    expect(h.timers).toHaveLength(0);
    h.ticker.wake();
    expect(h.timers).toHaveLength(0);
  });
  it("tries again later when the server cannot be reached, and gives up on a refusal", async () => {
    const h = harness([() => Promise.reject(new ApiError("down", 0)), () => Promise.reject(new ApiError("gone", 404))]);
    await h.fire();
    expect(h.errors).toHaveLength(1);
    expect(h.timers[0].ms).toBeGreaterThan(TICK_GAP_MS);
    await h.fire();
    expect(h.errors).toHaveLength(2);
    expect(h.timers).toHaveLength(0);
  });
});

describe("the addresses", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (status: number, body: unknown) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(body === undefined ? "" : JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };
  it("call the contract's paths with the right method", async () => {
    const f = stub(200, {});
    await api.projects();
    await api.saveSystem("p 1", "target_test", { url: "https://x.operations.dynamics.com", directory_id: "d", client_id: "c" });
    await api.testSystem("p1", "source");
    await api.action("p1", "runs");
    await api.tick("p1");
    await api.records("p1", "vendors", { state: "waiting", q: "gulf" });
    await api.saveCompanies("p1", []);
    const seen = f.mock.calls.map(([url, init]) => `${init?.method} ${url}`);
    expect(seen).toEqual([
      `GET ${API_BASE}/projects`, `PUT ${API_BASE}/projects/p%201/systems/target_test`, `POST ${API_BASE}/projects/p1/systems/source/test`, `POST ${API_BASE}/projects/p1/runs`,
      `POST ${API_BASE}/projects/p1/tick`, `GET ${API_BASE}/projects/p1/objects/vendors/records?state=waiting&q=gulf`, `PUT ${API_BASE}/projects/p1/companies`,
    ]);
    expect(String(f.mock.calls[1][1]?.body)).not.toContain("client_secret");
    expect(api.bridgeProgramUrl("p1")).toBe(`${API_BASE}/projects/p1/bridge/program`);
  });
  it("turn an error answer into its message, and know the update that is still needed", async () => {
    stub(503, { error: "An update is needed", needs_update: true });
    const e = await request("GET", "projects").catch((x: unknown) => x);
    expect(needsUpdate(e)).toBe(true);
    expect(errorText(e)).toBe("An update is needed");
    stub(403, undefined);
    expect(errorText(await request("GET", "projects").catch((x: unknown) => x))).toBe("Only an administrator can do this.");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    expect(errorText(await request("GET", "projects").catch((x: unknown) => x))).toMatch(/did not answer/);
  });
  it("keep the first tab out of the address, and know which actions go to the server", () => {
    expect(paths.project("p1")).toBe("/migration/p1");
    expect(paths.project("p1", "over")).toBe("/migration/p1");
    expect(paths.project("p1", "data")).toBe("/migration/p1?tab=data");
    expect(paths.object("p1", "vendors", "values")).toBe("/migration/p1/vendors?tab=values");
    expect(["read", "check", "run", "stop", "sign", "final", "clear"].every(isServerAction)).toBe(true);
    expect(["tab:data", "bridge", "upload", "connect:source", "delete", "none"].some(isServerAction)).toBe(false);
  });
});
