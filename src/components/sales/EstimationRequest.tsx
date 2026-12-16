"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input, Select, Textarea } from "@/components/ui/Input";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { ESTIMATION_NOTE_MAX, type EstimationView } from "@/lib/sales/estimationRequest";

// Send to estimation (0278) on the deal page: the header button and its side panel, the "Estimate ready" button for the estimator,
// and the Estimation fact. The server decides who may do what (EstimationView.can*); these only draw it.

type Member = { user_id: string; name: string | null; email: string | null };
const fmtDay = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });

async function post(opportunityId: string, body: Record<string, unknown>): Promise<string | null> {
  const res = await fetch(`/api/opportunities/${opportunityId}/estimation`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (res.ok) return null;
  const j = await res.json().catch(() => ({}));
  return (j as { error?: string }).error ?? "Could not save";
}

export function SendToEstimationButton({ opportunityId, view, members, onDone, initialOpen = false }: {
  opportunityId: string;
  view: EstimationView;
  members: Member[];
  onDone: (notice: string) => void;
  /** Lets a server render (and its test) show the open panel. */
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <>
      <Button variant="secondary" data-guide="deal.estimation.send" style={{ minHeight: 44 }} onClick={() => setOpen(true)}>Send to estimation</Button>
      {open && <SendToEstimationPanel opportunityId={opportunityId} view={view} members={members} onClose={() => setOpen(false)} onDone={(m) => { setOpen(false); onDone(m); }} />}
    </>
  );
}

/** The side panel (a bottom sheet on a phone): estimator, due date, note. Opened by the button, or by "Change estimation request". */
export function SendToEstimationPanel({ opportunityId, view, members, onClose, onDone }: {
  opportunityId: string;
  view: EstimationView;
  members: Member[];
  onClose: () => void;
  onDone: (notice: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [assignee, setAssignee] = useState(view.state === "open" ? view.assigneeId ?? "" : "");
  const [due, setDue] = useState(view.state === "open" ? view.due ?? "" : "");
  const [note, setNote] = useState(view.state === "open" ? view.note ?? "" : "");

  async function send() {
    setError("");
    if (!assignee) { setError("Pick the estimator"); return; }
    setBusy(true);
    try {
      const err = await post(opportunityId, { action: "request", assignee, due: due || null, note });
      if (err) { setError(err); return; }
      const who = members.find((m) => m.user_id === assignee);
      onDone(`Sent to ${who?.name ?? who?.email ?? "the estimator"} for estimation.`);
    } finally { setBusy(false); }
  }

  return (
    <SidePanel
      title="Send to estimation" label="Send to estimation" onClose={onClose}
      subtitle={<InfoTip label="Send to estimation">The estimator gets an e-mail and sees the deal in the Estimates queue. You are told when the estimate is ready.</InfoTip>}
      actions={<Button variant="primary" loading={busy} disabled={view.pending} data-guide="deal.estimation.save" style={{ minHeight: 44 }} onClick={send}>Send</Button>}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {view.pending && <div role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>Send to estimation needs a database update (migration 0278). Ask your administrator to apply it.</div>}
        {error && <div role="alert" style={{ background: "var(--err-bg)", border: "1px solid var(--err-line)", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, color: "var(--err-ink)" }}>{error}</div>}
        <Field label="Estimator" required guide="deal.estimation.assignee">
          <Select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Choose…</option>
            {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.name ?? m.email ?? m.user_id}</option>)}
          </Select>
        </Field>
        <Field label="Due" guide="deal.estimation.due"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        <Field label="Note to estimation" guide="deal.estimation.note"><Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={ESTIMATION_NOTE_MAX} style={{ minHeight: 90 }} /></Field>
      </div>
    </SidePanel>
  );
}

export function EstimateReadyButton({ opportunityId, onDone }: { opportunityId: string; onDone: (notice: string, error?: string) => void }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  return (
    <Button
      variant="primary" loading={busy} data-guide="deal.estimation.ready" style={{ minHeight: 44 }}
      onClick={async () => {
        setBusy(true);
        try {
          const err = await post(opportunityId, { action: "ready" });
          // The header fact and the estimators' queue are server-rendered: re-read them whatever the caller does with the message.
          if (!err) router.refresh();
          onDone(err ? "" : "Marked ready. The deal owner has been told.", err ?? undefined);
        } finally { setBusy(false); }
      }}
    >
      Estimate ready
    </Button>
  );
}

export async function withdrawEstimation(opportunityId: string): Promise<string | null> {
  return post(opportunityId, { action: "cancel" });
}

/** The Estimation fact in the deal header: who has it and by when, or when it came back. */
export function EstimationFact({ view, todayKey }: { view: EstimationView; todayKey: string }) {
  if (view.state === "none") return <span style={{ color: "var(--hint)", fontWeight: 400 }}>Not sent</span>;
  if (view.state === "ready") {
    return <span data-guide="deal.estimation.fact" style={{ fontSize: 12, fontWeight: 600, padding: "2px 9px", borderRadius: 999, color: "var(--greenink)", background: "var(--greenbg)" }}>Ready{view.readyAt ? ` ${fmtDay(view.readyAt)}` : ""}</span>;
  }
  const late = !!view.due && view.due < todayKey;
  return (
    <span data-guide="deal.estimation.fact" title={view.note ?? undefined} style={{ fontSize: 12, fontWeight: 600, padding: "2px 9px", borderRadius: 999, color: late ? "var(--redink)" : "var(--amberink)", background: late ? "var(--redbg)" : "var(--amberbg)" }}>
      With {view.assigneeName ?? "estimator"}{view.due ? ` · ${late ? "was due" : "due"} ${fmtDay(view.due)}` : ""}
    </span>
  );
}
