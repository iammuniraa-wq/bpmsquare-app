import { beforeEach, describe, expect, it } from "vitest";
import { OnlineError } from "../contract";
import { answer, getFloor, getItem, load, viewOf } from "../api/building";
import type { ApiDeps } from "../api/deps";
import { loadBuilding } from "../modules/buildInput";
import { whyStopped } from "./item";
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
    // Both records of the item are tried, so one card names them all.
    expect(push).toMatchObject({ state: "failed", refused_count: 2 });
    expect(push?.refused?.[0].message).toContain("does not exist");
    expect(w.d365.calls.filter((c) => c.method === "POST" && /CustomerPaymentMethods/.test(c.path))).toHaveLength(2);
    expect(w.d365.calls.filter((c) => c.method === "POST" && !/CustomerPaymentMethods/.test(c.path))).toHaveLength(0);
    expect((await mop())?.state).toBe("refused");
    const card = (await viewOf(d, await fresh())).card;
    expect(card?.rule).toBe("refusal");
    expect(card?.why).toContain("does not exist");
    // The writer keeps the key in lower case: the item still shows each refused record with D365's words.
    const detail = await getItem(d, w.project.id, "ar", "mop", new URL("https://x/?company=NEW1"));
    expect(detail.counts.refused).toBe(2);
    expect(detail.rows.filter((r) => r.state === "refused").every((r) => /does not exist/.test(r.message ?? ""))).toBe(true);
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
    // Never a dead end: the missing record is a refused record with a plain line, and a card to answer.
    expect(push?.refused?.[0]).toMatchObject({ key: "BANK", message: "Written, but not found in D365", kind: "unknown" });
    expect((await w.store.runs(w.project.id))[0].status).toBe("stopped");
    const card = (await viewOf(d, await fresh())).card;
    expect(card).toMatchObject({ rule: "refusal", records: 1 });
    expect(card?.options.map((o) => o.id)).toEqual(["retry", "skip"]);
  });

  it("reads the list again with the compared fields: a value D365 changed is a refusal that names the field", async () => {
    w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC", PaymentType: "Cash" }, { Name: "BANK", dataAreaId: "SRC", PaymentType: "Bank" }]);
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    await settle();
    const original = w.d365.client.bind(w.d365);
    w.d365.client = () => {
      const c = original();
      const post = c.post.bind(c);
      c.post = (async (path: string, bodyIn?: unknown, h?: Record<string, string>) => {
        const r = await post(path, bodyIn, h);
        for (const x of w.d365.sets.get("CustomerPaymentMethods") ?? []) if (x.dataAreaId === "NEW1" && x.Name === "BANK") x.PaymentType = "Other";
        return r;
      }) as typeof c.post;
      return c;
    };
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const push = (await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1;
    expect(push).toMatchObject({ state: "failed", read_back_at: null, refused_count: 1 });
    expect(push?.refused?.[0]).toMatchObject({ key: "BANK", message: "Written, but D365 shows other values: PaymentType" });
    expect((await mop())?.state).toBe("refused");
  });

  it("stores the new reading, so the counts are right after a load", async () => {
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const ev = (await w.modules.evidences(w.project.id))["ar:mop"];
    expect(ev.there["test:NEW1"].count).toBe(2);
    expect((await mop())?.compared?.counts).toMatchObject({ new: 0, same: 2, differs: 0 });
  });
});

