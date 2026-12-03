import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminSupabase } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import { fetchAllRows, nameKey, readImportBody } from "@/lib/import/server";
import { summariseUpdate } from "@/lib/import/updateServer";
import { applyFilters } from "@/lib/import/exportServer";
import { coerceBoolean, coerceDate, coerceNumber, matchEnum } from "@/lib/import/validate";
import { boqDwGate } from "@/lib/import/tenderBoqServer";
import { groupRowsByTender } from "@/lib/import/tenderWbsServer";
import type { BoqCtx } from "@/lib/tender/boq/server";
import type { TenderDealRequest } from "@/lib/tender/dealAccess";
import { memberEmails } from "@/lib/tender/notify";
import { listTenders } from "@/lib/tender/server";
import { isMissingSchema, loadSetup, openBidRequest, PENDING_TECHNICAL } from "@/lib/tender/technical/gate";
import {
  parseAction, parseActionPatch, parseActivity, parseActivityPatch, parseEntry, parseEntryPatch, parseRequirement, parseRequirementPatch, type Parsed,
} from "@/lib/tender/technical/parse";
import { ACTION_COLUMNS, ACTIVITY_COLUMNS, ENTRY_COLUMNS, REQUIREMENT_COLUMNS, toAction, toActivity, toEntry, toRequirement } from "@/lib/tender/technical/rows";
import { hasTechnical, isComplex } from "@/lib/tender/technical/rules";
import { createAction, createActivity, createEntry, createRequirement, updateAction, updateActivity, updateEntry, updateRequirement } from "@/lib/tender/technical/server";
import { loadRow, onlyChanged, type BidResult } from "@/lib/tender/technical/shared";
import { BID_LIMITS, type BidAction, type BidSetup, type RegisterEntry, type Requirement, type ScheduleActivity } from "@/lib/tender/technical/types";
import { TENDER_TECHNICAL_SPECS, TENDER_TECHNICAL_UPDATE_KEYS, type TenderTechnicalObjectId } from "./tenderTechnicalSchema";
import type { ExportFilter, ExportResponse, RowOutcome } from "./types";

// The Data Workbench side of the technical bid: one Import, one Export and one Update, shared by its four objects. Nothing here validates a
// value or writes a row of its own: every write is the function the screen's route calls (lib/tender/technical/server.ts), so the limits, the
// member check on an owner, the caps and the change history are the screen's. What this file adds is the reading of a file's text, the tender
// looked up in this workspace, and the screen's own rule about which kind of bid shows which list.
//
// No e-mail and no inbox note is sent: only "Assign" in Bid breakdown (assignActions) tells people, and a file never calls it.

type Row = Record<string, unknown>;
type FileRow = { rowNum: number; values: Record<string, string> };

type Family = {
  columns: string;
  what: string;
  /** Null when this tender's kind of bid shows the list, else why not. */
  hidden: (setup: BidSetup) => string | null;
  convert: (row: Row) => Row;
  limit: number;
  parseNew: (input: Row) => Parsed<unknown>;
  parsePatch: (input: Row) => Parsed<unknown>;
  create: (req: TenderDealRequest, input: Row) => Promise<BidResult<object>>;
  update: (req: TenderDealRequest, id: string, input: Row) => Promise<BidResult<object>>;
  /** What makes two rows of one tender the same on Import. */
  same: (row: Row) => string;
  newDefaults?: Row;
  refuseNew?: (input: Row) => string | null;
  /** Reads the change against the row it changes; may drop a value that only repeats it. Returns why the row is refused. */
  refuseChange?: (input: Row, before: Row) => string | null;
  order: (a: Row, b: Row) => number;
};

const NOT_TECHNICAL = "This tender asks for a commercial bid only, so it has no technical bid";
const byNumber = (...keys: string[]) => (a: Row, b: Row) => {
  for (const k of keys) {
    const d = Number(a[k] ?? 0) - Number(b[k] ?? 0);
    if (d) return d;
  }
  return 0;
};
const byText = (key: string) => (a: Row, b: Row) => String(a[key] ?? "").localeCompare(String(b[key] ?? ""));
const complexTechnical = (list: string) => (setup: BidSetup) =>
  !hasTechnical(setup) ? NOT_TECHNICAL : isComplex(setup) ? null : `${list} is only on a complex bid`;

