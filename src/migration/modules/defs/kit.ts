import type { FloorId } from "../floors";
import type { Assist, CoverageItem, CoverageState, EntityDef, EntityField, ManualItem, PrefillRow, Scope, StepDef } from "../types";

export const READ_ON = "2026-12-21";

// UNVERIFIED: the field that names a workflow, its type and its company (only the list and its key were read). One list for every company until the
// company field is read; then `scope` and a match on the type field make the check per company, here once for every floor.
export const WORKFLOW: Assist = { read: { set: "Workflows", scope: "shared", verified: false }, check: { kind: "match", on: ["Name"] }, why: "whyWorkflow" };

const text = (name: string, o: Partial<EntityField> = {}): EntityField => ({ name, label: name.replace(/([a-z0-9])([A-Z])/g, "$1 $2"), type: /Date$/.test(name) ? "date" : "text", ...o });

export type EntitySpec = {
  id: string; label: string; floor?: FloorId; group: string; part?: string; on?: string; section?: string; after?: string[];
  /** The entity as Data management / the metadata service names it. Without it the item stays by hand until the list answers. */
  entity: string;
  alt?: string[];
  /** The OData list. With `keys` it marks the item as read from a live system (facts file). */
  set?: string; keys?: string[]; scope?: Scope; shape?: "list" | "one"; required?: string[]; extra?: EntityField[];
  shared?: boolean; /** true: read on READ_ON; a date: read on that day. */ verified?: boolean | string; write?: "never"; perCompany?: string[]; refs?: EntityDef["refs"]; follows?: EntityDef["follows"]; lines?: EntityDef["lines"]; public?: string;
  signals?: { names: string[]; headings: string[] };
  /** Key fields that D365 lets stay empty, so they are not asked for. */
  optionalKeys?: string[];
  prefill?: PrefillRow[]; tip?: string; journal?: true; splits?: true; cutover?: boolean; keyMax?: number; updateOnly?: true; leaveOut?: EntityDef["leaveOut"]; openOnly?: string;
  personal?: true;
  mayBeEmpty?: EntityDef["mayBeEmpty"]; accounts?: EntityDef["accounts"]; notCopied?: string[]; held?: true;
  rules?: EntityDef["rules"]; masked?: string[]; readWhenOn?: true; numbered?: EntityDef["numbered"];
};

/** One entity step. Key and required fields are the ones the facts file names; the full list is read from D365 by the reading job. */
export function entityStep(s: EntitySpec): StepDef {
  const keys = s.keys ?? [];
  const fields: EntityField[] = [
    ...keys.map((k) => text(k, { key: true, ...(s.optionalKeys?.includes(k) ? {} : { required: true }), ...(s.keyMax ? { max: s.keyMax } : {}) })),
    ...(s.required ?? []).filter((r) => !keys.includes(r)).map((r) => text(r, { required: true })),
    ...(s.extra ?? []),
  ];
  const entity: EntityDef = {
    name: s.entity, public: s.public ?? s.entity, ...(s.alt ? { alt: s.alt } : {}), fields,
    ...(s.set ? { set: s.set } : {}), ...(s.keys ? { keys: s.keys } : {}), ...(s.scope ? { scope: s.scope } : {}), ...(s.shape ? { shape: s.shape } : {}),
    ...(s.shared ? { shared: true } : {}), ...(s.verified ? { verified: s.verified === true ? READ_ON : s.verified } : {}), ...(s.write ? { write: s.write } : {}), ...(s.perCompany ? { perCompany: s.perCompany } : {}),
    ...(s.refs ? { refs: s.refs } : {}), ...(s.follows ? { follows: s.follows } : {}), ...(s.lines ? { lines: s.lines } : {}), ...(s.prefill ? { prefill: s.prefill } : {}), ...(s.journal ? { journal: true as const } : {}), ...(s.splits ? { splits: true as const } : {}), ...(s.updateOnly ? { updateOnly: true as const } : {}), ...(s.leaveOut ? { leaveOut: s.leaveOut } : {}), ...(s.openOnly ? { openOnly: s.openOnly } : {}),
    ...(s.personal ? { personal: true as const } : {}),
    ...(s.mayBeEmpty ? { mayBeEmpty: s.mayBeEmpty } : {}), ...(s.accounts ? { accounts: s.accounts } : {}), ...(s.notCopied ? { notCopied: s.notCopied } : {}), ...(s.held ? { held: true as const } : {}),
    ...(s.rules ? { rules: s.rules } : {}), ...(s.masked ? { masked: s.masked } : {}), ...(s.readWhenOn ? { readWhenOn: true as const } : {}), ...(s.numbered ? { numbered: s.numbered } : {}),
  };
  return {
    id: s.id, kind: "entity", label: s.label, group: s.group, part: s.part, on: s.on, section: s.section, floor: s.floor, after: s.after, signals: s.signals, ...(s.tip ? { tip: s.tip } : {}), ...(s.cutover ? { cutover: true } : {}), entity,
  } as StepDef;
}

export const line = (name: string, set: string, keys: string[], scope?: Scope): NonNullable<EntityDef["lines"]> => ({
  name, public: name, set, keys, ...(scope ? { scope } : {}), verified: READ_ON,
  fields: keys.map((k) => text(k, { key: true, required: true })),
});

export const manualStep = (id: string, label: string, group: string, floor: FloorId | undefined, items: ManualItem[], o: { on?: string; after?: string[] } = {}): StepDef =>
  ({ id, kind: "manual", label, group, floor, items, ...o }) as StepDef;

export const cov = (id: string, label: string, path: string, how: CoverageState): CoverageItem => ({ id, label, path, ...how });
