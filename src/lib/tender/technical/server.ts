import "server-only";
import { aiConfigured } from "@/lib/ai/structured";
import { loadActorNames } from "@/lib/actorNames";
import type { ChangeEntry } from "@/lib/changeLog";
import { resolveCurrency } from "@/lib/currency";
import { resolvePermissions, canEditWorkcenter } from "@/lib/permissions";
import { getAuthUser } from "@/lib/supabase-server";
import { tenantHasFeature } from "@/lib/tenant";
import type { TenderDealRequest } from "@/lib/tender/dealAccess";
import { dealLink, inboxNote, loadNotifyTenant, memberEmails, sendTenderMail } from "@/lib/tender/notify";
import { isMissingSchema, loadSetup, logBidChange, PENDING_TECHNICAL, SETUP_COLUMNS } from "./gate";
import {
  parseActionPatch, parseAction, parseActivity, parseActivityPatch, parseAiReading, parseAssign, parseEntry, parseEntryPatch,
  parseRequirement, parseRequirementPatch, parseSetup, parseSubmissionOp,
} from "./parse";
import { loadPeople } from "./people";
import { ACTION_COLUMNS, ACTIVITY_COLUMNS, ENTRY_COLUMNS, FILE_COLUMNS, REQUIREMENT_COLUMNS, toAction, toActivity, toEntry, toFile, toRequirement } from "./rows";
import { hasTechnical, submissionCheck, suggestOwner, type SubmissionCheck } from "./rules";
import {
  clip, countRows, dbFail, deleteRow, fail, loadRow, mayGovern, nextSortOrder, onlyChanged, ownerProblem, patchChanges, shortTitle, updateRow,
  type BidResult, type BidTable,
} from "./shared";
import {
  BID_ASK_LABEL, BID_LIMITS, BID_SIZE_LABEL, REQUIREMENT_STATUS_LABEL,
  type BidAction, type BidFile, type BidSetup, type RegisterEntry, type RegisterKind, type Requirement, type ScheduleActivity, type TechnicalWorkspace,
} from "./types";

// The reads and writes of the technical bid (migration 0264; docs/design/technical-bid.md). Every function takes the request
// openBidRequest() opened, so the workspace, the deal and the caller are never taken from a body; the screens' routes, the assistant and
// Data Workbench call the same functions. Writes go through the service-role client only after that gate.

export type { BidFailure, BidResult } from "./shared";
export { mayGovern } from "./shared";

const pending = () => fail(503, PENDING_TECHNICAL);
const full = (what: string, cap: number) => fail(409, `A tender can hold ${cap} ${what}`);