const FAMILIES: Record<TenderTechnicalObjectId, Family> = {
  tender_requirements: {
    columns: REQUIREMENT_COLUMNS, what: "Requirement", limit: BID_LIMITS.requirements,
    hidden: (setup) => (hasTechnical(setup) ? null : NOT_TECHNICAL),
    convert: (r) => toRequirement(r as unknown as Requirement),
    parseNew: parseRequirement, parsePatch: parseRequirementPatch, create: createRequirement, update: updateRequirement,
    same: (r) => nameKey(String(r.title ?? "")),
    order: byNumber("sort_order"),
  },
  tender_bid_actions: {
    columns: ACTION_COLUMNS, what: "Item", limit: BID_LIMITS.actions,
    hidden: (setup) => (isComplex(setup) ? null : "Bid breakdown is only on a complex bid"),
    convert: (r) => toAction(r as unknown as BidAction),
    parseNew: parseAction, parsePatch: parseActionPatch, create: createAction, update: updateAction,
    same: (r) => `${r.kind}|${nameKey(String(r.title ?? ""))}`,
    // The screen never lets a typed line become a scored requirement.
    refuseNew: (input) => (input.kind === "requirement" ? "Add a requirement with Tender requirements: a line typed here never becomes one" : null),
    refuseChange: (input, before) => {
      if (input.kind === "requirement" && before.kind !== "requirement") return "A line cannot be turned into a requirement. Add it with Tender requirements";
      if (input.status === before.status) delete input.status;
      else if (input.status === "suggested") return "A decided line cannot go back to suggested";
      return null;
    },
    order: byText("created_at"),
  },
  tender_schedule_activities: {
    columns: ACTIVITY_COLUMNS, what: "Schedule row", limit: BID_LIMITS.activities,
    hidden: complexTechnical("Schedule and resources"),
    convert: (r) => toActivity(r as unknown as ScheduleActivity),
    parseNew: parseActivity, parsePatch: parseActivityPatch, create: createActivity, update: updateActivity,
    same: (r) => `${nameKey(String(r.name ?? ""))}|${r.start_week}|${r.weeks}`,
    newDefaults: { source: "import" },
    order: byNumber("start_week", "sort_order"),
  },
  tender_bid_register: {
    columns: ENTRY_COLUMNS, what: "Entry", limit: BID_LIMITS.register,
    hidden: complexTechnical("Internal review"),
    convert: (r) => toEntry(r as unknown as RegisterEntry),
    parseNew: parseEntry, parsePatch: parseEntryPatch, create: createEntry, update: updateEntry,
    same: (r) => `${r.kind}|${nameKey(String(r.title ?? ""))}`,
    refuseChange: (input, before) => {
      if (input.kind !== undefined && input.kind !== before.kind) return "The kind of an entry is not changed by a file";
      delete input.kind;
      return null;
    },
    order: (a, b) => byText("kind")(a, b) || byNumber("sort_order")(a, b),
  },
};

