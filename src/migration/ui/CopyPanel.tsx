"use client";

import { useEffect, useState } from "react";
import type { CompanyMap, CopyTarget, ProjectListItem, TargetType } from "../contract";
import { TARGET_INFO, TARGET_TYPES } from "../contract";
import { MAX_TARGETS, cleanTargets, targetProblem } from "../modules/copy";
import { Button, Field, InfoTip, Input, Select, SidePanel } from "../host/ui";
import { api, errorText, type CopyInput } from "./api";
import { TIPS } from "./tips";
import s from "./migration.module.css";

type Take = CopyInput["objects"][number];
const TAKE: { id: Take; label: string }[] = [
  { id: "setup", label: "Set-up" },
  { id: "master", label: "Customers, vendors and items" },
  { id: "balances", label: "Opening balances" },
];

export type CopyForm = { system: TargetType; from: string; oldCode: string; newCode: string; newName: string; currency: string; take: Take[]; restart: boolean; /** More new companies when one company is split. */ more?: CopyTarget[] };

/** What is still missing; null when the copy can be created. */
export function copyProblem(f: CopyForm): string | null {
  const oldCode = f.oldCode.trim(), newCode = f.newCode.trim();
  if (!oldCode) return "Say which company to copy.";
  if (!newCode) return "Give the new company a code.";
  if (f.system === "fo" && newCode.length > 4) return "A company code in Finance & Operations has at most 4 characters.";
  if (!f.newName.trim()) return "Give the new company a name.";
  if (!/^[A-Za-z]{3}$/.test(f.currency.trim())) return "Enter the currency as three letters, for example SAR.";
  if (f.take.length === 0) return "Choose what to take along.";
  if (f.more?.length) return targetProblem(allTargets(f), f.system, oldCode);
  return null;
}

/** The new companies in the order they were named: the first form fields, then the ones added. */
export const allTargets = (f: CopyForm): CopyTarget[] => [{ code: f.newCode, name: f.newName, currency: f.currency }, ...(f.more ?? [])];

/** The companies an earlier migration made in the new system: what a copy can start from. */
export function copyCandidates(companies: CompanyMap[]): { code: string; name: string; currency: string | null }[] {
  const seen = new Map<string, { code: string; name: string; currency: string | null }>();
  for (const c of companies) {
    if (c.mode === "skip" || c.mode === "merge" || !c.new_code) continue;
    if (!seen.has(c.new_code)) seen.set(c.new_code, { code: c.new_code, name: c.new_name, currency: c.new_currency ?? c.old_currency });
  }
  return [...seen.values()];
}