async function namesOf(req: TenderDealRequest, ids: readonly (string | null | undefined)[]): Promise<(id: unknown) => string | null> {
  const names = await loadActorNames(req.admin, req.tenantId, ids.filter((x): x is string => !!x));
  return (id) => (typeof id === "string" && id ? names.get(id) ?? "a colleague" : null);
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type Read<T> = { rows: T[]; pending: boolean };

async function listRows<T>(req: TenderDealRequest, table: BidTable, columns: string, order: readonly string[], limit: number): Promise<Read<T>> {
  let query = req.admin.from(table).select(columns).eq("tenant_id", req.tenantId).eq("opportunity_id", req.opp.id);
  for (const column of order) query = query.order(column, { ascending: true });
  const { data, error } = await query.limit(limit);
  if (error) {
    if (isMissingSchema(error)) return { rows: [], pending: true };
    throw new Error(`The technical bid could not be read: ${error.message}`);
  }
  return { rows: (data ?? []) as unknown as T[], pending: false };
}

const listRequirements = (req: TenderDealRequest) => listRows<Requirement>(req, "tender_requirements", REQUIREMENT_COLUMNS, ["sort_order", "created_at"], BID_LIMITS.requirements);
const listFiles = (req: TenderDealRequest) => listRows<BidFile>(req, "tender_bid_files", FILE_COLUMNS, ["kind", "created_at"], BID_LIMITS.files);
const listActions = (req: TenderDealRequest) => listRows<BidAction>(req, "tender_bid_actions", ACTION_COLUMNS, ["created_at", "id"], BID_LIMITS.actions);

/** Everything the technical-bid screens draw. While 0264 is not applied: pending, and every list empty. */
export async function loadWorkspace(req: TenderDealRequest): Promise<TechnicalWorkspace> {
  const [perms, aiOn, tenant, setup] = await Promise.all([
    resolvePermissions(req.supabase, req.tenantId, req.userId, req.role),
    tenantHasFeature(req.supabase, req.tenantId, "ai_assistant"),
    loadNotifyTenant(req.admin, req.tenantId),
    loadSetup(req.admin, req.tenantId, req.opp.id),
  ]);
  const base: TechnicalWorkspace = {
    pending: false, setup: null, can_edit: canEditWorkcenter(perms, "pipeline"), ai_available: aiOn && aiConfigured(),
    currency: req.opp.currency || resolveCurrency(tenant?.config).code,
    requirements: [], actions: [], files: [], activities: [], register: [], people: [], departments: [],
  };
  if (setup.pending) return { ...base, pending: true };
  const [requirements, actions, files, activities, register, people] = await Promise.all([
    listRequirements(req),
    listActions(req),
    listFiles(req),
    listRows<ScheduleActivity>(req, "tender_schedule_activities", ACTIVITY_COLUMNS, ["start_week", "sort_order"], BID_LIMITS.activities),
    listRows<RegisterEntry>(req, "tender_bid_register", ENTRY_COLUMNS, ["kind", "sort_order"], BID_LIMITS.register),
    loadPeople(req),
  ]);
  if ([requirements, actions, files, activities, register].some((r) => r.pending)) return { ...base, pending: true };
  return {
    ...base,
    setup: setup.setup,
    requirements: requirements.rows.map(toRequirement),
    actions: actions.rows.map(toAction),
    files: files.rows.map(toFile),
    activities: activities.rows.map(toActivity),
    register: register.rows.map(toEntry),
    people: people.people,
    departments: people.departments,
  };
}

// ── The kind of bid ─────────────────────────────────────────────────────────────────────────────────────────────────

const NOT_CHOSEN = "Choose what kind of bid this is first";

async function writeSetup(req: TenderDealRequest, patch: Record<string, unknown>): Promise<BidResult<{ setup: BidSetup }>> {
  const { error } = await req.admin.from("tender_bid_setup").update({ ...patch, updated_at: new Date().toISOString() }).eq("tenant_id", req.tenantId).eq("opportunity_id", req.opp.id);
  if (error) return dbFail(error);
  const fresh = await loadSetup(req.admin, req.tenantId, req.opp.id);
  if (fresh.pending) return pending();
  return fresh.setup ? { ok: true, setup: fresh.setup } : fail(409, NOT_CHOSEN);
}

export async function saveSetup(req: TenderDealRequest, input: unknown): Promise<BidResult<{ setup: BidSetup }>> {
  const parsed = parseSetup(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const before = await loadSetup(req.admin, req.tenantId, req.opp.id);
  if (before.pending) return pending();
  const value = parsed.value as unknown as Record<string, unknown>;

  let saved: BidResult<{ setup: BidSetup }>;
  if (before.setup) {
    saved = await writeSetup(req, value);
  } else {
    const { data, error } = await req.admin.from("tender_bid_setup").insert({ ...value, tenant_id: req.tenantId, opportunity_id: req.opp.id }).select(SETUP_COLUMNS).single();
    // Two people started the bid at once: the other row is there now, so this is an edit of it.
    if (error?.code === "23505") saved = await writeSetup(req, value);
    else if (error || !data) return dbFail(error);
    else {
      const row = data as unknown as BidSetup;
      saved = { ok: true, setup: { ...row, pass_mark: row.pass_mark == null ? null : Number(row.pass_mark) } };
    }
  }
  if (!saved.ok) return saved;

  const was = before.setup;
  const changes: ChangeEntry[] = [];
  const note = (field: string, from: unknown, to: unknown) => { if ((from ?? null) !== (to ?? null)) changes.push({ field, from: from ?? null, to: to ?? null }); };
  note("kind of bid", was ? BID_ASK_LABEL[was.ask] : null, BID_ASK_LABEL[saved.setup.ask]);
  note("bid size", was ? BID_SIZE_LABEL[was.size] : null, BID_SIZE_LABEL[saved.setup.size]);
  note("technical pass mark", was?.pass_mark ?? null, saved.setup.pass_mark);
  note("supervision people", was?.supervision_people ?? 0, saved.setup.supervision_people);
  await logBidChange(req, changes);
  return saved;
}

/** Allowing the AI to read this tender's documents is the deal owner's or an admin's call; anyone who can edit may stop it. */
export async function setAiReading(req: TenderDealRequest, input: unknown): Promise<BidResult<{ setup: BidSetup }>> {
  const parsed = parseAiReading(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const { allow } = parsed.value;
  if (allow && !mayGovern(req)) return fail(403, "Only the deal owner or a workspace admin can allow AI reading");
  const { setup, pending: missing } = await loadSetup(req.admin, req.tenantId, req.opp.id);
  if (missing) return pending();
  if (!setup) return fail(409, NOT_CHOSEN);
  if (allow && !(await tenantHasFeature(req.supabase, req.tenantId, "ai_assistant"))) return fail(409, "AI reading needs the AI assistant to be switched on for this workspace");
  if (setup.ai_reading === allow) return { ok: true, setup };
  const saved = await writeSetup(req, { ai_reading: allow, ai_allowed_by: allow ? req.userId : null, ai_allowed_at: allow ? new Date().toISOString() : null });
  if (saved.ok) await logBidChange(req, [{ field: "AI reading of tender documents", from: setup.ai_reading ? "allowed" : "off", to: allow ? "allowed" : "off" }]);
  return saved;
}

// ── Requirements ────────────────────────────────────────────────────────────────────────────────────────────────────

const REQUIREMENT_LABELS = {
  title: "title", points: "points", mandatory: "mandatory", department: "department", owner_user_id: "owner", due_date: "due date",
  status: "status", answer_note: "answer note", source_ref: "source reference", source_page: "source page",
};

async function sourceFileProblem(req: TenderDealRequest, fileId: unknown) {
  if (!fileId) return null;
  const found = await loadRow<{ id: string }>(req, "tender_bid_files", "id", fileId, "Document");
  return found.ok ? null : found;
}

export async function createRequirement(req: TenderDealRequest, input: unknown): Promise<BidResult<{ requirement: Requirement }>> {
  const parsed = parseRequirement(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const value = parsed.value;
  const held = await countRows(req, "tender_requirements");
  if (!held.ok) return held;
  if (held.count >= BID_LIMITS.requirements) return full("requirements", BID_LIMITS.requirements);
  const owner = await ownerProblem(req, [value.owner_user_id]);
  if (owner) return { ok: false, ...owner };
  const source = await sourceFileProblem(req, value.source_file_id);
  if (source) return source;

  const sort = value.sort_order ?? (await nextSortOrder(req, "tender_requirements"));
  const { data, error } = await req.admin.from("tender_requirements")
    .insert({ ...value, sort_order: sort, tenant_id: req.tenantId, opportunity_id: req.opp.id, created_by: req.userId })
    .select(REQUIREMENT_COLUMNS).single();
  if (error || !data) return dbFail(error);
  const requirement = toRequirement(data as unknown as Requirement);
  await logBidChange(req, [{ field: "requirement added", from: null, to: clip(requirement.title) }]);
  return { ok: true, requirement };
}

export async function updateRequirement(req: TenderDealRequest, id: string, input: unknown): Promise<BidResult<{ requirement: Requirement }>> {
  const parsed = parseRequirementPatch(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const found = await loadRow<Requirement>(req, "tender_requirements", REQUIREMENT_COLUMNS, id, "Requirement");
  if (!found.ok) return found;
  const before = toRequirement(found.row) as unknown as Record<string, unknown>;
  const patch = onlyChanged(before, parsed.value as Record<string, unknown>);
  if (Object.keys(patch).length === 0) return { ok: true, requirement: toRequirement(found.row) };
  const owner = await ownerProblem(req, [patch.owner_user_id as string | null | undefined]);
  if (owner) return { ok: false, ...owner };
  const source = await sourceFileProblem(req, patch.source_file_id);
  if (source) return source;
  const saved = await updateRow<Requirement>(req, "tender_requirements", REQUIREMENT_COLUMNS, found.row.id, patch, "Requirement");
  if (!saved.ok) return saved;

  const nameOf = await namesOf(req, [found.row.owner_user_id, patch.owner_user_id as string | null]);
  const shown = (row: Record<string, unknown>) => ({
    ...row,
    ...("owner_user_id" in row ? { owner_user_id: nameOf(row.owner_user_id) } : {}),
    ...("status" in row ? { status: REQUIREMENT_STATUS_LABEL[row.status as Requirement["status"]] } : {}),
  });
  await logBidChange(req, patchChanges(shown(before), shown(patch), REQUIREMENT_LABELS, `requirement "${shortTitle(found.row.title)}"`));
  return { ok: true, requirement: toRequirement(saved.row) };
}

export async function deleteRequirement(req: TenderDealRequest, id: string): Promise<BidResult> {
  const found = await loadRow<{ id: string; title: string }>(req, "tender_requirements", "id, title", id, "Requirement");
  if (!found.ok) return found;
  const gone = await deleteRow(req, "tender_requirements", found.row.id);
  if (!gone.ok) return gone;
  await logBidChange(req, [{ field: "requirement removed", from: clip(found.row.title), to: null }]);
  return { ok: true };
}

// ── The breakdown ───────────────────────────────────────────────────────────────────────────────────────────────────

/** A requirement made from an accepted `requirement` line of the breakdown, keeping where it came from. */
async function requirementFrom(req: TenderDealRequest, action: BidAction, owner: string | null, sort: number): Promise<BidResult<{ requirement: Requirement }>> {
  const { data, error } = await req.admin.from("tender_requirements").insert({
    tenant_id: req.tenantId, opportunity_id: req.opp.id, title: action.title.slice(0, 200), points: action.points ?? 0, mandatory: action.mandatory,
    department: action.department, owner_user_id: owner, due_date: action.due_date, status: "todo", source_file_id: action.source_file_id,
    source_page: action.source_page, sort_order: sort, created_by: req.userId,
  }).select(REQUIREMENT_COLUMNS).single();
  if (error || !data) return dbFail(error);
  return { ok: true, requirement: toRequirement(data as unknown as Requirement) };
}

export async function createAction(req: TenderDealRequest, input: unknown): Promise<BidResult<{ action: BidAction }>> {
  const parsed = parseAction(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const held = await countRows(req, "tender_bid_actions");
  if (!held.ok) return held;
  if (held.count >= BID_LIMITS.actions) return full("breakdown items", BID_LIMITS.actions);
  const owner = await ownerProblem(req, [parsed.value.owner_user_id]);
  if (owner) return { ok: false, ...owner };
  const { data, error } = await req.admin.from("tender_bid_actions")
    .insert({ ...parsed.value, tenant_id: req.tenantId, opportunity_id: req.opp.id, status: "open", created_via: "person", created_by: req.userId })
    .select(ACTION_COLUMNS).single();
  if (error || !data) return dbFail(error);
  const action = toAction(data as unknown as BidAction);
  await logBidChange(req, [{ field: "breakdown item added", from: null, to: clip(action.title) }]);
  return { ok: true, action };
}

const ACTION_LABELS = { kind: "kind", title: "title", detail: "detail", owner_user_id: "owner", department: "department", due_date: "due date", points: "points", mandatory: "mandatory", status: "status" };
const UNDECIDED: readonly BidAction["status"][] = ["suggested", "dismissed"];

/** Edits or decides one line. Accepting a suggested (or dismissed) `requirement` line makes the requirement, exactly as assigning it does. */
export async function updateAction(req: TenderDealRequest, id: string, input: unknown): Promise<BidResult<{ action: BidAction }>> {
  const parsed = parseActionPatch(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const found = await loadRow<BidAction>(req, "tender_bid_actions", ACTION_COLUMNS, id, "Item");
  if (!found.ok) return found;
  const current = toAction(found.row);
  const before = current as unknown as Record<string, unknown>;
  const patch = onlyChanged(before, parsed.value as Record<string, unknown>);
  if (Object.keys(patch).length === 0) return { ok: true, action: current };
  const owner = await ownerProblem(req, [patch.owner_user_id as string | null | undefined]);
  if (owner) return { ok: false, ...owner };

  const next = { ...current, ...(patch as Partial<BidAction>) };
  const deciding = "status" in patch && UNDECIDED.includes(current.status);
  const makes = deciding && patch.status !== "dismissed" && next.kind === "requirement" && !current.requirement_id;
  if (makes) {
    const held = await countRows(req, "tender_requirements");
    if (!held.ok) return held;
    if (held.count >= BID_LIMITS.requirements) return full("requirements", BID_LIMITS.requirements);
  }
  const write = {
    ...patch,
    ...(makes ? { status: "done" } : {}),
    ...("status" in patch ? { decided_by: req.userId, decided_at: new Date().toISOString() } : {}),
  };
  const saved = await updateRow<BidAction>(req, "tender_bid_actions", ACTION_COLUMNS, current.id, write, "Item");
  if (!saved.ok) return saved;
  let action = toAction(saved.row);

  if (makes) {
    const made = await requirementFrom(req, action, action.owner_user_id, await nextSortOrder(req, "tender_requirements"));
    if (!made.ok) {
      await updateRow<BidAction>(req, "tender_bid_actions", ACTION_COLUMNS, current.id, { status: current.status, decided_by: null, decided_at: null }, "Item");
      return made;
    }
    const linked = await updateRow<BidAction>(req, "tender_bid_actions", ACTION_COLUMNS, current.id, { requirement_id: made.requirement.id }, "Item");
    if (!linked.ok) return linked;
    action = toAction(linked.row);
  }

  const nameOf = await namesOf(req, [current.owner_user_id, patch.owner_user_id as string | null]);
  const shown = (row: Record<string, unknown>) => ({ ...row, ...("owner_user_id" in row ? { owner_user_id: nameOf(row.owner_user_id) } : {}) });
  await logBidChange(req, [
    ...patchChanges(shown(before), shown(patch), ACTION_LABELS, `breakdown item "${shortTitle(current.title)}"`),
    ...(makes ? [{ field: "requirement added", from: null, to: clip(action.title) }] : []),
  ]);
  return { ok: true, action };
}

const chunks = <T,>(a: readonly T[], n: number): T[][] => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

/** One inbox note and one e-mail to each person given work. Best effort: the work is already assigned, nothing here fails the request. */
async function tellAssignees(req: TenderDealRequest, actions: readonly BidAction[]): Promise<number> {
  const work = new Map<string, BidAction[]>();
  for (const a of actions) {
    if (a.owner_user_id && a.owner_user_id !== req.userId) work.set(a.owner_user_id, [...(work.get(a.owner_user_id) ?? []), a]);
  }
  if (work.size === 0) return 0;
  let told = 0;
  try {
    const [tenant, emails, user] = await Promise.all([loadNotifyTenant(req.admin, req.tenantId), memberEmails(req.admin, req.tenantId, [...work.keys()]), getAuthUser()]);
    const label = `${req.opp.ref ?? ""} ${req.opp.title}`.trim();
    for (const person of emails) {
      const mine = work.get(person.user_id) ?? [];
      const count = `${mine.length} item${mine.length === 1 ? "" : "s"}`;
      const list = mine.slice(0, 20).map((a) => `- ${a.title}${a.due_date ? ` (due ${a.due_date})` : ""}`).join("\n") + (mine.length > 20 ? `\n- and ${mine.length - 20} more` : "");
      try {
        const noted = await inboxNote(req.admin, {
          tenantId: req.tenantId, dealId: req.opp.id, authorId: req.userId, authorEmail: user?.email ?? null,
          body: `Assigned you ${count} on this tender:\n${list}`, mentionEmails: [person.email],
        });
        const mailed = tenant
          ? await sendTenderMail(req.admin, tenant, {
              to: [person.email], subject: `${count} assigned to you on tender ${req.opp.ref ?? req.opp.title}`,
              text: `You have been given work on the tender ${label}.\n\n${list}\n\nOpen it: ${dealLink(tenant, req.opp.id, "?tab=breakdown")}`,
              dealId: req.opp.id, dealLabel: label, actorId: req.userId, actorEmail: user?.email,
            })
          : false;
        if (noted || mailed) told += 1;
      } catch (e) {
        console.error("[technical bid] assignment notification failed", (e as Error).message);
      }
    }
  } catch (e) {
    console.error("[technical bid] assignment notifications failed", (e as Error).message);
  }
  return told;
}

/**
 * Accepts suggested lines and gives each to a person: the one named in `owners`, else the one already on the line, else suggestOwner.
 * A `requirement` line becomes a requirement (and is done); every other kind becomes open. A line already decided is skipped.
 */
export async function assignActions(req: TenderDealRequest, input: unknown): Promise<BidResult<{ actions: BidAction[]; requirements: Requirement[]; notified: number }>> {
  const parsed = parseAssign(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const { ids, owners } = parsed.value;

  const rows: BidAction[] = [];
  for (const part of chunks(ids, 100)) {
    const { data, error } = await req.admin.from("tender_bid_actions").select(ACTION_COLUMNS).eq("tenant_id", req.tenantId).eq("opportunity_id", req.opp.id).in("id", part);
    if (error) return dbFail(error);
    rows.push(...((data ?? []) as unknown as BidAction[]).map(toAction));
  }
  if (rows.length !== ids.length) return fail(404, "An item is not on this tender");
  const given = await ownerProblem(req, Object.values(owners));
  if (given) return { ok: false, ...given };

  const waiting = rows.filter((a) => a.status === "suggested");
  const becoming = waiting.filter((a) => a.kind === "requirement" && !a.requirement_id).length;
  let sort = 0;
  if (becoming > 0) {
    const held = await countRows(req, "tender_requirements");
    if (!held.ok) return held;
    if (held.count + becoming > BID_LIMITS.requirements) return full("requirements", BID_LIMITS.requirements);
    sort = await nextSortOrder(req, "tender_requirements");
  }
  const { people } = await loadPeople(req);
  const members = new Set(people.map((p) => p.user_id));

  const actions: BidAction[] = [];
  const requirements: Requirement[] = [];
  let failed: BidResult<never> | null = null;
  for (const row of waiting) {
    const kept = row.owner_user_id && members.has(row.owner_user_id) ? row.owner_user_id : null;
    const owner = owners[row.id] ?? kept ?? suggestOwner(row.department, people);
    const makes = row.kind === "requirement" && !row.requirement_id;
    // Claimed only while still suggested, so a second press never makes a second requirement.
    const claim = await req.admin.from("tender_bid_actions")
      .update({ status: makes ? "done" : "open", owner_user_id: owner, decided_by: req.userId, decided_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("opportunity_id", req.opp.id).eq("tenant_id", req.tenantId).eq("status", "suggested").select(ACTION_COLUMNS).maybeSingle();
    if (claim.error) { failed = dbFail(claim.error); break; }
    if (!claim.data) continue;
    let action = toAction(claim.data as unknown as BidAction);
    if (makes) {
      const made = await requirementFrom(req, action, owner, Math.min(sort + requirements.length, 1_000_000));
      if (!made.ok) {
        await updateRow<BidAction>(req, "tender_bid_actions", ACTION_COLUMNS, row.id, { status: "suggested", owner_user_id: row.owner_user_id, decided_by: null, decided_at: null }, "Item");
        failed = made;
        break;
      }
      requirements.push(made.requirement);
      const linked = await updateRow<BidAction>(req, "tender_bid_actions", ACTION_COLUMNS, row.id, { requirement_id: made.requirement.id }, "Item");
      if (linked.ok) action = toAction(linked.row);
    }
    actions.push(action);
  }

  // What was assigned before a failure stays assigned, so it is still logged and its people still told.
  if (actions.length > 0) {
    await logBidChange(req, [
      { field: "breakdown items assigned", from: null, to: `${actions.length} item${actions.length === 1 ? "" : "s"}: ${clip(actions.map((a) => a.title).join("; "))}` },
      ...(requirements.length ? [{ field: "requirement added", from: null, to: clip(requirements.map((r) => r.title).join("; ")) }] : []),
    ]);
  }
  const notified = await tellAssignees(req, actions);
  return failed ?? { ok: true, actions, requirements, notified };
}

// ── Schedule ────────────────────────────────────────────────────────────────────────────────────────────────────────

const ACTIVITY_LABELS = { name: "name", start_week: "start week", weeks: "weeks", people: "people", man_hours: "man-hours", equipment: "equipment", source: "source" };

export async function createActivity(req: TenderDealRequest, input: unknown): Promise<BidResult<{ activity: ScheduleActivity }>> {
  const parsed = parseActivity(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const held = await countRows(req, "tender_schedule_activities");
  if (!held.ok) return held;
  if (held.count >= BID_LIMITS.activities) return full("schedule rows", BID_LIMITS.activities);
  const sort = parsed.value.sort_order ?? (await nextSortOrder(req, "tender_schedule_activities"));
  const { data, error } = await req.admin.from("tender_schedule_activities")
    .insert({ ...parsed.value, sort_order: sort, tenant_id: req.tenantId, opportunity_id: req.opp.id })
    .select(ACTIVITY_COLUMNS).single();
  if (error || !data) return dbFail(error);
  const activity = toActivity(data as unknown as ScheduleActivity);
  await logBidChange(req, [{ field: "schedule row added", from: null, to: clip(activity.name) }]);
  return { ok: true, activity };
}

export async function updateActivity(req: TenderDealRequest, id: string, input: unknown): Promise<BidResult<{ activity: ScheduleActivity }>> {
  const parsed = parseActivityPatch(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const found = await loadRow<ScheduleActivity>(req, "tender_schedule_activities", ACTIVITY_COLUMNS, id, "Schedule row");
  if (!found.ok) return found;
  const before = toActivity(found.row) as unknown as Record<string, unknown>;
  const patch = onlyChanged(before, parsed.value as Record<string, unknown>);
  if (Object.keys(patch).length === 0) return { ok: true, activity: toActivity(found.row) };
  const saved = await updateRow<ScheduleActivity>(req, "tender_schedule_activities", ACTIVITY_COLUMNS, found.row.id, patch, "Schedule row");
  if (!saved.ok) return saved;
  await logBidChange(req, patchChanges(before, patch, ACTIVITY_LABELS, `schedule row "${shortTitle(found.row.name)}"`));
  return { ok: true, activity: toActivity(saved.row) };
}

export async function deleteActivity(req: TenderDealRequest, id: string): Promise<BidResult> {
  const found = await loadRow<{ id: string; name: string }>(req, "tender_schedule_activities", "id, name", id, "Schedule row");
  if (!found.ok) return found;
  const gone = await deleteRow(req, "tender_schedule_activities", found.row.id);
  if (!gone.ok) return gone;
  await logBidChange(req, [{ field: "schedule row removed", from: clip(found.row.name), to: null }]);
  return { ok: true };
}

// ── Internal review: department reviews, vendor deviations, risks ───────────────────────────────────────────────────

// The allowance is internal. It is only ever logged under the field `register_amount`, which the outbound change feeds drop; the history
// therefore names an entry in the value, never in another field that carries the figure. The cover text is logged as changed, not copied.
const ENTRY_NOUN: Record<RegisterKind, string> = { review: "department review", deviation: "vendor deviation", risk: "risk" };
const ENTRY_LABELS: Record<string, string> = { kind: "kind", title: "title", department: "department", status: "status", likelihood: "likelihood", impact: "impact", owner_user_id: "owner" };

const amountChange = (title: string, from: number | null, to: number | null): ChangeEntry => ({
  field: "register_amount",
  from: from == null ? null : `${from} (${shortTitle(title)})`,
  to: to == null ? null : `${to} (${shortTitle(title)})`,
});

export async function createEntry(req: TenderDealRequest, input: unknown): Promise<BidResult<{ entry: RegisterEntry }>> {
  const parsed = parseEntry(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const held = await countRows(req, "tender_bid_register");
  if (!held.ok) return held;
  if (held.count >= BID_LIMITS.register) return full("internal review entries", BID_LIMITS.register);
  const owner = await ownerProblem(req, [parsed.value.owner_user_id]);
  if (owner) return { ok: false, ...owner };
  const sort = parsed.value.sort_order ?? (await nextSortOrder(req, "tender_bid_register"));
  const { data, error } = await req.admin.from("tender_bid_register")
    .insert({ ...parsed.value, sort_order: sort, tenant_id: req.tenantId, opportunity_id: req.opp.id, created_by: req.userId })
    .select(ENTRY_COLUMNS).single();
  if (error || !data) return dbFail(error);
  const entry = toEntry(data as unknown as RegisterEntry);
  await logBidChange(req, [
    { field: `${ENTRY_NOUN[entry.kind]} added`, from: null, to: clip(entry.title) },
    ...(entry.amount != null ? [amountChange(entry.title, null, entry.amount)] : []),
  ]);
  return { ok: true, entry };
}

export async function updateEntry(req: TenderDealRequest, id: string, input: unknown): Promise<BidResult<{ entry: RegisterEntry }>> {
  const parsed = parseEntryPatch(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const found = await loadRow<RegisterEntry>(req, "tender_bid_register", ENTRY_COLUMNS, id, "Entry");
  if (!found.ok) return found;
  const current = toEntry(found.row);
  const before = current as unknown as Record<string, unknown>;
  const patch = onlyChanged(before, parsed.value as Record<string, unknown>);
  if (Object.keys(patch).length === 0) return { ok: true, entry: current };
  const owner = await ownerProblem(req, [patch.owner_user_id as string | null | undefined]);
  if (owner) return { ok: false, ...owner };
  const saved = await updateRow<RegisterEntry>(req, "tender_bid_register", ENTRY_COLUMNS, current.id, patch, "Entry");
  if (!saved.ok) return saved;
  const entry = toEntry(saved.row);

  const nameOf = await namesOf(req, [current.owner_user_id, patch.owner_user_id as string | null]);
  const shown = (key: string, value: unknown) => (key === "owner_user_id" ? nameOf(value) : value ?? null);
  const changes: ChangeEntry[] = Object.keys(patch).filter((k) => ENTRY_LABELS[k]).map((k) => ({
    field: `${ENTRY_NOUN[entry.kind]} ${ENTRY_LABELS[k]}`,
    from: clip(shown(k, before[k])),
    to: k === "title" ? clip(patch[k]) : `${shown(k, patch[k]) ?? "none"} (${shortTitle(entry.title)})`,
  }));
  if ("cover" in patch) changes.push({ field: `${ENTRY_NOUN[entry.kind]} cover`, from: null, to: `changed (${shortTitle(entry.title)})` });
  if ("amount" in patch) changes.push(amountChange(entry.title, current.amount, entry.amount));
  await logBidChange(req, changes);
  return { ok: true, entry };
}

export async function deleteEntry(req: TenderDealRequest, id: string): Promise<BidResult> {
  const found = await loadRow<RegisterEntry>(req, "tender_bid_register", ENTRY_COLUMNS, id, "Entry");
  if (!found.ok) return found;
  const entry = toEntry(found.row);
  const gone = await deleteRow(req, "tender_bid_register", entry.id);
  if (!gone.ok) return gone;
  await logBidChange(req, [
    { field: `${ENTRY_NOUN[entry.kind]} removed`, from: clip(entry.title), to: null },
    ...(entry.amount != null ? [amountChange(entry.title, entry.amount, null)] : []),
  ]);
  return { ok: true };
}

// ── Submission ──────────────────────────────────────────────────────────────────────────────────────────────────────

const NOTHING_APPLIES: SubmissionCheck = { applies: false, blockers: [], warnings: [], overridden: false, blocked: false };

async function checkNow(req: TenderDealRequest, setup: BidSetup | null): Promise<{ check: SubmissionCheck; pending: boolean }> {
  if (!hasTechnical(setup)) return { check: NOTHING_APPLIES, pending: false };
  const [requirements, files, actions] = await Promise.all([listRequirements(req), listFiles(req), listActions(req)]);
  if (requirements.pending || files.pending || actions.pending) return { check: NOTHING_APPLIES, pending: true };
  return { check: submissionCheck({ setup, requirements: requirements.rows.map(toRequirement), files: files.rows.map(toFile), actions: actions.rows.map(toAction) }), pending: false };
}

export async function loadSubmission(req: TenderDealRequest): Promise<{ check: SubmissionCheck; pending: boolean }> {
  const found = await loadSetup(req.admin, req.tenantId, req.opp.id);
  if (found.pending) return { check: NOTHING_APPLIES, pending: true };
  return checkNow(req, found.setup);
}

export async function applySubmissionOp(req: TenderDealRequest, input: unknown): Promise<BidResult<{ setup: BidSetup; check: SubmissionCheck }>> {
  const parsed = parseSubmissionOp(input);
  if (!parsed.ok) return fail(422, parsed.error);
  const op = parsed.value;
  if (op.op !== "files_checked" && !mayGovern(req)) {
    return fail(403, op.op === "technical_result" ? "Only the deal owner or a workspace admin can record the technical result" : "Only the deal owner or a workspace admin can override the submission block");
  }
  const { setup, pending: missing } = await loadSetup(req.admin, req.tenantId, req.opp.id);
  if (missing) return pending();
  if (!setup) return fail(409, NOT_CHOSEN);
  if (!hasTechnical(setup)) return fail(409, "This tender has no technical bid");

  const now = new Date().toISOString();
  let patch: Record<string, unknown>;
  let change: ChangeEntry;
  if (op.op === "files_checked") {
    patch = { files_checked_by: op.value ? req.userId : null, files_checked_at: op.value ? now : null };
    change = { field: "attached files checked for prices", from: setup.files_checked_at ? "checked" : "not checked", to: op.value ? "checked" : "not checked" };
  } else if (op.op === "override") {
    const standing = await checkNow(req, setup);
    if (standing.pending) return pending();
    if (standing.check.blockers.length === 0) return fail(409, "Nothing is blocking the submission");
    patch = { override_reason: op.reason, override_by: req.userId, override_at: now };
    change = { field: "submission block overridden", from: standing.check.blockers.map((b) => b.title).join("; "), to: op.reason };
  } else if (op.op === "clear_override") {
    patch = { override_reason: null, override_by: null, override_at: null };
    change = { field: "submission override removed", from: setup.override_reason, to: null };
  } else {
    patch = { technical_result: op.result, technical_result_at: op.result === "pending" ? null : now };
    change = { field: "technical result", from: setup.technical_result, to: op.result };
  }
  const saved = await writeSetup(req, patch);
  if (!saved.ok) return saved;
  await logBidChange(req, [change]);
  const after = await checkNow(req, saved.setup);
  return { ok: true, setup: saved.setup, check: after.check };
}
