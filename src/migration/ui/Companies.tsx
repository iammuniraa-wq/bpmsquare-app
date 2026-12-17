"use client";

import { useRef, useState } from "react";
import type { CompanyMap, CompanyMode, TargetType } from "../contract";
import { Button, Field, InfoTip, Input, Select, SidePanel } from "../host/ui";
import { api, errorText, type TabProps } from "./api";
import { COMPANY_MODE, pill } from "./words";
import { TIPS } from "./tips";
import s from "./migration.module.css";

const MODES: CompanyMode[] = ["as_is", "change", "merge", "skip"];

/** The short text of the Changes column. */
export function companyChanges(c: CompanyMap): string {
  if (c.mode === "skip" || c.mode === "as_is") return "";
  const out: string[] = [];
  if (c.mode === "merge") out.push(`Becomes part of ${c.new_code}`);
  else {
    if (c.new_code !== c.old_code) out.push("New code");
    if (c.new_name !== c.old_name) out.push("New name");
    if (c.new_currency && c.old_currency && c.new_currency !== c.old_currency) out.push(`${c.old_currency} becomes ${c.new_currency}`);
  }
  if (c.key_prefix) out.push(`Numbers start with ${c.key_prefix}`);
  return out.join(", ");
}

/** The companies another company can merge into: what the as-is and changed lines create. */
export function mergeTargets(rows: CompanyMap[], self: string): { code: string; name: string; currency: string | null }[] {
  const seen = new Map<string, { code: string; name: string; currency: string | null }>();
  for (const c of rows) {
    if (c.old_code === self || (c.mode !== "as_is" && c.mode !== "change") || !c.new_code) continue;
    if (!seen.has(c.new_code)) seen.set(c.new_code, { code: c.new_code, name: c.new_name, currency: c.new_currency });
  }
  return [...seen.values()];
}

/** The line as it is saved for the chosen way of moving: every way leaves the fields it does not use in a clean state. */
export function applyMode(c: CompanyMap, mode: CompanyMode, rows: CompanyMap[]): CompanyMap {
  if (mode === "skip") return { ...c, mode, new_code: "", new_name: "", new_currency: null, key_prefix: "" };
  if (mode === "as_is") return { ...c, mode, new_code: c.old_code, new_name: c.old_name, new_currency: c.old_currency, key_prefix: "" };
  if (mode === "merge") {
    const t = mergeTargets(rows, c.old_code)[0];
    return { ...c, mode, new_code: t?.code ?? "", new_name: t?.name ?? "", new_currency: t?.currency ?? c.old_currency };
  }
  return { ...c, mode, new_code: c.mode === "change" && c.new_code ? c.new_code : c.old_code, new_name: c.mode === "change" && c.new_name ? c.new_name : c.old_name, new_currency: c.new_currency ?? c.old_currency };
}

export function companyProblem(c: CompanyMap, rows: CompanyMap[], target: TargetType): string | null {
  if (c.mode === "skip" || c.mode === "as_is") return null;
  if (c.mode === "merge") return mergeTargets(rows, c.old_code).some((t) => t.code === c.new_code) ? null : "Choose the company to merge into. Another line must create it.";
  if (!c.new_code.trim()) return "Give the new company a code.";
  if (target === "fo" && c.new_code.trim().length > 4) return "A company code in Finance & Operations has at most 4 characters.";
  if (!c.new_name.trim()) return "Give the new company a name.";
  if (c.new_currency && !/^[A-Za-z]{3}$/.test(c.new_currency.trim())) return "Enter the currency as three letters, for example SAR.";
  return null;
}

