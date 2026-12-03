import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canEditWorkcenter, type PermissionSet } from "@/lib/permissions";
import { ROUTES } from "@/lib/constants";
import { actionsEnabled } from "@/lib/actions/registry";
import { claimCard, finishCard, usedResult } from "@/lib/actions/ledger";
import { verifyToken, type TokenPayload } from "@/lib/actions/token";
import { runVia } from "@/lib/actions/via";
import { openBidRequest, PENDING_TECHNICAL } from "@/lib/tender/technical/gate";
import { assignActions, createRequirement, loadWorkspace, updateAction, updateRequirement } from "@/lib/tender/technical/server";
import { parseRequirement, parseRequirementPatch } from "@/lib/tender/technical/parse";
import { hasTechnical } from "@/lib/tender/technical/rules";
import type { TechnicalWorkspace } from "@/lib/tender/technical/types";
import type { TenderDealRequest } from "@/lib/tender/dealAccess";
import { isUuid } from "../objects";
import {
  ACT_ADD, ACT_ASSIGN, ACT_CHANGE, ADD_KEYS, ASSIGN_KEYS, CHANGE_KEYS, beforeHash, hash8, linesHash, selectLines, structureOf, type Selection,
} from "./propose";

// The press of a technical-bid card. The same order of checks as the assistant's other presses:
//   1 the token proves this server showed this person this card, for this workspace, and has not expired; the tender is inside it
//   2 the flags and the Pipeline edit grant are checked now, not as they were when the card was shown
//   3 only the fields the card offered are read, as plain text
//   4 the tender is opened again with openBidRequest (session, workspace, tender, module, edit right); what the card changes must be as it was
//   5 the card id is claimed once
//   6 the technical-bid server function the screens use does the write, marked "via assistant"
// There is no act here that sends a bid, overrides the block, allows AI reading or deletes.

export type PressCtx = {
  admin: SupabaseClient;
  tenantId: string;
  userId: string;
  perms: PermissionSet;
  features: Record<string, boolean | undefined>;
  now?: number;
};

export type PressBody = { card_id?: unknown; token?: unknown; values?: unknown };
export type PressOutcome = { status: number; body: Record<string, unknown> };

const refuse = (status: number, code: string, error: string, extra: Record<string, unknown> = {}): PressOutcome => ({ status, body: { ok: false, code, error, ...extra } });
const STALE = "This changed since the card was shown. Ask me again and I will show a fresh card.";

type Done = { record: { id: string; href: string; label: string }; message: string; details?: string[] };
type Plan = {
  kind: "create" | "update" | "verb";
  route: string;
  params: Record<string, unknown>;
  run: () => Promise<{ ok: true; done: Done } | { ok: false; status: number; error: string }>;
};
type Planned = { ok: true; plan: Plan } | { ok: false; outcome: PressOutcome };

const no = (status: number, code: string, error: string): Planned => ({ ok: false, outcome: refuse(status, code, error) });
const clip = (s: string, max = 80) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const dealHref = (req: TenderDealRequest, tab: string) => `${ROUTES.pipelineDetail(req.opp.id)}?tab=${tab}`;

function planAdd(req: TenderDealRequest, w: TechnicalWorkspace, v: Record<string, string>): Planned {
  if (!hasTechnical(w.setup)) return no(409, "stale", STALE);
  const input = { title: v.title ?? "", points: v.points ?? "", mandatory: v.mandatory === "true", department: v.department ?? "", owner_user_id: v.owner_user_id ?? "", due_date: v.due_date ?? "" };
  const parsed = parseRequirement(input);
  if (!parsed.ok) return no(422, "invalid", parsed.error);
  return {
    ok: true,
    plan: {
      kind: "create", route: `/api/opportunities/${req.opp.id}/technical/requirements`, params: { ...parsed.value },
      run: async () => {
        const r = await createRequirement(req, input);
        if (!r.ok) return r;
        return { ok: true, done: { record: { id: r.requirement.id, href: dealHref(req, "technical"), label: clip(r.requirement.title) }, message: `Requirement added to ${req.opp.ref}` } };
      },
    },
  };
}

