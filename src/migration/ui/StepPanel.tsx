"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ProposalItem } from "../contract";
import { Button, InfoTip, Input } from "../host/ui";
import type { StepDetail, StepView } from "../modules/views";
import { errorText, modulesApi } from "./api";
import { TIPS } from "./tips";
import { num, pill, plural } from "./words";
import s from "./migration.module.css";
import m from "./modules.module.css";

const PARTS = ["Template", "File", "AI mapping", "Check", "Approve"];

export function Parts({ stage }: { stage: number }) {
  return (
    <div className={m.parts} aria-label="Where this step is">
      {PARTS.map((p, i) => <span key={p} className={i + 1 < stage ? m.d : i + 1 === stage ? m.c : undefined} aria-current={i + 1 === stage ? "step" : undefined}>{p}</span>)}
    </div>
  );
}

const shown = (i: ProposalItem): string => (i.kind === "assign" ? `${i.source} → ${i.label}` : i.kind === "skip" ? `${i.source} is left out` : `Keep: ${i.why}`);

export default function StepPanel({ id, module, step, access, onChanged, onOpenQuestions }: { id: string; module: string; step: StepView; access: string; onChanged: () => Promise<void>; onOpenQuestions: () => void }) {
  const [d, setD] = useState<StepDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [entity, setEntity] = useState("");
  const [reason, setReason] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { setD(await modulesApi.step(id, module, step.id)); setError(null); } catch (e) { setError(errorText(e)); }
  }, [id, module, step.id]);
  useEffect(() => { setD(null); void load(); }, [load]);

  const run = async (name: string, f: () => Promise<StepDetail>) => {
    setBusy(name);
    try { setD(await f()); setError(null); await onChanged(); } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const upload = (file: File) => run("file", async () => {
    if (step.kind === "entity") return modulesApi.stepFile(id, module, step.id, file);
    await modulesApi.drop(id, file, `${module}:${step.id}`);
    return modulesApi.step(id, module, step.id);
  });

  if (!d) return error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => void load()}>Try again</Button></div></div> : <div className={s.skeleton} role="status" aria-label="Loading"><i /><i /><i /></div>;

  const head = (
    <div className={m.dh}>
      <h2>{d.label}</h2>
      <InfoTip label={d.label}>{TIPS[d.tip as keyof typeof TIPS] ?? (step.kind === "manual" ? TIPS.moduleManual : step.kind === "reconcile" ? TIPS.moduleRecon : TIPS.moduleFlow)}</InfoTip>
      <div className={m.r}>
        <span className={m.src} data-kind="none">{step.status.label}</span>
        {d.approved ? <Button size="sm" onClick={() => void run("reopen", () => modulesApi.reopen(id, module, step.id))}>Reopen</Button> : null}
        {!d.approved && (step.kind === "object" || step.kind === "entity" || step.kind === "reconcile") ? (
          <Button variant="primary" size="sm" disabled={!d.can_approve || !!busy} loading={busy === "approve"} onClick={() => void run("approve", () => modulesApi.approve(id, module, step.id))}>{step.kind === "reconcile" ? "Sign off" : "Approve"}</Button>
        ) : null}
      </div>
    </div>
  );
  const err = error ? <div className={`${s.note} ${s.note_bad}`} role="alert" style={{ margin: "0 18px 12px" }}><span>{error}</span><div className={s.r}><Button size="sm" onClick={() => setError(null)}>Close</Button></div></div> : null;
  const why = !d.can_approve && !d.approved && d.why_not ? <div className={`${s.note} ${s.note_neutral}`} style={{ margin: "0 18px 12px" }}><span>{d.why_not}</span></div> : null;

  if (step.status.state === "off") {
    return <>{head}<div className={s.empty}><b>Not needed</b>{step.status.blocked ?? "An answer switched this step off."}<span className={s.emptyAct}><Button onClick={onOpenQuestions}>Change the answer</Button></span></div></>;
  }
  if (step.status.state === "waits" && step.kind !== "reconcile") {
    return <>{head}<div className={s.empty}><b>Waiting for an answer</b>{step.status.blocked}<span className={s.emptyAct}><Button onClick={onOpenQuestions}>Answer the questions</Button></span></div></>;
  }

  if (d.manual) {
    return (
      <>
        {head}{err}
        <div className={m.body}>
          <div>
            {d.manual.map((i) => (
              <label key={i.id} className={m.chk}>
                <input type="checkbox" checked={!!i.at} disabled={!!busy} onChange={(e) => void run(i.id, () => modulesApi.tick(id, module, step.id, i.id, e.target.checked))} />
                <span><b>{i.label}</b><small>{i.detail}</small><small>In D365: {i.d365}</small></span>
                <small>{i.at ? `${i.by ?? "Someone"}, ${i.at.slice(0, 10)}` : ""}</small>
              </label>
            ))}
          </div>
        </div>
      </>
    );
  }

  if (d.project_recon) {
    const r = d.project_recon;
    return (
      <>
        {head}{err}{why}
        <div className={m.body}>
          <div className={m.big}>
            <div><small>Project balances</small><b>{num(r.total.projects)}</b></div>
            <div><small>Ledger</small><b>{num(r.total.gl)}</b></div>
            <div className={r.gap === 0 ? m.ok : m.bad}><small>Difference</small><b>{num(r.gap)}</b></div>
          </div>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Ledger account</th><th className={s.n}>Projects</th><th className={s.n}>Ledger</th><th className={s.n}>Difference</th></tr></thead>
              <tbody>
                {r.rows.map((l) => (
                  <tr key={l.account}><td>{l.account}</td><td className={s.n}>{num(l.projects)}</td><td className={s.n}>{num(l.gl)}</td><td className={s.n}>{num(l.difference)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.warnings.length ? <div className={`${s.note} ${s.note_warn}`}><span>{r.warnings.join(" ")}</span></div> : null}
          {r.gap !== 0 && !r.accepted ? (
            <div className={m.inline}>
              <Input aria-label="Why the difference is accepted" placeholder="Why is this difference accepted?" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button size="sm" disabled={reason.trim().length < 8 || !!busy} onClick={() => void run("accept", () => modulesApi.recon(id, module, step.id, { accept: { reason: reason.trim() } }))}>Accept the difference</Button>
            </div>
          ) : null}
          {r.accepted ? <div className={`${s.note} ${s.note_info}`}><span>Accepted: {r.accepted.reason}</span><div className={s.r}><Button size="sm" onClick={() => void run("accept", () => modulesApi.recon(id, module, step.id, { accept: null }))}>Withdraw</Button></div></div> : null}
        </div>
      </>
    );
  }

  if (d.recon) {
    const r = d.recon;
    const diff = r.gap;
    return (
      <>
        {head}{err}{why}
        <div className={m.body}>
          <div className={m.big}>
            <div><small>AR ageing</small><b>{num(r.total.ar)}</b></div>
            <div><small>GL receivables</small><b>{num(r.total.gl)}</b></div>
            <div className={diff === 0 ? m.ok : m.bad}><small>Difference</small><b>{num(diff)}</b></div>
          </div>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead><tr><th>Currency</th><th className={s.n}>AR ageing</th><th className={s.n}>GL</th><th className={s.n}>Difference</th></tr></thead>
              <tbody>
                {r.lines.map((l) => (
                  <tr key={l.currency}>
                    <td>{l.currency}</td><td className={s.n}>{num(l.ar)}</td>
                    <td className={s.n}>
                      <Input aria-label={`GL balance in ${l.currency}`} className={m.numIn} inputMode="decimal" defaultValue={String(l.gl ?? "")} onBlur={(e) => { const v = e.target.value.trim(); void run("gl", () => modulesApi.recon(id, module, step.id, { gl: { ...Object.fromEntries(Object.entries(d.recon?.typed ?? {})), ...(v ? { [l.currency]: Number(v) } : {}) } })); }} />
                    </td>
                    <td className={s.n}>{l.difference === null ? "–" : num(l.difference)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.why_not && !r.can_sign ? <div className={`${s.note} ${s.note_warn}`}><span>{r.why_not}</span></div> : null}
          {diff !== 0 && !r.accepted ? (
            <div className={m.inline}>
              <Input aria-label="Why the difference is accepted" placeholder="Why is this difference accepted?" value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button size="sm" disabled={reason.trim().length < 8 || !!busy} onClick={() => void run("accept", () => modulesApi.recon(id, module, step.id, { accept: { reason: reason.trim() } }))}>Accept the difference</Button>
            </div>
          ) : null}
          {r.accepted ? <div className={`${s.note} ${s.note_info}`}><span>Accepted: {r.accepted.reason}</span><div className={s.r}><Button size="sm" onClick={() => void run("accept", () => modulesApi.recon(id, module, step.id, { accept: null }))}>Withdraw</Button></div></div> : null}
        </div>
      </>
    );
  }

  const stage = step.stage ?? 1;
  const items = (d.proposal?.items ?? []).filter((i: ProposalItem) => i.status === "open");
  return (
    <>
      {head}{err}
      <Parts stage={stage} />
      <div className={m.body} style={{ paddingTop: 12 }}>
        {why}
        <div className={m.inline}>
          <Button size="sm" href={modulesApi.templateUrl(id, module, step.id)} download>Template</Button>
          <Button size="sm" loading={busy === "file"} disabled={!!busy || (step.kind === "object" && access !== "files")} onClick={() => input.current?.click()}>{d.file || (d.object?.view?.total ?? 0) > 0 ? "Replace the file" : "Upload the file"}</Button>
          <input ref={input} type="file" hidden accept=".xlsx,.csv,.txt" aria-label="Choose the file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
          {d.entity ? <span className={s.muted}>{d.entity.name} · {plural(d.entity.fields, "field")}{d.entity.core ? " known" : ""}</span> : null}
          {d.prefill ? <span className={s.muted}>{plural(d.prefill, "row")} filled in from your answers</span> : null}
        </div>
        {step.kind === "object" && access !== "files" ? <div className={`${s.note} ${s.note_neutral}`}><span>This migration reads the old system directly. Read this step from the Data tab.</span></div> : null}
        {d.file ? <small className={s.muted}>{d.file.name} · {plural(d.file.rows, "row")}, {plural(d.file.columns.length, "column")}</small> : null}
        {d.object?.view ? <small className={s.muted}>{num(d.object.view.ready + d.object.view.loaded)} ready · {num(d.object.view.waiting)} waiting · {num(d.object.view.failed)} with problems. Mapping and checking are on the Data tab.</small> : null}

        {d.entity ? (
          <>
            <div className={m.inline}>
              <b>Fields</b><InfoTip label="Fields">{TIPS.moduleFields}</InfoTip>
              {d.entity.can_read ? (
                <>
                  <Input aria-label="D365 entity name" placeholder={d.entity.read_name ?? "Entity name"} value={entity} onChange={(e) => setEntity(e.target.value)} style={{ maxWidth: 220 }} />
                  <Button size="sm" loading={busy === "fields"} disabled={!!busy} onClick={() => void run("fields", () => modulesApi.readFields(id, module, step.id, entity.trim() || undefined))}>Read every field</Button>
                </>
              ) : null}
            </div>
            {d.file ? (
              <div className={m.inline}>
                <Button size="sm" loading={busy === "propose"} disabled={!!busy} onClick={() => void run("propose", () => modulesApi.propose(id, module, step.id))}>Propose with AI</Button>
                <Button size="sm" loading={busy === "check"} disabled={!!busy || !d.fields.some((f) => f.source || f.fixed)} onClick={() => void run("check", () => modulesApi.check(id, module, step.id))}>Check</Button>
                {d.checked ? <>{pill(`${plural(d.checked.ready, "row")} ready`, "ok")}{d.checked.problems ? pill(`${plural(d.checked.problems, "problem")}`, "bad") : null}</> : null}
                {d.checked && d.can_approve ? <Button size="sm" href={modulesApi.dataUrl(id, module, step.id)} download>Download the CSV</Button> : null}
              </div>
            ) : null}
            {items.length ? (
              <div>
                <div className={m.inline}><b>AI proposal</b><InfoTip label="AI proposal">{TIPS.moduleProposal}</InfoTip><Button size="sm" onClick={() => void run("decide", () => modulesApi.decide(id, module, step.id, { approve: items.map((i) => i.id), reject: [] }))}>Approve all {items.length}</Button></div>
                {items.map((i) => (
                  <div key={i.id} className={m.fileRow}>
                    <div><b>{shown(i)}</b><small>{i.why}</small></div>
                    <div className={m.inline}>
                      <Button size="sm" onClick={() => void run("decide", () => modulesApi.decide(id, module, step.id, { approve: [i.id], reject: [] }))}>Approve</Button>
                      <Button size="sm" onClick={() => void run("decide", () => modulesApi.decide(id, module, step.id, { approve: [], reject: [i.id] }))}>Reject</Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead><tr><th>D365 field</th><th>From your file</th></tr></thead>
                <tbody>
                  {d.fields.slice(0, 12).map((f) => (
                    <tr key={f.name}><td><b>{f.label}</b>{f.required ? " *" : ""}<small className={s.muted} style={{ display: "block" }}>{f.name}</small></td><td>{f.source ?? (f.fixed ? `Fixed: ${f.fixed}` : <span className={s.muted}>Not mapped</span>)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.fields.length > 12 ? <small className={s.muted}>{d.fields.length - 12} more fields in the template.</small> : null}
            {d.checked && d.checked.sample.length ? <div className={`${s.note} ${s.note_warn}`}><span>{d.checked.sample.join(" · ")}</span></div> : null}
          </>
        ) : null}

        {d.posting ? (
          <div>
            <div className={m.inline}>
              <b>Receivables accounts</b>
              <Button size="sm" loading={busy === "posting"} disabled={!!busy} onClick={() => void run("posting", () => modulesApi.proposePosting(id, module, step.id))}>Propose from the chart of accounts</Button>
              {d.posting.lines.length ? (d.posting.confirmed ? pill("Confirmed", "ok") : <Button variant="primary" size="sm" disabled={!!busy} onClick={() => void run("confirm", () => modulesApi.confirmPosting(id, module, step.id))}>Confirm these accounts</Button>) : null}
            </div>
            {d.posting.missing.length ? <div className={`${s.note} ${s.note_warn}`}><span>No account found for {d.posting.missing.join(", ")}.</span></div> : null}
            {d.posting.lines.map((l) => (
              <div key={l.group ?? "*"} className={m.fileRow}>
                <div><b>{l.group ?? "All customers"}</b><small>{l.why ?? l.description}</small></div>
                <select aria-label={`Account for ${l.group ?? "all customers"}`} value={l.account} disabled={!!busy} onChange={(e) => void run("account", () => modulesApi.postingAccount(id, module, step.id, l.group, e.target.value))}>
                  {d.posting && !d.posting.accounts.some((a) => a.number === l.account) ? <option value={l.account}>{l.account}</option> : null}
                  {d.posting?.accounts.map((a) => <option key={a.number} value={a.number}>{a.number} {a.name}</option>)}
                </select>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </>
  );
}
