import { beforeEach, describe, expect, it } from "vitest";
import { OnlineError } from "../contract";
import { answer, load, viewOf } from "../api/building";
import type { ApiDeps } from "../api/deps";
import { loadBuilding } from "../modules/buildInput";
import { buildingWorld, type BuildingWorld } from "./buildingHarness";
import { planReading } from "./evidence";
import { tick } from "./tick";

let w: BuildingWorld;
let d: ApiDeps;
const body = (b: unknown): Request => new Request("https://app.example.com/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const b = () => loadBuilding({ store: w.store, modules: w.modules, now: () => w.clock.now }, w.project);
const fresh = async () => (await w.store.project(w.project.id)) ?? w.project;

/** Answers every blocking question with its first (recommended) answer. */
async function settle(): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    const v = await viewOf(d, await fresh());
    if (!v.card || !v.card.blocks) return;
    await answer(d, w.project.id, body({ card: v.card.id, option: v.card.options[0].id }));
  }
}
const mop = async () => (await b()).picture.items.find((i) => i.id === "ar:mop" && i.company === "NEW1");
const rows = (set: string, co: string) => (w.d365.sets.get(set) ?? []).filter((r) => r.dataAreaId === co);

beforeEach(async () => {
  w = await buildingWorld();
  w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC" }, { Name: "BANK", dataAreaId: "SRC" }]);
  d = { store: w.store, modules: w.modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps } as unknown as ApiDeps;
  await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
  await tick(w.deps, w.project.id, 600_000);
  await settle();
});

describe("writing one set-up list", () => {
  it("is ready before it is loaded, and loads the records into the company, then reads them back", async () => {
    expect((await mop())?.state).toBe("ready");
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    expect(rows("CustomerPaymentMethods", "NEW1").map((r) => r.Name).sort()).toEqual(["BANK", "CASH"]);
    const push = (await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1;
    expect(push).toMatchObject({ state: "done", sent: 2 });
    expect(push?.read_back_at).toBeTruthy();
    expect((await w.modules.step(w.project.id, "ar", "mop"))?.extra.proof?.writable).toBe(true);
    expect((await mop())?.state).toBe("loaded");
    expect((await w.store.runs(w.project.id))[0].status).toBe("done");
  });

  it("reads the company before the first write", async () => {
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const firstPost = w.d365.calls.findIndex((c) => c.method === "POST");
    const lastReadBefore = w.d365.calls.slice(0, firstPost).filter((c) => c.method === "GET" && /CustomerPaymentMethods/.test(c.path) && decodeURIComponent(c.path).includes("'NEW1'"));
    expect(firstPost).toBeGreaterThan(-1);
    expect(lastReadBefore.length).toBeGreaterThan(0);
  });

  it("does not insert twice when the answer to an insert was lost", async () => {
    w.d365.loseAnswerOnPost = 1;
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    expect(rows("CustomerPaymentMethods", "NEW1")).toHaveLength(2);
    expect(w.d365.calls.filter((c) => c.method === "POST" && String(c.body?.Name) === "CASH")).toHaveLength(1);
    expect((await mop())?.state).toBe("loaded");
  });

  it("waits when D365 says 429 and goes on afterwards", async () => {
    let once = true;
    w.d365.before = (m) => {
      if (m === "POST" && once) {
        once = false;
        throw new OnlineError("Too many requests", 429, true, 30);
      }
    };
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    expect(rows("CustomerPaymentMethods", "NEW1")).toHaveLength(0);
    expect((await d.store.runs(w.project.id))[0].status).toBe("running");
    w.clock.now = new Date(w.clock.now.getTime() + 40_000);
    await tick(w.deps, w.project.id, 600_000);
    expect(rows("CustomerPaymentMethods", "NEW1")).toHaveLength(2);
  });

  it("stops the run at a refusal, keeps D365's words, and does not send the lists after it", async () => {
    w.d365.refuse = (m, set) => (m === "POST" && set === "CustomerPaymentMethods" ? { status: 400, message: "Method of payment CASH refers to account 1100 that does not exist." } : null);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const run = (await w.store.runs(w.project.id))[0];
    expect(run.status).toBe("stopped");
    expect(run.message).toMatch(/Methods of payment/);
    const push = (await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1;
    expect(push).toMatchObject({ state: "failed", refused_count: 1 });
    expect(push?.refused?.[0].message).toContain("does not exist");
    expect(w.d365.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect((await mop())?.state).toBe("refused");
    expect((await viewOf(d, await fresh())).card?.rule).toBe("refusal");
  });

  it("lets only the read-back decide: a record that is not there afterwards is not loaded", async () => {
    w.d365.refuse = null;
    const original = w.d365.client.bind(w.d365);
    w.d365.client = () => {
      const c = original();
      const post = c.post.bind(c);
      c.post = (async (path: string, bodyIn?: unknown, h?: Record<string, string>) => {
        const r = await post(path, bodyIn, h);
        const list = w.d365.sets.get("CustomerPaymentMethods") ?? [];
        w.d365.sets.set("CustomerPaymentMethods", list.filter((x) => !(x.Name === "BANK" && x.dataAreaId === "NEW1")));
        return r;
      }) as typeof c.post;
      return c;
    };
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const push = (await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1;
    expect(push?.state).toBe("failed");
    expect(push?.read_back_at).toBeNull();
    expect((await mop())?.state).not.toBe("loaded");
  });
});

describe("what the load leaves alone", () => {
  it("never touches a record the new company already has and the plan does not name", async () => {
    w.d365.sets.set("CustomerPaymentMethods", [...(w.d365.sets.get("CustomerPaymentMethods") ?? []), { Name: "OLD", dataAreaId: "NEW1" }]);
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    await settle();
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    expect(w.d365.calls.filter((c) => (c.method === "PATCH" || c.method === "POST") && JSON.stringify(c).includes("OLD"))).toHaveLength(0);
    expect(rows("CustomerPaymentMethods", "NEW1").map((r) => r.Name).sort()).toEqual(["BANK", "CASH", "OLD"]);
  });

  it("updates a record that differs only when the decision keeps the plan", async () => {
    w.d365.sets.set("CustomerPaymentMethods", [
      { Name: "CASH", dataAreaId: "SRC", PaymentType: "Cash" }, { Name: "BANK", dataAreaId: "SRC" }, { Name: "CASH", dataAreaId: "NEW1", PaymentType: "Check" },
    ]);
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    await settle();
    const before = await mop();
    expect(before?.compared?.counts.differs).toBe(1);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    expect(w.d365.calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
    expect(rows("CustomerPaymentMethods", "NEW1").find((r) => r.Name === "CASH")?.PaymentType).toBe("Check");
  });
});
