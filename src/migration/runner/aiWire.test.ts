import { beforeEach, describe, expect, it } from "vitest";
import { answer, load, sayIt, viewOf } from "../api/building";
import type { ApiDeps } from "../api/deps";
import { buildingWorld, type BuildingWorld } from "./buildingHarness";
import { planReading } from "./evidence";
import { tick } from "./tick";

let w: BuildingWorld;
let d: ApiDeps;
const body = (b: unknown): Request => new Request("https://app.example.com/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const fresh = async () => (await w.store.project(w.project.id)) ?? w.project;
const ai = (f: (call: { system: string; prompt: string }) => unknown) => async (call: { system: string; prompt: string }): Promise<unknown> => f(call);

beforeEach(async () => {
  w = await buildingWorld();
  w.d365.sets.set("CustomerPaymentMethods", [{ Name: "CASH", dataAreaId: "SRC" }, { Name: "BANK", dataAreaId: "SRC" }]);
  d = { store: w.store, modules: w.modules, userId: "user-1", seal: (t: string) => t, unseal: (t: string) => t, now: () => w.clock.now, audit: async () => undefined, runner: w.deps } as unknown as ApiDeps;
  await planReading(w.store, w.modules, w.project, { at: w.clock.now.toISOString() });
  await tick(w.deps, w.project.id, 600_000);
});

describe("the type-it bar with AI", () => {
  it("asks the model only when the fixed words find nothing, and only suggests: the answer is a confirm, nothing is stored", async () => {
    let asked = 0;
    let pick = "yes";
    d.ai = ai(() => { asked += 1; return { intent: "choose", option: pick, value: null, floor: null, say: "" }; });
    const v = await viewOf(d, await fresh());
    const known = await sayIt(d, w.project.id, body({ text: "yes", card: v.card?.id }));
    expect(known.did).toBe("answered");
    expect(asked).toBe(0);
    const before = (await w.modules.decisions(w.project.id)).length;
    const next = (await viewOf(d, await fresh())).card;
    pick = next?.options[0].id ?? "";
    const said = await sayIt(d, w.project.id, body({ text: "sounds fine to me, go ahead", card: next?.id }));
    expect(asked).toBe(1);
    expect(said.did).toBe("confirm");
    expect(said.confirm?.option).toBe(pick);
    expect((await w.modules.decisions(w.project.id)).length).toBe(before);
  });

  it("drops an option the card does not have, a floor that does not exist and a failing model", async () => {
    const card = (await viewOf(d, await fresh())).card;
    d.ai = ai(() => ({ intent: "choose", option: "nonsense", value: null, floor: null, say: "" }));
    expect((await sayIt(d, w.project.id, body({ text: "zzz", card: card?.id }))).did).toBe("none");
    d.ai = ai(() => ({ intent: "show", option: null, value: null, floor: "attic", say: "" }));
    expect((await sayIt(d, w.project.id, body({ text: "zzz", card: card?.id }))).did).toBe("none");
    d.ai = ai(() => { throw new Error("model down"); });
    expect((await sayIt(d, w.project.id, body({ text: "zzz", card: card?.id }))).did).toBe("none");
    d.ai = ai(() => ({ intent: "show", option: null, value: null, floor: "ar", say: "" }));
    expect(await sayIt(d, w.project.id, body({ text: "zzz", card: card?.id }))).toMatchObject({ did: "show", floor: "ar" });
  });
});

describe("a refusal the cockpit has no wording for", () => {
  async function stopAtUnknown(): Promise<void> {
    for (let i = 0; i < 40; i += 1) {
      const v = await viewOf(d, await fresh());
      if (!v.card || !v.card.blocks) break;
      await answer(d, w.project.id, body({ card: v.card.id, option: v.card.options[0].id }));
    }
    w.d365.refuse = (method, set) => (method === "POST" && set === "CustomerPaymentMethods" ? { status: 400, message: "Field Zork of record BANK-0001 is odd" } : null);
    await load(d, w.project.id, body({ company: "NEW1", system: "test" }));
    await tick(w.deps, w.project.id, 600_000);
  }

  it("is explained once in one sentence, stored beside the refusal and shown on the card", async () => {
    let asked = 0;
    w.deps.ai = ai((call) => { asked += 1; expect(call.prompt).not.toContain("BANK-0001"); return { sentence: "D365 does not like one of the fields." }; });
    await stopAtUnknown();
    const push = (await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1;
    expect(push?.explained).toBe("D365 does not like one of the fields.");
    expect(asked).toBe(1);
    expect((await viewOf(d, await fresh())).card?.why).toBe("D365 does not like one of the fields.");
  });

  it("never blocks the load when the question fails", async () => {
    w.deps.ai = ai(() => { throw new Error("model down"); });
    await stopAtUnknown();
    const push = (await w.modules.step(w.project.id, "ar", "mop"))?.extra.pushes?.NEW1;
    expect(push?.state).toBe("failed");
    expect(push?.explained ?? null).toBeNull();
    expect((await viewOf(d, await fresh())).card?.rule).toBe("refusal");
  });
});
