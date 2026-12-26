import { describe, expect, it } from "vitest";
import { buildingWorld, type BuildingWorld } from "../runner/buildingHarness";
import type { ApiDeps } from "./deps";
import { signoffCompared } from "./signoff";

// The sign-off and the project balances: they hold it back only when there is something to compare.

async function world(): Promise<{ w: BuildingWorld; deps: ApiDeps }> {
  const w = await buildingWorld();
  return { w, deps: { store: w.store, modules: w.modules, userId: "user-1", now: () => w.clock.now, runner: w.deps } as unknown as ApiDeps };
}

async function ledger(w: BuildingWorld, debit: number): Promise<void> {
  await w.store.putRaw(w.project.id, "ledger_balances", [{ old_company: "SRC", old_key: "1", title: "1300", raw: {} }]);
  const [r] = await w.store.records(w.project.id, { object: "ledger_balances", limit: 10 });
  await w.store.updateRecords(w.project.id, [{ id: r.id, data: { account: "1300", debit, credit: 0 }, state: "ready" }]);
}

async function balances(w: BuildingWorld, amount: string): Promise<void> {
  const columns = ["ProjectID", "Kind", "LineNumber", "TransactionDate", "Amount", "LedgerAccount"];
  await w.modules.putRows(w.project.id, "pma", "open", { file_name: "wip.csv", columns, rows: [{ ProjectID: "P1", Kind: "WIP cost", LineNumber: "1", TransactionDate: "2026-12-31", Amount: amount, LedgerAccount: "1300" }] });
  await w.modules.saveStep(w.project.id, "pma", "open", { mapping: columns.map((c) => ({ field: c, source: c, rule: "as_is" as const })), checked: { ready: 1, problems: 0, at: w.clock.now.toISOString(), sample: [] } });
}

describe("the project balances at the sign-off", () => {
  it("hold nothing back without a checked file", async () => {
    const { w, deps } = await world();
    await ledger(w, 100);
    expect(await signoffCompared(deps, w.project)).toBe(true);
  });

  it("hold it back on a difference, and let it through when they agree", async () => {
    const { w, deps } = await world();
    await ledger(w, 100);
    await balances(w, "90");
    expect(await signoffCompared(deps, w.project)).toBe(false);
    await balances(w, "100");
    expect(await signoffCompared(deps, w.project)).toBe(true);
  });

  it("hold nothing back when running projects start at zero", async () => {
    const { w, deps } = await world();
    await ledger(w, 100);
    await balances(w, "90");
    await w.modules.saveAnswer(w.project.id, "pma", { key: "opening", value: "At zero", source: { kind: "user" } }, "user-1");
    expect(await signoffCompared(deps, w.project)).toBe(true);
  });
});
