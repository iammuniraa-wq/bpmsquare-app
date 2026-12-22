import { STAGE_LABEL } from "./words";
import type { Disposition, QualityStage } from "./types";

// The quality state of one piece, worked out from its checks, tests and NCRs. Pure; nothing is stored.

export type PieceState = "not_checked" | "pre_pour_ok" | "cast" | "demould_ok" | "released" | "received" | "on_hold" | "scrapped";
export type PieceEvent =
  | { kind: "check"; stage: QualityStage; outcome: "pass" | "fail"; at: string; ref: string }
  | { kind: "ncr"; open: boolean; hold: boolean; disposition: Disposition | null; ref: string }
  | { kind: "sample"; status: "open" | "passed" | "failed"; ref: string }
  | { kind: "cast" };

export function pieceState(events: readonly PieceEvent[], opts: { holdOnFailedTest: boolean }): { state: PieceState; reasons: string[] } {
  const ncrs = events.filter((e) => e.kind === "ncr");
  const scrapped = ncrs.filter((n) => !n.open && n.disposition === "scrap");
  if (scrapped.length) return { state: "scrapped", reasons: scrapped.map((n) => `${n.ref}: scrapped`) };

  const held = ncrs.filter((n) => n.open && n.hold);
  if (held.length) return { state: "on_hold", reasons: held.map((n) => `${n.ref} is open`) };

  const latest = new Map<QualityStage, Extract<PieceEvent, { kind: "check" }>>();
  for (const e of events) {
    if (e.kind !== "check") continue;
    const seen = latest.get(e.stage);
    if (!seen || e.at > seen.at) latest.set(e.stage, e);
  }
  const failed = [...latest.values()].filter((c) => c.outcome === "fail");
  if (failed.length) return { state: "on_hold", reasons: failed.map((c) => `${c.ref} failed at ${STAGE_LABEL[c.stage].toLowerCase()}`) };

  const cleared = ncrs.some((n) => !n.open && (n.disposition === "rework" || n.disposition === "concession"));
  if (opts.holdOnFailedTest && !cleared) {
    const tests = events.filter((e) => e.kind === "sample").filter((s) => s.status === "failed");
    if (tests.length) return { state: "on_hold", reasons: tests.map((s) => `${s.ref} failed`) };
  }

  const passed = (stage: QualityStage) => latest.get(stage)?.outcome === "pass";
  if (passed("at_site")) return { state: "received", reasons: [] };
  if (passed("before_delivery")) return { state: "released", reasons: [] };
  if (passed("demould")) return { state: "demould_ok", reasons: [] };
  if (passed("casting") || events.some((e) => e.kind === "cast")) return { state: "cast", reasons: [] };
  if (passed("pre_pour") || passed("stressing")) return { state: "pre_pour_ok", reasons: [] };
  return { state: "not_checked", reasons: [] };
}

/** A fail counts from submit on; a pass only when fully signed and no customer inspection is waiting or refused. */
export function checkEvent(
  check: { status: string; stage: QualityStage; rfi_status: string; submitted_at: string | null; ref: string | null },
  subjectOutcome: "pass" | "fail" | null,
): PieceEvent | null {
  if (check.status !== "in_review" && check.status !== "done") return null;
  if (!subjectOutcome || !check.submitted_at) return null;
  if (subjectOutcome === "pass" && (check.status !== "done" || (check.rfi_status !== "none" && check.rfi_status !== "accepted"))) return null;
  return { kind: "check", stage: check.stage, outcome: subjectOutcome, at: check.submitted_at, ref: check.ref ?? "A check" };
}
