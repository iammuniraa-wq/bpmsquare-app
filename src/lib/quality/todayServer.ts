import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chunk } from "@/lib/erpInsights/pure";
import { loadEntries, loadMouldsByIds } from "@/lib/productionPlan/server";
import { loadPieceEvents, loadSubjects, readFailed } from "./server";
import { checksDue, pieceKey, type DueEntry, type DueGroup } from "./today";
import type { QualityStage } from "./types";

// The production-plan half of Today, and the pieces waiting for release.

export type PlannedGroup = { mould_name: string; pieces: { plan_entry_id: string; label: string }[] };

const shift = (day: string, by: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

export async function planToday(admin: SupabaseClient, tenantId: string, day: string, stages: readonly QualityStage[]): Promise<{ due: DueGroup[]; planned: PlannedGroup[] }> {
  const { entries } = await loadEntries(admin, tenantId, { from: shift(day, -14), to: day });
  const moulds = await loadMouldsByIds(admin, tenantId, entries.map((e) => e.mould_id));
  const due: DueEntry[] = entries.map((e) => {
    const m = moulds.get(e.mould_id);
    return {
      id: e.id, element_item_id: e.element_item_id, piece_no: e.piece_no, status: e.status, plan_date: e.plan_date, cast_at: e.cast_at ?? null,
      label: `${e.sku} #${e.piece_no}`, mould_id: e.mould_id, mould_name: m?.name ?? "—", bay: m?.bay ?? null, board: m?.board ?? "precast", project_id: e.project_id,
    };
  });
  const events = await loadPieceEvents(admin, tenantId, due.map((e) => e.element_item_id));
  const passed = new Set<string>();
  for (const [key, list] of events) for (const ev of list) if (ev.kind === "check" && ev.outcome === "pass") passed.add(`${key}|${ev.stage}`);
  const planned = new Map<string, PlannedGroup>();
  for (const e of due) {
    if (e.plan_date !== day) continue;
    const g = planned.get(e.mould_id) ?? { mould_name: e.mould_name, pieces: [] };
    g.pieces.push({ plan_entry_id: e.id, label: e.label });
    planned.set(e.mould_id, g);
  }
  return { due: checksDue(due, passed, day, stages), planned: [...planned.values()].sort((a, b) => a.mould_name.localeCompare(b.mould_name, undefined, { numeric: true })) };
}

export type ReleaseRow = { key: string; label: string; check_id: string; ref: string | null; project_label: string | null; done_at: string };

/** Pieces whose latest demould check passed in the last 60 days and that have no counting before-delivery pass. */
export async function waitingForRelease(admin: SupabaseClient, tenantId: string, day: string): Promise<ReleaseRow[]> {
  const read = async (stage: string, since: string | null) => {
    let q = admin.from("quality_checks").select("id, ref, project_label, done_at, rfi_status").eq("tenant_id", tenantId).eq("stage", stage).eq("status", "done");
    if (since) q = q.gte("done_at", since);
    const { data, error } = await q.order("done_at", { ascending: false }).limit(500);
    if (error) readFailed(error, "checks");
    return (data ?? []) as { id: string; ref: string | null; project_label: string | null; done_at: string; rfi_status: string }[];
  };
  const since = `${shift(day, -60)}T00:00:00Z`;
  const [demould, delivery] = await Promise.all([read("demould", since), read("before_delivery", since)]);
  const counting = (c: { rfi_status: string }) => c.rfi_status === "none" || c.rfi_status === "accepted";
  const ids = [...demould, ...delivery].map((c) => c.id);
  const subjects = [];
  for (const part of chunk(ids, 200)) subjects.push(...(await loadSubjects(admin, tenantId, "check", part)));
  const keyOf = (s: { element_item_id: string | null; piece_no: number | null; label: string }) =>
    s.element_item_id && s.piece_no ? pieceKey(s.element_item_id, s.piece_no) : s.label.toLowerCase();
  const released = new Set<string>();
  const good = new Set(delivery.filter(counting).map((c) => c.id));
  for (const s of subjects) if (good.has(s.owner_id) && s.outcome === "pass") released.add(keyOf(s));
  const seen = new Set<string>();
  const rows: ReleaseRow[] = [];
  // Newest first: a piece's latest demould check decides.
  for (const c of demould) {
    for (const s of subjects.filter((x) => x.owner_id === c.id)) {
      const key = keyOf(s);
      if (seen.has(key)) continue;
      seen.add(key);
      if (s.outcome === "pass" && counting(c) && !released.has(key)) rows.push({ key, label: s.label, check_id: c.id, ref: c.ref, project_label: c.project_label, done_at: c.done_at });
    }
  }
  return rows;
}