/** Copy one company inside D365: from, into, code, name, currency and what to take. Creating it lands on the new project's Overview. */
export default function CopyPanel({ projects, onClose, onCreated }: { projects: ProjectListItem[]; onClose: () => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState<CopyForm>({ system: "fo", from: "", oldCode: "", newCode: "", newName: "", currency: "", take: ["setup", "master"], restart: true });
  const [options, setOptions] = useState<ReturnType<typeof copyCandidates>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<CopyForm>) => setF((old) => ({ ...old, ...patch }));
  const lenders = projects.filter((p) => p.kind === "full" && p.stage !== "cleared" && p.target_type === f.system);

  useEffect(() => {
    let alive = true;
    setOptions([]);
    if (!f.from) return;
    api.project(f.from).then((v) => {
      if (!alive) return;
      const list = copyCandidates(v.companies);
      setOptions(list);
      if (list[0]) setF((old) => ({ ...old, oldCode: list[0].code, currency: old.currency || list[0].currency || "" }));
    }).catch(() => { /* without the list the code is typed by hand */ });
    return () => { alive = false; };
  }, [f.from]);

  const create = async () => {
    const problem = copyProblem(f);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    const oldCode = f.oldCode.trim(), newCode = f.newCode.trim().toUpperCase();
    try {
      const { id } = await api.createProject({
        name: f.more?.length ? `Split ${oldCode} into ${cleanTargets(allTargets(f)).map((t) => t.code).join(", ")}` : `Copy ${oldCode} to ${newCode}`, kind: "copy", source_type: f.system, target_type: f.system, access: "online",
        copy: { from_project: f.from || undefined, old_code: oldCode, new_code: newCode, new_name: f.newName.trim(), currency: f.currency.trim().toUpperCase(), objects: f.take, restart_numbers: f.restart, ...(f.more?.length ? { targets: cleanTargets(allTargets(f)) } : {}) },
      });
      onCreated(id);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const toggle = (id: Take) => set({ take: f.take.includes(id) ? f.take.filter((x) => x !== id) : [...f.take, id] });

  return (
    <SidePanel title="Copy a company" onClose={onClose} footer={<Button variant="primary" loading={busy} onClick={() => void create()}>Create the copy</Button>}>
      <div className={s.panel}>
        <div className={s.seg} role="group" aria-label="System">
          {TARGET_TYPES.map((t) => (
            <button key={t} type="button" aria-pressed={f.system === t} onClick={() => set({ system: t, from: "" })}>{TARGET_INFO[t].label}</button>
          ))}
        </div>
        {lenders.length > 0 ? (
          <Field label="From" info={TIPS.copyFrom}>
            <Select value={f.from} onChange={(e) => set({ from: e.target.value })}>
              <option value="">A system I connect next</option>
              {lenders.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
        ) : null}
        {options.length > 0 ? (
          <Field label="Company to copy">
            <Select value={f.oldCode} onChange={(e) => set({ oldCode: e.target.value })}>
              {options.map((o) => <option key={o.code} value={o.code}>{o.name ? `${o.code}, ${o.name}` : o.code}</option>)}
            </Select>
          </Field>
        ) : (
          <Field label="Company to copy" hint="The company code"><Input value={f.oldCode} maxLength={30} autoComplete="off" spellCheck={false} onChange={(e) => set({ oldCode: e.target.value })} /></Field>
        )}
        <div className={s.two}>
          <Field label="New code"><Input value={f.newCode} maxLength={f.system === "fo" ? 4 : 30} autoComplete="off" spellCheck={false} onChange={(e) => set({ newCode: e.target.value })} /></Field>
          <Field label="Currency" info={TIPS.currency}><Input value={f.currency} maxLength={3} autoComplete="off" spellCheck={false} placeholder="SAR" onChange={(e) => set({ currency: e.target.value })} /></Field>
        </div>
        <Field label="New name"><Input value={f.newName} maxLength={100} onChange={(e) => set({ newName: e.target.value })} /></Field>
        {(f.more ?? []).map((t, i) => {
          const edit = (patch: Partial<CopyTarget>) => set({ more: (f.more ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <div key={i} className={s.two} role="group" aria-label={`Company ${i + 2}`}>
              <Field label={`Code ${i + 2}`}><Input value={t.code} maxLength={f.system === "fo" ? 4 : 30} autoComplete="off" spellCheck={false} onChange={(e) => edit({ code: e.target.value })} /></Field>
              <Field label={`Name ${i + 2}`}><Input value={t.name} maxLength={100} onChange={(e) => edit({ name: e.target.value })} /></Field>
              <Field label={`Currency ${i + 2}`}><Input value={t.currency} maxLength={3} autoComplete="off" spellCheck={false} onChange={(e) => edit({ currency: e.target.value })} /></Field>
              <Button size="sm" onClick={() => set({ more: (f.more ?? []).filter((_, j) => j !== i) })}>Remove</Button>
            </div>
          );
        })}
        {1 + (f.more?.length ?? 0) < MAX_TARGETS ? <div><Button size="sm" onClick={() => set({ more: [...(f.more ?? []), { code: "", name: "", currency: f.currency }] })}>Split into another company</Button></div> : null}
        <div role="group" aria-label="Take along">
          <div className={s.groupLabel}>Take along<InfoTip label="Take along">{TIPS.copyTake}</InfoTip></div>
          {TAKE.map((t) => (
            <label key={t.id} className={s.ck}><input type="checkbox" checked={f.take.includes(t.id)} onChange={() => toggle(t.id)} />{t.label}</label>
          ))}
          <label className={s.ck}><input type="checkbox" checked={f.restart} onChange={() => set({ restart: !f.restart })} />Number ranges, starting again at 1</label>
        </div>
        {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span></div> : null}
      </div>
    </SidePanel>
  );
}