/** The workspace gate of these routes after the module flag: the tender edition, then the same Pipeline view or edit the BOQ objects ask. */
export async function technicalDwGate(
  supabase: SupabaseClient, tenantId: string, userId: string, role: "admin" | "member", mode: "view" | "edit",
): Promise<{ ok: true; ctx: BoqCtx } | { ok: false; response: NextResponse }> {
  if (!(await tenantHasFeature(supabase, tenantId, "gcc_tender"))) return { ok: false, response: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return boqDwGate(supabase, tenantId, userId, role, mode);
}

/** A tender of this workspace opened for writing, and only when its kind of bid shows this list. */
async function openTender(family: Family, oppId: string): Promise<{ ok: true; req: TenderDealRequest } | { ok: false; reason: string }> {
  const opened = await openBidRequest(oppId, true);
  if (!opened.ok) return { ok: false, reason: opened.status === 403 ? opened.error : "This tender could not be opened" };
  const { setup, pending } = await loadSetup(opened.req.admin, opened.req.tenantId, opened.req.opp.id);
  if (pending) return { ok: false, reason: PENDING_TECHNICAL };
  if (!setup) return { ok: false, reason: "Nobody has chosen the kind of bid for this tender yet. Choose it on the tender's Overview" };
  const hidden = family.hidden(setup);
  return hidden ? { ok: false, reason: hidden } : { ok: true, req: opened.req };
}

/** The login e-mails of this workspace's users, both ways. */
async function userEmails(admin: SupabaseClient, tenantId: string): Promise<{ byEmail: Map<string, string>; emailOf: Map<string, string> }> {
  const members = await fetchAllRows<{ user_id: string }>(admin, "tenant_users", "user_id", tenantId);
  const found = await memberEmails(admin, tenantId, members.map((m) => m.user_id));
  return {
    byEmail: new Map(found.map((f) => [f.email.trim().toLowerCase(), f.user_id])),
    emailOf: new Map(found.map((f) => [f.user_id, f.email])),
  };
}

/** Undoes the apostrophe csvCell puts in front of =, +, -, @ so an exported note that starts with a dash is not changed by loading it back. */
const unguard = (v: string): string => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v);

/**
 * The cells of one row as the body the screen's route would have received. Text a value cannot be read from is passed on as it is, so the
 * screen's own parser says what is wrong. An empty cell clears on Update (where a value can be empty) and is left out on Import.
 */
function readCells(
  id: TenderTechnicalObjectId, keys: readonly string[], values: Record<string, string>, emails: Map<string, string> | null, update: boolean,
): { ok: true; input: Row } | { ok: false; reason: string } {
  const input: Row = {};
  for (const field of TENDER_TECHNICAL_SPECS[id].fields) {
    if (!keys.includes(field.key) || !(field.key in values)) continue;
    const raw = unguard(String(values[field.key] ?? ""));
    const owner = field.key === "owner_email";
    const target = owner ? "owner_user_id" : field.key;
    if (!raw.trim()) {
      // A choice, a yes/no and a title cannot be emptied; an empty cell there says nothing.
      if (update && field.type !== "boolean" && !(field.type === "enum" && (field.key === "status" || field.key === "kind"))) input[target] = null;
      continue;
    }
    if (owner) {
      const userId = emails?.get(raw.trim().toLowerCase());
      if (!userId) return { ok: false, reason: `No user of this workspace has the email ${raw.trim()}` };
      input[target] = userId;
    } else if (field.type === "number" || field.type === "integer") input[target] = coerceNumber(raw) ?? raw;
    else if (field.type === "date") input[target] = coerceDate(raw) ?? raw;
    else if (field.type === "boolean") input[target] = coerceBoolean(raw) ?? raw;
    else if (field.type === "enum") input[target] = matchEnum(raw, field.options ?? []) ?? raw;
    else input[target] = raw;
  }
  return { ok: true, input };
}

const wantsOwner = (rows: readonly FileRow[]) => rows.some((r) => r.values.owner_email?.trim());
const noRows = () => NextResponse.json({ error: "No rows provided" }, { status: 400 });

