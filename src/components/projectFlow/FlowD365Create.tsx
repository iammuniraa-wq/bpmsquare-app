"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import InfoTip from "@/components/ui/InfoTip";
import { ROUTES } from "@/lib/constants";
import type { CreatePlan, CreateStep, PlanDrawing } from "@/lib/contractProjects/d365Create";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import s from "./Flow.module.css";

// "Send the project to D365": two numbers to check, one button, then the list of what was made, line by line as D365 answers. The customer, the
// contract and the project first; then each checked drawing with its item, BOM and route, through the drawing's own send.

type Row = { key: string; label: string; value: string; state: "wait" | "busy" | "done" | "failed" | "skip"; note?: string; href?: string };
type SendAnswer = { ok?: boolean; headline?: string; fix?: string | null; error?: string; item_number?: string | null; bom_id?: string | null; result?: { ok: boolean; headline: string; fix: string | null } } | null;

const Mark = ({ state }: { state: Row["state"] }) => (
  <svg viewBox="0 0 20 20" aria-hidden="true" data-state={state} className={s.mark}>
    {state === "done" ? <path d="M4.5 10.5l3.6 3.6 7.4-8" /> : state === "failed" ? <path d="M6 6l8 8M14 6l-8 8" /> : state === "busy" ? <path d="M10 3a7 7 0 1 1-7 7" /> : <circle cx="10" cy="10" r="5.5" />}
  </svg>
);
const WORD: Record<Row["state"], string> = { wait: "Waiting", busy: "Sending", done: "Done", failed: "Failed", skip: "Not sent" };
const stepRow = (x: CreateStep): Row => ({ key: x.key, label: x.label, value: x.value, state: x.status === "failed" ? "failed" : "done", note: x.status === "failed" ? x.message : x.status === "exists" ? "Already there" : undefined });

