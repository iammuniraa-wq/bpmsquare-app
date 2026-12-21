import type { ProjectRow } from "../contract";
import { MODULES } from "./defs";
import type { ManualItem, ModuleDef, StepDef } from "./types";

// The definitions the building works with (the old view keeps MODULES as they are). In a copy of a company the master and set-up objects that name a `copyAs` are
// entity items: read from the source company, planned per company, written record by record. With two or more companies the journals cannot be divided yet.

const JOURNAL: Record<string, string> = {
  customer_invoices: "Open invoices: not divided between companies yet",
  ledger_balances: "Opening balances: not divided between companies yet",
  ledger_history: "Ledger history: not divided between companies yet",
};

const copies = (p: ProjectRow): boolean => (p.options.start ?? (p.kind === "copy" ? "copy" : "move")) === "copy";

function stepFor(s: StepDef, many: boolean, copy: boolean): StepDef {
  if (copy && s.kind === "object" && s.copyAs) {
    const { copyAs, object: _o, kind: _k, ...rest } = s;
    return { ...rest, kind: "entity", entity: copyAs } as StepDef;
  }
  if (copy && many && s.kind === "object" && JOURNAL[s.object]) {
    const item: ManualItem = { id: "split", label: JOURNAL[s.object], detail: "The cockpit cannot divide these between companies yet. Load them by hand for each company.", d365: "" };
    return { id: s.id, label: s.label, group: s.group, part: s.part, section: s.section, floor: s.floor, after: s.after, on: s.on, kind: "manual", items: [item] } as StepDef;
  }
  return s;
}

export function defsFor(p: ProjectRow): readonly ModuleDef[] {
  const copy = copies(p);
  if (!copy) return MODULES;
  const many = (p.options.copy_targets?.length ?? 0) >= 2;
  return MODULES.map((m) => ({ ...m, steps: m.steps.map((s) => stepFor(s, many, copy)) }));
}

export const stepOfProject = (p: ProjectRow, module: string, step: string): { def: ModuleDef; step: StepDef } | null => {
  const def = defsFor(p).find((m) => m.id === module);
  const s = def?.steps.find((x) => x.id === step);
  return def && s ? { def, step: s } : null;
};