function CompanyPanel({ row, rows, target, busy, error, onChange, onSave, onClose }: {
  row: CompanyMap; rows: CompanyMap[]; target: TargetType; busy: boolean; error: string | null;
  onChange: (c: CompanyMap) => void; onSave: () => void; onClose: () => void;
}) {
  const targets = mergeTargets(rows, row.old_code);
  const moved = row.mode === "change" || row.mode === "merge";
  return (
    <SidePanel title={row.old_name || row.old_code} subtitle={<span className={s.mono}>{row.old_code}</span>} onClose={onClose} footer={<Button variant="primary" loading={busy} onClick={onSave}>Done</Button>}>
      <div className={s.panel}>
        <div>
          <div className={s.groupLabel}>How it moves<InfoTip label="How it moves">{TIPS.companyHow}</InfoTip></div>
          <div className={s.seg} role="group" aria-label="How it moves">
            {MODES.map((m) => <button key={m} type="button" aria-pressed={row.mode === m} onClick={() => onChange(applyMode(row, m, rows))}>{COMPANY_MODE[m].pick}</button>)}
          </div>
        </div>
        {row.mode === "merge" ? (
          targets.length === 0
            ? <div className={`${s.note} ${s.note_warn}`} role="alert"><span>No other company is moved as is or with changes, so there is nothing to merge into yet.</span></div>
            : (
              <Field label="Merge into" info={TIPS.mergeInto}>
                <Select value={row.new_code} onChange={(e) => { const t = targets.find((x) => x.code === e.target.value); if (t) onChange({ ...row, new_code: t.code, new_name: t.name, new_currency: t.currency ?? row.old_currency }); }}>
                  {targets.map((t) => <option key={t.code} value={t.code}>{t.name ? `${t.code}, ${t.name}` : t.code}</option>)}
                </Select>
              </Field>
            )
        ) : null}
        {row.mode === "change" ? (
          <>
            <div className={s.two}>
              <Field label="New code"><Input value={row.new_code} maxLength={target === "fo" ? 4 : 30} autoComplete="off" spellCheck={false} onChange={(e) => onChange({ ...row, new_code: e.target.value.toUpperCase() })} /></Field>
              <Field label="Currency" info={TIPS.currency}><Input value={row.new_currency ?? ""} maxLength={3} autoComplete="off" spellCheck={false} onChange={(e) => onChange({ ...row, new_currency: e.target.value.toUpperCase() || null })} /></Field>
            </div>
            <Field label="New name"><Input value={row.new_name} maxLength={100} onChange={(e) => onChange({ ...row, new_name: e.target.value })} /></Field>
          </>
        ) : null}
        {moved ? (
          <div className={s.two}>
            <Field label="Number prefix" info={TIPS.prefix}><Input value={row.key_prefix} maxLength={5} autoComplete="off" spellCheck={false} onChange={(e) => onChange({ ...row, key_prefix: e.target.value })} /></Field>
            <Field label="Number ranges" info={TIPS.numbers}>
              <Select value={row.restart_numbers ? "restart" : "continue"} onChange={(e) => onChange({ ...row, restart_numbers: e.target.value === "restart" })}>
                <option value="restart">Start again</option><option value="continue">Continue</option>
              </Select>
            </Field>
          </div>
        ) : null}
        {target === "bc" && row.mode !== "skip" ? (
          <div className={`${s.note} ${s.note_warn}`}><span>A company we create is empty. Set up its journal templates and posting groups in Business Central before loading.</span></div>
        ) : null}
        {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span></div> : null}
      </div>
    </SidePanel>
  );
}

export default function Companies({ id, view, act, reload }: TabProps) {
  const [draft, setDraft] = useState<CompanyMap | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const rows = view.companies;
  const locked = view.project.stage === "live" || view.project.stage === "cleared";

  const open = (c: CompanyMap, from: HTMLElement | null) => { opener.current = from; setError(null); setDraft({ ...c }); };
  const close = () => { setDraft(null); const el = opener.current; if (el?.isConnected) el.focus(); };
  const save = async () => {
    if (!draft) return;
    const problem = companyProblem(draft, rows, view.project.target_type);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      const clean: CompanyMap = { ...draft, new_code: draft.new_code.trim(), new_name: draft.new_name.trim(), key_prefix: draft.key_prefix.trim() };
      await api.saveCompanies(id, rows.map((r) => (r.old_code === clean.old_code ? clean : r)));
      await reload();
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (rows.length === 0) {
    const next = view.next;
    const here = next.action === "tab:companies" || next.action === "none" || !next.button;
    return (
      <div className={s.card}>
        <div className={s.empty}><b>No companies yet</b>They appear here once the old system has been read.
          {here || view.activity ? null : <span className={s.emptyAct}><Button variant="primary" onClick={() => act(next.action)}>{next.button}</Button></span>}
        </div>
      </div>
    );
  }
  return (
    <div className={s.card}>
      <div className={s.tableWrap}>
        <table className={`${s.table} ${s.cards}`}>
          <thead><tr><th>Old company</th><th>New company</th><th>How</th><th>Changes</th></tr></thead>
          <tbody>
            {rows.map((c) => {
              const changes = companyChanges(c);
              const name = c.old_name || c.old_code;
              return (
                <tr key={c.old_code} className={locked ? undefined : s.rowClick} onClick={locked ? undefined : (e) => open(c, e.currentTarget.querySelector("button"))}>
                  <td>
                    {locked ? <b>{name}</b> : <button type="button" className={s.nameLink} aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); open(c, e.currentTarget); }}>{name}</button>}
                    {" "}<span className={`${s.mono} ${s.muted}`}>{c.old_code}</span>
                  </td>
                  <td data-l="New">{c.mode !== "skip" && c.new_code ? <>{c.new_name} <span className={`${s.mono} ${s.muted}`}>{c.new_code}</span></> : "–"}</td>
                  <td>{pill(COMPANY_MODE[c.mode].label, COMPANY_MODE[c.mode].tone)}</td>
                  <td className={`${s.q} ${s.wide}`}>{changes}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {draft ? <CompanyPanel row={draft} rows={rows} target={view.project.target_type} busy={busy} error={error} onChange={setDraft} onSave={() => void save()} onClose={close} /> : null}
    </div>
  );
}