function planAssign(req: TenderDealRequest, w: TechnicalWorkspace, v: Record<string, string>, payload: TokenPayload): Planned {
  const tg = payload.tg ?? {};
  const selection: Selection = { mode: tg.mode === "all" ? "all" : "ids", ids: strings(tg.ids), dept: typeof tg.dept === "string" ? tg.dept : "" };
  const rows = selectLines(w.actions, selection);
  if (!rows.length || linesHash(rows) !== payload.bf) return no(409, "stale", STALE);
  const person = w.people.find((p) => p.user_id === v.owner_user_id);
  if (!person) return no(422, "invalid", "Choose who gets them.");
  const waiting = rows.filter((a) => a.status === "suggested").map((a) => a.id);
  const open = rows.filter((a) => a.status === "open" && a.owner_user_id !== person.user_id);
  return {
    ok: true,
    plan: {
      kind: "verb", route: `/api/opportunities/${req.opp.id}/technical/actions/assign`, params: { owner_user_id: person.user_id, ids: rows.map((a) => a.id) },
      run: async () => {
        let requirements = 0;
        let notified = 0;
        if (waiting.length) {
          const r = await assignActions(req, { ids: waiting, owners: Object.fromEntries(waiting.map((id) => [id, person.user_id])) });
          if (!r.ok) return { ...r, error: `${r.error}. Some lines may already be assigned: check the Bid breakdown tab.` };
          requirements = r.requirements.length;
          notified = r.notified;
        }
        for (const line of open) {
          const r = await updateAction(req, line.id, { owner_user_id: person.user_id });
          if (!r.ok) return { ...r, error: `${r.error}. Some lines may already be assigned: check the Bid breakdown tab.` };
        }
        const details = [
          ...(requirements ? [`${plural(requirements, "requirement")} created`] : []),
          ...(notified ? ["They were told by inbox note and e-mail"] : []),
        ];
        return { ok: true, done: { record: { id: req.opp.id, href: dealHref(req, "breakdown"), label: req.opp.ref ?? "the tender" }, message: `Assigned ${plural(rows.length, "line")} to ${person.name}`, details } };
      },
    },
  };
}

function planChange(req: TenderDealRequest, w: TechnicalWorkspace, v: Record<string, string>, payload: TokenPayload, keys: readonly string[]): Planned {
  const rid = payload.tg?.rid;
  const current = w.requirements.find((r) => r.id === rid);
  if (!current || beforeHash(current, keys) !== payload.bf) return no(409, "stale", STALE);
  const patch = Object.fromEntries(keys.filter((k) => v[k] !== undefined).map((k) => [k, v[k]]));
  const parsed = parseRequirementPatch(patch);
  if (!parsed.ok) return no(422, "invalid", parsed.error);
  return {
    ok: true,
    plan: {
      kind: "update", route: `/api/opportunities/${req.opp.id}/technical/requirements/${current.id}`, params: { ...parsed.value },
      run: async () => {
        const r = await updateRequirement(req, current.id, patch);
        if (!r.ok) return r;
        return { ok: true, done: { record: { id: r.requirement.id, href: dealHref(req, "technical"), label: clip(r.requirement.title) }, message: r.requirement.status === "ready" && keys.includes("status") ? "Marked ready" : "Requirement changed" } };
      },
    },
  };
}

