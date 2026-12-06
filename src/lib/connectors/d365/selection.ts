// Which records one pull reads by id: the "Specific records" box on the Integration middleware page. A saved
// Scope (attributes of the records in the connected system) is scope.ts. Pure and client-safe. Nothing typed by
// a person ever reaches a $filter raw: ids and numbers are matched against strict patterns, field names come
// only from the entity's own configuration (and must be plain identifiers), and every string literal goes
// through odataString().

import type { D365EntityConfig, D365Product } from "./types";
import { odataString } from "./mapping";

export type RunSelection = {
  ids?: string[];
  /** Finance & Operations products only: every item this project uses, found on the project's item requirements. */
  project?: string;
};

/** What an entity can express, so the page can say so before a run instead of after. */
export type SelectionSupport = { numbers: boolean };

export const MAX_SELECT_IDS = 100;
/** Ids per request: a long OR chain would exceed the URL limits of Business Central and some gateways. */
export const IDS_PER_REQUEST = 20;

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A readable number or code: letters, digits and . _ - / # only. No quote, space or operator can get through. */
const NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9._\-/#]{0,59}$/;
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A project number as F&O writes it ("P26/29"): letters, digits and . _ - / and inner spaces, 40 characters at most. */
const PROJECT_RE = /^[A-Za-z0-9][A-Za-z0-9._\-/ ]{0,39}$/;
const PROJECT_ENTRY_RE = /^project:/i;
export const PROJECT_ENTRY_PREFIX = "project:";
/** Where F&O keeps what a project needs, and the two columns that matter. */
export const PROJECT_ITEMS_ENTITY = "ProjectSalesItemRequirements";
/** An item synced this recently is left alone by a project run, so a run that stopped at its time limit continues instead of starting over. */
export const PROJECT_FRESH_MS = 6 * 60 * 60 * 1000;

export const isGuid = (v: string): boolean => GUID_RE.test(v);

type Parsed = { ok: true; select: RunSelection | undefined } | { ok: false; error: string };

/** Check what a request body asked for. Returns the cleaned selection (undefined when it asked for nothing). */
export function parseSelection(input: { ids?: unknown }): Parsed {
  const out: RunSelection = {};
  let project: string | undefined;
  if (input.ids !== undefined && input.ids !== null) {
    if (!Array.isArray(input.ids)) return { ok: false, error: "ids must be a list." };
    const ids: string[] = [];
    for (const raw of input.ids) {
      if (typeof raw !== "string") continue;
      const t = raw.trim().replace(/^\{(.*)\}$/, "$1");
      if (!t) continue;
      if (PROJECT_ENTRY_RE.test(t)) {
        const p = t.slice(PROJECT_ENTRY_PREFIX.length).trim().replace(/\s+/g, " ");
        if (!p) return { ok: false, error: "Type the project number after project:, for example project:P26/29." };
        if (!PROJECT_RE.test(p)) return { ok: false, error: `"${p.slice(0, 24)}" is not a project number. Use letters, digits and . _ - / only.` };
        if (project && project.toLowerCase() !== p.toLowerCase()) return { ok: false, error: "One project at a time." };
        project ??= p;
        continue;
      }
      if (!GUID_RE.test(t) && !NUMBER_RE.test(t)) return { ok: false, error: `"${t.slice(0, 24)}" is not an id or a number.` };
      if (!ids.includes(t)) ids.push(t);
    }
    if (ids.length > MAX_SELECT_IDS) return { ok: false, error: `Up to ${MAX_SELECT_IDS} records at a time.` };
    if (project && ids.length) return { ok: false, error: "A project goes on its own: remove the other ids or run them separately." };
    if (ids.length) out.ids = ids;
    if (project) out.project = project;
  }
  return { ok: true, select: Object.keys(out).length ? out : undefined };
}

// ── What the entity can express ─────────────────────────────────────────────

const numberField = (ec: D365EntityConfig): string | null => (ec.key_field && IDENT_RE.test(ec.key_field) ? ec.key_field : null);
/** Finance & Operations keys are text (the account number itself); the other two products key on a GUID. */
const idIsText = (product: D365Product, ec: D365EntityConfig): boolean => product === "fo" || (!!ec.key_field && ec.key_field === ec.id_field);