export default function FlowD365Create({ projectId, linked, onDone, onBusy }: { projectId: string; linked: string | null; onDone: () => void; onBusy: (b: boolean) => void }) {
  const [plan, setPlan] = useState<CreatePlan | null | "failed">(null);
  const [no, setNo] = useState("");
  const [contract, setContract] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState<string | null>(linked);
  useEffect(() => {
    let live = true;
    fetch(`/api/contract-projects/${projectId}/d365-project?plan=1`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j: CreatePlan | null) => {
      if (!live) return;
      setPlan(j ?? "failed");
      if (j) { setNo(j.project_no); setContract(j.contract_no); }
    });
    return () => { live = false; };
  }, [projectId]);

  if (plan === null) return <span role="status" className={s.quiet}>Loading…</span>;
  if (plan === "failed") return <span role="alert" className={s.error}>The project could not be prepared. Close and try again.</span>;
  if (!plan.available) return null;
  const todo = plan.drawings.filter((d) => d.state === "ready" && d.revisionId);
  const open = plan.drawings.filter((d) => d.state === "not_ready");
  const drawingRow = (d: PlanDrawing): Row => ({ key: d.id, label: `Drawing ${d.no}`, value: "Item, BOM and route", state: "wait" });

  async function run() {
    if (plan === null || plan === "failed") return;
    setBusy(true); onBusy(true); setError("");
    const send = plan.canSendDrawings ? todo : [];
    const tail = [...send.map(drawingRow), ...open.map((d): Row => ({ ...drawingRow(d), state: "skip", value: "Check the drawing first", href: ROUTES.drawing(d.id) }))];
    let head: Row[] = made ? [{ key: "project", label: "Project", value: made, state: "done" }] : [{ key: "customer", label: "Customer", value: plan.customer?.name ?? "", state: "busy" }, { key: "contract", label: "Project contract", value: contract, state: "wait" }, { key: "project", label: "Project", value: no, state: "wait" }];
    setRows([...head, ...tail]);
    if (!made) {
      const r = await fetch(`/api/contract-projects/${projectId}/d365-project`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_no: no, contract_no: contract }) }).catch(() => null);
      const j = (await r?.json().catch(() => null)) as { erp_id?: string; steps?: CreateStep[]; error?: string } | null;
      head = (j?.steps ?? []).map(stepRow);
      if (!r?.ok || !j?.erp_id) {
        setRows(head.length ? head : null); setError(j?.error ?? "D365 did not answer. Press again: nothing is made twice."); setBusy(false); onBusy(false);
        return;
      }
      head.push({ key: "activity", label: "Activity", value: "Added by D365", state: "done" });
      setMade(j.erp_id);
      onDone();
      setRows([...head, ...tail]);
    }
    let bad = 0;
    const live = [...tail];
    for (let i = 0; i < send.length; i++) {
      live[i] = { ...live[i], state: "busy" };
      setRows([...head, ...live]);
      const d = send[i];
      const r = await fetch(`/api/drawings/${d.id}/revisions/${d.revisionId}/proposal/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "send" }) }).catch(() => null);
      const j = (await r?.json().catch(() => null)) as SendAnswer;
      const ok = !!r?.ok && j?.result?.ok === true;
      if (!ok) bad++;
      live[i] = ok ? { ...live[i], state: "done", value: [j?.item_number, j?.bom_id].filter(Boolean).join(" · ") || "Sent" } : { ...live[i], state: "failed", note: j?.result?.fix ?? j?.fix ?? j?.headline ?? j?.error ?? "No answer. Press again.", href: ROUTES.drawing(d.id) };
      setRows([...head, ...live]);
    }
    if (bad) setError(`${bad} drawing${bad === 1 ? "" : "s"} could not be sent. Open the drawing to see why.`);
    setBusy(false); onBusy(false);
  }

  const finished = rows !== null && !busy && !!made;
  return (
    <div className={s.form} data-guide="flow.d365.create">
      {!rows && (
        <>
          <div className={s.two}>
            <Field label="Project number" style={{ marginBottom: 0 }}><Input value={no} maxLength={20} onChange={(e) => setNo(e.target.value)} /></Field>
            <Field label="Contract number" info={FLOW_TIPS.contractNo} style={{ marginBottom: 0 }}><Input value={contract} maxLength={20} onChange={(e) => setContract(e.target.value)} /></Field>
          </div>
          <dl className={s.planList}>
            <div><dt>Customer</dt><dd>{plan.customer ? <>{plan.customer.name}<span className={s.quiet}> {plan.customer.no ?? "New in D365"}</span></> : <span className={s.error}>The project has no account</span>}</dd></div>
            <div><dt>Drawings</dt><dd>{plan.drawings.length === 0 ? "None yet" : `${todo.length} to send${plan.drawings.length - todo.length - open.length ? `, ${plan.drawings.length - todo.length - open.length} in D365` : ""}${open.length ? `, ${open.length} not checked` : ""}`}</dd></div>
            <div><dt>Goes to</dt><dd>{(plan.company ?? "D365").toUpperCase()}{plan.environment === "sandbox" ? " test environment" : ""}</dd></div>
          </dl>
        </>
      )}
      {rows && (
        <ol className={s.steps} aria-live="polite">
          {rows.map((r) => (
            <li key={r.key} data-state={r.state}>
              <Mark state={r.state} />
              <span className={s.stepText}><b>{r.label}</b><span>{r.href ? <Link href={r.href}>{r.value}</Link> : r.value}</span>{r.note && <span className={r.state === "failed" ? s.error : s.quiet}>{r.note}</span>}</span>
              <span className={s.srOnly}>{WORD[r.state]}</span>
            </li>
          ))}
        </ol>
      )}
      {error && <div role="alert" className={s.error}>{error}</div>}
      {!finished && <div><Button variant="primary" loading={busy} disabled={!plan.customer || (!made && (!no.trim() || !contract.trim()))} onClick={() => void run()} data-guide="flow.d365.create.go" style={{ minHeight: 44 }}>{error ? "Try again" : "Send to D365"}</Button>{!busy && <span style={{ marginLeft: 8 }}><InfoTip label="What is sent">{FLOW_TIPS.d365Create}</InfoTip></span>}</div>}
    </div>
  );
}
