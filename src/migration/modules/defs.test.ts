import { describe, expect, it } from "vitest";
import { coverageProblems } from "./coverage";
import { MODULES } from "./defs";
import { isFloorId } from "./floors";
import type { ModuleDef, StepDef } from "./types";

const built = MODULES.filter((m) => m.available);
const ids = (m: ModuleDef): string[] => m.steps.map((s) => `${m.id}:${s.id}`);
const all = new Set<string>(MODULES.flatMap(ids));
const entity = (s: StepDef): s is Extract<StepDef, { kind: "entity" }> => s.kind === "entity";

describe("module definitions", () => {
  it("has unique step ids inside a module", () => {
    for (const m of MODULES) expect(new Set(m.steps.map((s) => s.id)).size, m.id).toBe(m.steps.length);
  });
  it("names real items in after and refs", () => {
    for (const m of built) for (const s of m.steps) {
      for (const a of s.after ?? []) expect(all.has(a), `${m.id}:${s.id} after ${a}`).toBe(true);
      if (entity(s)) for (const r of s.entity.refs ?? []) expect(all.has(r.item), `${m.id}:${s.id} ref ${r.item}`).toBe(true);
    }
  });
  it("has no cycle in after", () => {
    const edges = new Map<string, string[]>(built.flatMap((m) => m.steps.map((s) => [`${m.id}:${s.id}`, (s.after ?? []) as string[]] as const)));
    const state = new Map<string, number>();
    const visit = (n: string): void => {
      if (state.get(n) === 2) return;
      expect(state.get(n), `cycle at ${n}`).not.toBe(1);
      state.set(n, 1);
      for (const a of edges.get(n) ?? []) visit(a);
      state.set(n, 2);
    };
    for (const n of edges.keys()) visit(n);
  });
  it("gives every verified item a set and keys", () => {
    for (const m of built) for (const s of m.steps.filter(entity)) if (s.entity.verified) {
      expect(s.entity.set, `${m.id}:${s.id} set`).toBeTruthy();
      if (s.entity.shape !== "one") expect(s.entity.keys?.length, `${m.id}:${s.id} keys`).toBeGreaterThan(0);
    }
  });
  it("puts every step on a known floor", () => {
    for (const m of built) for (const s of m.steps) if (s.floor) expect(isFloorId(s.floor), `${m.id}:${s.id}`).toBe(true);
  });
  it("has no coverage problems", () => {
    for (const m of built) expect(coverageProblems(m), m.id).toEqual([]);
  });
});

// The lists of the by-hand gaps, as read from a live system on 2026-12-26 (docs/design/migration-d365-facts.md). The names are written here
// because the design documents are not part of the repository.
const GAP_SETS = [
  "LedgerInterCompanyAccounts", "ProjectIntercompanyParameterEntities", "DefaultDescriptions", "TaxParameters", "SalesTaxRegistrationNumbers", "WithholdingTaxCodes", "WithholdingTaxCodeValues",
  "PaymentCalendars", "PaymentCalendarRules", "PaymentCalendarExceptions", "PaymentOriginCodes", "CustomerChargeGroup", "SalesCharges", "CreditManagementBlockExclusionRules",
  "AccountStructureConstraints", "FiscalCalendarsEntity", "FiscalCalendarYears", "FiscalPeriods", "LedgerFiscalPeriodsV2", "DimensionAttributes",
  "ProjectStageRuleSettingEntities", "ProjRevenueProfiles", "ProjRevenueProfileRules", "CustomerRetentionTermSchedules", "ProjValEmplProjTableEntity_DataEntities", "ProjValEmplCategoryTableEntity_DataEntities",
  "ProjectContractLines", "ProjSubBillScheduleTables", "ProjectResources", "WorkerProjectRoles", "ProjWBSActivityEstimates", "PeriodTimesheetWeeks",
];
const NEW_ITEMS = [
  "gl:asc", "gl:fcal", "gl:fy", "gl:fper", "gl:lfp", "gl:interco", "gl:ddesc", "gl:taxpar", "gl:taxreg", "gl:wht", "gl:whtv",
  "ar:chg", "ar:cchg", "ar:rets", "ar:pcal", "ar:pcalx", "ar:pcalc", "ar:origin", "ar:block",
  "pma:stages", "pma:grprev", "pma:grprevr", "pma:interco", "pma:ts", "pma:valw", "pma:valwc", "pma:res", "pma:roles", "pma:brule", "pma:bsch", "pma:actest",
];

describe("the lists that replaced by-hand ticks", () => {
  const byId = new Map(built.flatMap((m) => m.steps.map((s): [string, StepDef] => [`${m.id}:${s.id}`, s])));
  it("are items whose list is in the facts file", () => {
    for (const id of NEW_ITEMS) {
      const s = byId.get(id);
      expect(s && entity(s), id).toBe(true);
      if (s && entity(s)) expect(GAP_SETS, `${id} ${s.entity.set}`).toContain(s.entity.set);
    }
  });
  it("leaves no tick for what is now loaded", () => {
    const ticks = built.flatMap((m) => m.steps.flatMap((s) => (s.kind === "manual" ? s.items.map((i) => `${m.id}:${i.id}`) : [])));
    for (const gone of ["gl:interco", "gl:ddesc", "gl:taxpar", "gl:taxreg", "gl:wht", "ar:pcal", "ar:pcalc", "ar:origin", "ar:chg", "pma:stages", "pma:grprev", "pma:ret", "pma:interco", "pma:ts", "pma:valw", "pma:brule", "pma:sub", "pma:team", "pma:actest"]) expect(ticks, gone).not.toContain(gone);
  });
});