export function selectionSupport(product: D365Product, ec: D365EntityConfig | null): SelectionSupport {
  if (!ec) return { numbers: false };
  return { numbers: idIsText(product, ec) || !!numberField(ec) };
}

export type BuiltSelection = {
  /** One $filter per request (ids are split into groups). */
  filters: string[];
  /** What was asked for and could not be applied, in plain words. Never dropped silently. */
  unsupported: string[];
  /** Nothing usable was left, so no request should be made. */
  nothingUsable: boolean;
};

export function buildSelection(product: D365Product, ec: D365EntityConfig, sel: RunSelection): BuiltSelection {
  const unsupported: string[] = [];
  if (!sel.ids?.length) return { filters: [], unsupported, nothingUsable: true };

  const usable: string[] = [];
  const noNumber: string[] = [];
  const idCol = IDENT_RE.test(ec.id_field) ? ec.id_field : null;
  const numCol = numberField(ec);
  for (const t of sel.ids) {
    if (!idCol) continue;
    if (isGuid(t) && !idIsText(product, ec)) usable.push(`${idCol} eq ${t}`);
    else if (!isGuid(t) && idIsText(product, ec)) usable.push(`${idCol} eq ${odataString(t)}`);
    else if (!isGuid(t) && numCol) usable.push(`${numCol} eq ${odataString(t)}`);
    else if (idIsText(product, ec)) usable.push(`${idCol} eq ${odataString(t)}`);
    else noNumber.push(t);
  }
  if (!idCol) unsupported.push("This entity has no usable id field, so single records cannot be read.");
  else if (noNumber.length) {
    unsupported.push(`Numbers cannot be looked up for this entity (${noNumber.slice(0, 3).join(", ")}${noNumber.length > 3 ? ", ..." : ""}); use record ids.`);
  }
  // Asking for named records and getting a broader read would be worse than refusing.
  if (!usable.length) return { filters: [], unsupported, nothingUsable: true };

  const filters: string[] = [];
  for (let i = 0; i < usable.length; i += IDS_PER_REQUEST) filters.push(`(${usable.slice(i, i + IDS_PER_REQUEST).join(" or ")})`);
  return { filters, unsupported, nothingUsable: false };
}

// ── Items of a project ──────────────────────────────────────────────────────

/** The $filter that reads one project's item requirements. The number is re-checked here, not trusted from the caller. */
export function projectItemsFilter(project: string): string {
  if (!PROJECT_RE.test(project)) throw new Error("Not a project number.");
  return `ProjectId eq ${odataString(project)}`;
}

/** Adds the item of one requirement row to the set, ignoring rows without one. Returns the set for chaining. */
export function addProjectItem(into: Set<string>, row: Record<string, unknown>): Set<string> {
  const id = typeof row.ItemId === "string" ? row.ItemId.trim() : "";
  if (id && id.length <= 60) into.add(id);
  return into;
}

/** True when a link was written within the freshness window (and not in the future). */
export function isFreshLink(syncedAt: string | null | undefined, nowMs: number, windowMs: number = PROJECT_FRESH_MS): boolean {
  if (!syncedAt) return false;
  const t = Date.parse(syncedAt);
  return Number.isFinite(t) && t <= nowMs + 60_000 && nowMs - t < windowMs;
}

/** Splits a project's items into those still to read and those a previous run already brought in (`isFresh`). */
export function splitProjectItems(items: readonly string[], isFresh: (item: string) => boolean): { pending: string[]; fresh: string[] } {
  const pending: string[] = [];
  const fresh: string[] = [];
  for (const i of items) (isFresh(i) ? fresh : pending).push(i);
  return { pending, fresh };
}

/** What the run says about a project: how many entries it lists, how many were read, and the rest in plain words. Null when nothing needs saying. */
export function projectCoverageLine(project: string, listed: number, read: number, fresh: number): string | null {
  const left = listed - read - fresh;
  if (left <= 0) return null;
  return `Project ${project} lists ${listed} entries: ${read} read from the ERP${fresh ? `, ${fresh} already up to date from an earlier run` : ""}, ${left} are not released items here (for example special lines) and were left out.`;
}

/** The run's own words for what it read: "3 records by id or number". */
export function describeSelection(sel: RunSelection): string {
  if (sel.project) return `items of project ${sel.project}`;
  return sel.ids?.length ? `${sel.ids.length} record${sel.ids.length === 1 ? "" : "s"} by id or number` : "";
}