export async function pressBidCard(ctx: PressCtx, body: PressBody): Promise<PressOutcome> {
  const cardId = typeof body.card_id === "string" ? body.card_id : "";
  const verified = verifyToken(body.token, { tenantId: ctx.tenantId, userId: ctx.userId, cardId }, ctx.now);
  if (!verified.ok) {
    return verified.reason === "expired"
      ? refuse(410, "expired", "This card has expired. Ask me again and I will show a fresh one.")
      : refuse(403, "token", "This card was not issued to you in this workspace.");
  }
  const payload = verified.payload;
  const [act, dealId = ""] = payload.act.split(":");
  const keys: readonly string[] | null =
    act === ACT_ADD ? ADD_KEYS : act === ACT_ASSIGN ? ASSIGN_KEYS : act === ACT_CHANGE ? strings(payload.tg?.keys).filter((k) => (CHANGE_KEYS as readonly string[]).includes(k)) : null;
  if (!keys || !keys.length || !isUuid(dealId) || payload.tg?.deal !== dealId || payload.h !== structureOf(act, keys)) return refuse(409, "stale", "This card is out of date. Ask me again.");

  const used = await usedResult(ctx.admin, { cardId, tenantId: ctx.tenantId, userId: ctx.userId });
  if (used) return refuse(409, "already_done", "This card has already been used.", { result: used.result });

  const f = ctx.features;
  if (!actionsEnabled(f) || f.technical_bid !== true || f.gcc_tender !== true || f.pipeline !== true || !canEditWorkcenter(ctx.perms, "pipeline")) {
    return refuse(403, "not_allowed", "You are not allowed to do that here.");
  }

  if (!body.values || typeof body.values !== "object" || Array.isArray(body.values)) return refuse(400, "values", "No values were sent.");
  const raw = body.values as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((k) => !keys.includes(k));
  if (unknown.length) return refuse(422, "unknown_field", "A field that is not on the card was sent.", { fields: unknown });
  if (Object.values(raw).some((x) => typeof x !== "string")) return refuse(422, "invalid", "Each field must be plain text.");
  const values = raw as Record<string, string>;

  const opened = await openBidRequest(dealId, true);
  if (!opened.ok) return refuse(opened.status, "not_allowed", opened.status === 404 ? "That tender was not found in this workspace." : opened.error);
  const { req } = opened;
  if (req.tenantId !== ctx.tenantId || req.userId !== ctx.userId) return refuse(403, "token", "This card was not issued to you in this workspace.");
  const w = await loadWorkspace(req);
  if (w.pending) return refuse(503, "unavailable", PENDING_TECHNICAL);

  const planned = act === ACT_ADD ? planAdd(req, w, values) : act === ACT_ASSIGN ? planAssign(req, w, values, payload) : planChange(req, w, values, payload, keys);
  if (!planned.ok) return planned.outcome;
  const { plan } = planned;

  const shown = {
    action: act, object: "technical_bid", summary: payload.sm, deal: req.opp.ref ?? dealId, proposed_keys: Object.keys(payload.pv),
    edited: Object.keys(values).filter((k) => payload.pv[k] !== undefined && payload.pv[k] !== hash8(values[k])),
  };
  const handle = { cardId, tenantId: ctx.tenantId, userId: ctx.userId };
  const claim = await claimCard(ctx.admin, { ...handle, kind: plan.kind, actionKey: act, route: plan.route, card: shown, params: plan.params });
  if (claim.state === "done") return refuse(409, "already_done", "This card has already been used.", { result: claim.result });
  if (claim.state === "unavailable") return refuse(503, "unavailable", "The assistant cannot make changes yet: its setup is not finished in this workspace. Use the tender's own screen instead.");
  if (claim.state === "busy") return refuse(409, "in_progress", "This card is already being processed.");

  try {
    const result = await runVia("assistant", plan.run);
    if (!result.ok) {
      await finishCard(ctx.admin, handle, { status: "failed", result: { error: result.error, status: result.status } });
      return refuse(result.status === 404 ? 422 : result.status >= 500 && result.status !== 503 ? 502 : result.status, "route_refused", result.error);
    }
    const { record, message, details } = result.done;
    await finishCard(ctx.admin, handle, { status: "done", result: { ...record, message, details } });
    return { status: 200, body: { ok: true, record, next: [], message, ...(details?.length ? { details } : {}) } };
  } catch (e) {
    console.error("Assistant technical bid change failed:", e);
    await finishCard(ctx.admin, handle, { status: "failed", result: { error: "That could not be saved." } });
    return refuse(500, "failed", "That could not be saved. Check the tender before trying again.");
  }
}