describe("refused records", () => {
  const many = (n: number) => Array.from({ length: n }, (_v, i) => ({ Name: `M${String(i).padStart(2, "0")}`, dataAreaId: "SRC" }));
  const again = async (rowsIn: Record<string, string>[]) => {
    w.d365.sets.set("CustomerPaymentMethods", rowsIn);
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    await settle();
  };

  it("are all collected, so a bad item is one card and not one per record", async () => {
    await again(many(18));
    w.d365.refuse = (m, set) => (m === "POST" && set === "CustomerPaymentMethods" ? { status: 400, message: "Account 1100 does not exist." } : null);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const push = (await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1;
    expect(push).toMatchObject({ state: "failed", refused_count: 18 });
    expect(push?.refused).toHaveLength(18);
    expect((await w.store.runs(w.project.id))[0].status).toBe("stopped");
    const v = await viewOf(d, await fresh());
    expect(v.card).toMatchObject({ rule: "refusal", records: 18 });
  });

  it("stop the item after 25 of them", { timeout: 90_000 }, async () => {
    await again(many(27));
    w.d365.refuse = (m, set) => (m === "POST" && set === "CustomerPaymentMethods" ? { status: 400, message: "Account 1100 does not exist." } : null);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const push = (await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1;
    expect(push?.refused_count).toBe(25);
    expect(w.d365.calls.filter((c) => c.method === "POST")).toHaveLength(25);
  });

  it("stop the item at once when the user has no right to write", async () => {
    await again(many(5));
    w.d365.refuse = (m, set) => (m === "POST" && set === "CustomerPaymentMethods" ? { status: 403, message: "Not authorized to create this record." } : null);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    expect(w.d365.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect((await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1?.refused?.[0].kind).toBe("rights");
  });
});

describe("an item that is no longer ready when its turn comes", () => {
  it("stops the run at it with a message, so its card shows, and nothing above it is sent", async () => {
    w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC", PaymentType: "Cash" }, { Name: "BANK", dataAreaId: "SRC" }]);
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    await settle();
    // D365 gains a record with other values after the reading the answers were made on.
    w.d365.sets.set("CustomerPaymentMethods", [...(w.d365.sets.get("CustomerPaymentMethods") ?? []), { Name: "CASH", dataAreaId: "NEW1", PaymentType: "Check" }]);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const run = (await w.store.runs(w.project.id))[0];
    expect(run.status).toBe("stopped");
    expect(run.message).toMatch(/Stopped at Methods of payment/);
    expect(w.d365.calls.filter((c) => c.method === "POST" || c.method === "PATCH")).toHaveLength(0);
    expect((await viewOf(d, await fresh())).card?.rule).toBe("differs");
  });

  it("passes silently when the item is legitimately not loaded", () => {
    const built = (state: string) => ({ picture: { effects: [], items: [{ id: "ar:mop", company: "NEW1", state }] } }) as never;
    for (const s of ["off", "na", "shared", "hand", "checked"]) expect(whyStopped(built(s), "ar", "mop", "NEW1")).toBeNull();
    expect(whyStopped(built("asks"), "ar", "mop", "NEW1")).toMatch(/needs an answer/);
    expect(whyStopped({ picture: { effects: [], items: [{ id: "ar:mop", company: "NEW1", state: "loading", compared: { counts: { differs: 1 } } }] } } as never, "ar", "mop", "NEW1")).toMatch(/needs an answer/);
    expect(whyStopped({ picture: { effects: [], items: [] } } as never, "ar", "mop", "NEW1")).toBeNull();
  });
});

describe("answered questions on a floor", () => {
  it("may all be changed while nothing of them is in D365, not only the newest", async () => {
    const floor = await getFloor(d, w.project.id, "ar", new URL("https://x/?company=NEW1"));
    const answered = floor.cards.filter((c) => c.answered !== null);
    expect(answered.length).toBeGreaterThanOrEqual(2);
    expect(answered.every((c) => c.may_change)).toBe(true);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    expect((await getFloor(d, w.project.id, "ar", new URL("https://x/?company=NEW1"))).cards.filter((c) => c.answered !== null).every((c) => !c.may_change)).toBe(true);
  });
});

describe("a load as the screen sees it", () => {
  it("says what it is on while it works, and says it waits when D365 asks to wait, without the ready count dropping", async () => {
    const before = await viewOf(d, await fresh());
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    const started = await viewOf(d, await fresh(), { company: "NEW1" });
    expect(started.run?.state).toBe("running");
    expect(started.run?.item).not.toBeNull();
    expect(started.run?.floor).not.toBeNull();
    expect(started.ready).toBe(before.ready);
    let once = true;
    w.d365.before = (m) => {
      if (m === "POST" && once) {
        once = false;
        throw new OnlineError("Too many requests", 429, true, 30);
      }
    };
    await tick(w.deps, w.project.id, 600_000);
    const waiting = await viewOf(d, await fresh(), { company: "NEW1" });
    expect(waiting.run).toMatchObject({ state: "waiting", item: "ar:mop", floor: "ar" });
    expect(waiting.run?.wait_s).toBeGreaterThan(20);
    expect(waiting.ready).toBe(before.ready);
    w.clock.now = new Date(w.clock.now.getTime() + 40_000);
    await tick(w.deps, w.project.id, 600_000);
    expect((await viewOf(d, await fresh())).run).toBeNull();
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

describe("keeping the plan for a record D365 already has", () => {
  /** Answers every blocking question with its first answer, except a "differs" question, which takes the plan's values. */
  async function settlePlan(): Promise<void> {
    for (let i = 0; i < 40; i += 1) {
      const v = await viewOf(d, await fresh());
      if (!v.card || !v.card.blocks) return;
      await answer(d, w.project.id, body({ card: v.card.id, option: v.card.rule === "differs" ? "plan" : v.card.options[0].id }));
    }
  }
  const prime = async (source: Record<string, string>[], target: Record<string, string>[]) => {
    w.d365.sets.set("CustomerPaymentMethods", [...source, ...target]);
    await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
    await tick(w.deps, w.project.id, 600_000);
    await settlePlan();
  };

  it("sends one PATCH with only the field that differs, then reads it back", async () => {
    await prime([{ Name: "CASH", dataAreaId: "SRC", PaymentType: "Cash" }, { Name: "BANK", dataAreaId: "SRC" }], [{ Name: "CASH", dataAreaId: "NEW1", PaymentType: "Check" }]);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const patches = w.d365.calls.filter((c) => c.method === "PATCH");
    expect(patches).toHaveLength(1);
    expect(patches[0].body).toEqual({ PaymentType: "Cash" });
    expect(decodeURIComponent(patches[0].path)).toContain("Name='CASH'");
    expect(rows("CustomerPaymentMethods", "NEW1").find((r) => r.Name === "CASH")?.PaymentType).toBe("Cash");
    expect(w.d365.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect((await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1).toMatchObject({ state: "done", sent: 1, updated: 1 });
    expect((await mop())?.state).toBe("loaded");
  });

  it("refuses to call it loaded when D365 shows the old value after the update", async () => {
    await prime([{ Name: "CASH", dataAreaId: "SRC", PaymentType: "Cash" }], [{ Name: "CASH", dataAreaId: "NEW1", PaymentType: "Check" }]);
    const original = w.d365.client.bind(w.d365);
    w.d365.client = () => {
      const c = original();
      c.patch = (async () => ({})) as typeof c.patch;
      return c;
    };
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    const push = (await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1;
    expect(push).toMatchObject({ state: "failed", updated: 1 });
    expect(push?.refused?.[0].message).toBe("Written, but D365 shows other values: PaymentType");
  });

  it("resumes an item that sends new records and updates, in the middle, without sending anything twice", async () => {
    await prime(
      [{ Name: "CASH", dataAreaId: "SRC", PaymentType: "Cash" }, { Name: "BANK", dataAreaId: "SRC" }, { Name: "WIRE", dataAreaId: "SRC" }],
      [{ Name: "CASH", dataAreaId: "NEW1", PaymentType: "Check" }],
    );
    let cut = true;
    w.d365.before = (m) => {
      if (m === "PATCH" && cut) {
        cut = false;
        throw new OnlineError("The request timed out", 504, true);
      }
    };
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
    expect(rows("CustomerPaymentMethods", "NEW1").map((r) => r.Name).sort()).toEqual(["BANK", "CASH", "WIRE"]);
    expect(rows("CustomerPaymentMethods", "NEW1").find((r) => r.Name === "CASH")?.PaymentType).toBe("Check");
    expect((await w.store.runs(w.project.id))[0].status).toBe("running");
    w.clock.now = new Date(w.clock.now.getTime() + 40_000);
    await tick(w.deps, w.project.id, 600_000);
    expect(w.d365.calls.filter((c) => c.method === "POST")).toHaveLength(2);
    expect(rows("CustomerPaymentMethods", "NEW1").find((r) => r.Name === "CASH")?.PaymentType).toBe("Cash");
    expect((await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1).toMatchObject({ state: "done", sent: 2, updated: 1 });
    expect((await w.store.runs(w.project.id))[0].status).toBe("done");
  });
});
