import type { ApprovalStep, ChainStep, NcrStatus } from "./types";

// The approval chain of an NCR. Pure; the chain is snapshotted from the settings at the moment the NCR is sent.

export function canSendForApproval(n: { status: string; disposition: string | null; correction: string | null; root_cause: string | null }): string | null {
  if (n.status !== "open") return "Only an open NCR is sent for approval";
  const missing = [!n.disposition && "a disposition", !n.correction?.trim() && "the correction", !n.root_cause?.trim() && "the root cause"].filter(Boolean);
  return missing.length ? `Fill in ${missing.join(", ")} first` : null;
}

export const startApprovals = (chain: readonly ChainStep[]): ApprovalStep[] =>
  chain.map((c, i) => ({ step: i + 1, label: c.label, user_ids: [...(c.user_ids ?? [])], decision: null, decided_by: null, decided_name: null, decided_at: null, comment: null }));

export const nextStep = (steps: readonly ApprovalStep[]): ApprovalStep | null => steps.find((s) => s.decision === null) ?? null;

export const mayDecide = (step: ApprovalStep, userId: string, role: string): boolean =>
  step.user_ids.length ? step.user_ids.includes(userId) : role === "admin";

/** A rejection sends the NCR back to open and empties the chain; the last approval closes it. */
export function applyDecision(
  steps: readonly ApprovalStep[],
  step: number,
  decision: "approved" | "rejected",
  who: { userId: string; name: string },
  comment: string | null,
  now: string,
): { steps: ApprovalStep[]; status: Extract<NcrStatus, "in_approval" | "closed" | "open"> } {
  if (decision === "rejected") return { steps: [], status: "open" };
  const next = steps.map((s) => (s.step === step ? { ...s, decision, decided_by: who.userId, decided_name: who.name, decided_at: now, comment } : s));
  return { steps: next, status: nextStep(next) ? "in_approval" : "closed" };
}