export async function importTechnical(id: TenderTechnicalObjectId, tenantId: string, body: unknown): Promise<NextResponse> {
  const rows = readImportBody(body) as FileRow[] | null;
  if (!rows) return noRows();
  const family = FAMILIES[id];
  const keys = TENDER_TECHNICAL_SPECS[id].fields.filter((f) => !f.exportOnly && !f.updateOnly && f.type !== "ref").map((f) => f.key);

  const admin = createAdminSupabase();
  const outcomes: RowOutcome[] = [];
  const perTender = await groupRowsByTender(admin, tenantId, rows, outcomes);
  const emails = wantsOwner(rows) ? (await userEmails(admin, tenantId)).byEmail : null;

  for (const [oppId, group] of perTender) {
    const failAll = (reason: string) => { for (const r of group) outcomes.push({ rowNum: r.rowNum, status: "failed", reason }); };
    const opened = await openTender(family, oppId);
    if (!opened.ok) { failAll(opened.reason); continue; }
    const { req } = opened;
    const held = await req.admin.from(id).select(family.columns).eq("tenant_id", req.tenantId).eq("opportunity_id", req.opp.id).limit(family.limit);
    if (held.error) { failAll(isMissingSchema(held.error) ? PENDING_TECHNICAL : "The tender's list could not be read"); continue; }
    const seen = new Set(((held.data ?? []) as unknown as Row[]).map((r) => family.same(family.convert(r))));

    for (const r of group) {
      const fail = (reason: string) => outcomes.push({ rowNum: r.rowNum, status: "failed", reason });
      const cells = readCells(id, keys, r.values, emails, false);
      if (!cells.ok) { fail(cells.reason); continue; }
      const input = { ...cells.input, ...family.newDefaults };
      const refused = family.refuseNew?.(input);
      if (refused) { fail(refused); continue; }
      const parsed = family.parseNew(input);
      if (!parsed.ok) { fail(parsed.error); continue; }
      const same = family.same(parsed.value as Row);
      if (seen.has(same)) { outcomes.push({ rowNum: r.rowNum, status: "skipped", reason: "Already on the tender" }); continue; }
      const res = await family.create(req, input);
      if (!res.ok) { fail(res.error); continue; }
      seen.add(same);
      outcomes.push({ rowNum: r.rowNum, status: "inserted" });
    }
  }

  outcomes.sort((a, b) => a.rowNum - b.rowNum);
  return NextResponse.json({
    inserted: outcomes.filter((o) => o.status === "inserted").length,
    skipped: outcomes.filter((o) => o.status === "skipped").length,
    failed: outcomes.filter((o) => o.status === "failed").length,
    outcomes,
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function updateTechnical(id: TenderTechnicalObjectId, tenantId: string, body: unknown): Promise<NextResponse> {
  const rows = readImportBody(body) as FileRow[] | null;
  if (!rows) return noRows();
  const family = FAMILIES[id];
  const keys = TENDER_TECHNICAL_UPDATE_KEYS[id];

  const admin = createAdminSupabase();
  const outcomes: RowOutcome[] = [];
  // Only well-formed ids reach the database: one malformed cell would otherwise fail the whole lookup.
  const ids = [...new Set(rows.map((r) => r.values.id?.trim().toLowerCase()).filter((x): x is string => !!x && UUID.test(x)))];
  const oppById = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await admin.from(id).select("id, opportunity_id").in("id", ids.slice(i, i + 150)).eq("tenant_id", tenantId);
    if (error) {
      if (isMissingSchema(error)) return NextResponse.json({ error: PENDING_TECHNICAL }, { status: 503 });
      console.error("[technical bid] update lookup failed", error.message);
      return NextResponse.json({ error: "The records could not be read" }, { status: 500 });
    }
    for (const row of (data ?? []) as { id: string; opportunity_id: string }[]) oppById.set(row.id, row.opportunity_id);
  }

  const perTender = new Map<string, { rowNum: number; id: string; values: Record<string, string> }[]>();
  for (const { rowNum, values } of rows) {
    const given = values.id?.trim();
    if (!given) { outcomes.push({ rowNum, status: "failed", reason: "Record ID is required to update a row" }); continue; }
    const oppId = oppById.get(given.toLowerCase());
    if (!oppId) { outcomes.push({ rowNum, status: "failed", reason: `No record with id "${given}" found in this workspace` }); continue; }
    if (!keys.some((k) => k in values)) { outcomes.push({ rowNum, status: "skipped", reason: "No mapped columns to update" }); continue; }
    (perTender.get(oppId) ?? perTender.set(oppId, []).get(oppId)!).push({ rowNum, id: given.toLowerCase(), values });
  }

  const emails = wantsOwner(rows) ? (await userEmails(admin, tenantId)).byEmail : null;

  for (const [oppId, group] of perTender) {
    const opened = await openTender(family, oppId);
    if (!opened.ok) {
      for (const r of group) outcomes.push({ rowNum: r.rowNum, status: "failed", reason: opened.reason });
      continue;
    }
    const { req } = opened;
    for (const r of group) {
      const fail = (reason: string) => outcomes.push({ rowNum: r.rowNum, status: "failed", reason });
      const unchanged = () => outcomes.push({ rowNum: r.rowNum, status: "skipped", reason: "No change" });
      // By id AND this deal AND this workspace, read fresh: an earlier row of the file may have changed it.
      const found = await loadRow<Row>(req, id, family.columns, r.id, family.what);
      if (!found.ok) { fail(found.error); continue; }
      const before = family.convert(found.row);
      const cells = readCells(id, keys, r.values, emails, true);
      if (!cells.ok) { fail(cells.reason); continue; }
      const input = cells.input;
      const refused = family.refuseChange?.(input, before);
      if (refused) { fail(refused); continue; }
      if (Object.keys(input).length === 0) { unchanged(); continue; }
      const parsed = family.parsePatch(input);
      if (!parsed.ok) { fail(parsed.error); continue; }
      if (Object.keys(onlyChanged(before, parsed.value as Row)).length === 0) { unchanged(); continue; }
      const res = await family.update(req, r.id, input);
      if (res.ok) outcomes.push({ rowNum: r.rowNum, status: "updated" });
      else fail(res.error);
    }
  }

  outcomes.sort((a, b) => a.rowNum - b.rowNum);
  return NextResponse.json(summariseUpdate(outcomes));
}

const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

/**
 * Every row of the tenders whose kind of bid shows this list on the screen, with its own real id and its tender's Deal ID. The caller has
 * passed the same door the screen's read does (module, tender edition, Pipeline view). The CSV is written by the client through csvCell.
 * A workspace whose migration 0264 is pending exports an empty list.
 */
export async function exportTechnical(id: TenderTechnicalObjectId, tenantId: string, body: unknown): Promise<NextResponse> {
  const filters = (body as { filters?: ExportFilter[] } | null)?.filters ?? [];
  const family = FAMILIES[id];
  const spec = TENDER_TECHNICAL_SPECS[id];

  const admin = createAdminSupabase();
  const [setups, { rows: tenders }, deals, held] = await Promise.all([
    fetchAllRows<BidSetup>(admin, "tender_bid_setup", "opportunity_id, ask, size", tenantId),
    listTenders(admin, tenantId),
    fetchAllRows<{ id: string; ref: string | null }>(admin, "opportunities", "id, ref", tenantId),
    fetchAllRows<Row>(admin, id, family.columns, tenantId),
  ]);
  const tenderIds = new Set(tenders.map((t) => t.opportunity_id));
  const shown = new Set(setups.filter((s) => tenderIds.has(s.opportunity_id) && !family.hidden(s)).map((s) => s.opportunity_id));
  const refOf = new Map(deals.map((d) => [d.id, d.ref ?? ""]));
  const list = held.filter((r) => shown.has(r.opportunity_id as string)).map(family.convert);
  list.sort((a, b) => text(refOf.get(a.opportunity_id as string)).localeCompare(text(refOf.get(b.opportunity_id as string))) || family.order(a, b));

  const emails = list.some((r) => r.owner_user_id) ? (await userEmails(admin, tenantId)).emailOf : new Map<string, string>();
  const rows = list.map((r) => {
    const out: Record<string, string> = { id: text(r.id) };
    for (const field of spec.fields) {
      if (field.key === "tender_ref") out[field.key] = text(refOf.get(r.opportunity_id as string));
      else if (field.key === "owner_email") out[field.key] = text(emails.get(r.owner_user_id as string));
      else out[field.key] = text(r[field.key]);
    }
    return out;
  });

  const typeByKey = new Map(spec.fields.map((f) => [f.key, f.type]));
  return NextResponse.json({ rows: applyFilters(rows, filters, typeByKey) } satisfies ExportResponse);
}
