import type { QualityStage } from "./types";

// What is due on the floor today, worked out from the production plan and the checks already passed. Pure.

export const pieceKey = (elementItemId: string, pieceNo: number): string => `${elementItemId}|${pieceNo}`;

export type DueEntry = {
  id: string;
  element_item_id: string;
  piece_no: number;
  status: string;
  plan_date: string;
  cast_at: string | null;
  label: string;
  mould_id: string;
  mould_name: string;
  bay: string | null;
  board: string;
  project_id: string | null;
};
export type DueGroup = {
  key: string;
  stage: "pre_pour" | "demould";
  mould_name: string;
  bay: string | null;
  board: string;
  project_id: string | null;
  pieces: { plan_entry_id: string; label: string }[];
};

const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * Pre-pour: planned or released entries of the day whose piece has no counting pre-pour pass. Demould: cast entries of the last 3 days whose
 * piece has no counting demould pass. One row per mould, stage and project. `passed` holds `${pieceKey}|${stage}`.
 */
export function checksDue(entries: readonly DueEntry[], passed: ReadonlySet<string>, today: string, stages: readonly QualityStage[]): DueGroup[] {
  const groups = new Map<string, DueGroup>();
  const add = (stage: "pre_pour" | "demould", e: DueEntry) => {
    if (!stages.includes(stage) || passed.has(`${pieceKey(e.element_item_id, e.piece_no)}|${stage}`)) return;
    const key = `${e.mould_id}|${stage}|${e.project_id ?? ""}`;
    const g = groups.get(key) ?? { key, stage, mould_name: e.mould_name, bay: e.bay, board: e.board, project_id: e.project_id, pieces: [] };
    if (!g.pieces.some((p) => p.label === e.label)) g.pieces.push({ plan_entry_id: e.id, label: e.label });
    groups.set(key, g);
  };
  for (const e of entries) {
    if (e.plan_date === today && (e.status === "planned" || e.status === "released")) add("pre_pour", e);
    if (e.status === "cast" && e.cast_at) {
      const age = daysBetween(e.cast_at.slice(0, 10), today);
      if (age >= 0 && age < 3) add("demould", e);
    }
  }
  return [...groups.values()].sort((a, b) => a.stage.localeCompare(b.stage) * -1 || a.mould_name.localeCompare(b.mould_name, undefined, { numeric: true }));
}

/** Templates that fit a due group: the stage's ones for the mould's product group, else the ones without a group. */
export function templatesFor<T extends { stage: string; product_group: string | null; active: boolean }>(templates: readonly T[], stage: string, board: string): T[] {
  const fit = templates.filter((t) => t.active && t.stage === stage);
  const own = fit.filter((t) => t.product_group === board);
  return own.length ? own : fit.filter((t) => !t.product_group);
}
