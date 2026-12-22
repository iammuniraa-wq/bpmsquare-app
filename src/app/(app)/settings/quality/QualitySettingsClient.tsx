"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import TopAlert from "@/components/ui/TopAlert";
import { SettingsSave } from "@/components/settings/SettingsHeaderActions";
import SettingsSection from "@/components/settings/SettingsSection";
import { SettingsField, SettingsRow } from "@/components/settings/SettingsField";
import RowTable from "@/components/settings/RowTable";
import { useSettingsDirty } from "@/components/settings/useSettingsDirty";
import { send } from "@/components/quality/shared";
import { CrossIcon, ArrowIcon } from "@/components/quality/shared";
import css from "@/components/quality/Quality.module.css";
import { QUALITY_TIPS } from "@/lib/quality/tips";
import { STAGE_LABEL } from "@/lib/quality/words";
import { QUALITY_STAGES, type QualitySettings } from "@/lib/quality/types";

type Member = { user_id: string; name: string };
type Open = { kind: "step" | "code"; i: number } | null;

export default function QualitySettingsClient() {
  const [value, setValue] = useState<QualitySettings | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const { dirty, markSaved } = useSettingsDirty(value);

  useEffect(() => {
    void send<{ settings: QualitySettings; members: Member[] }>("/api/quality/settings").then((r) => {
      if (!r.ok) { setError(r.error); return; }
      setValue(r.data.settings); markSaved(r.data.settings); setMembers(r.data.members);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!value) return error ? <TopAlert message={error} /> : <div className={css.muted}>Loading…</div>;
  const set = (patch: Partial<QualitySettings>) => { setValue({ ...value, ...patch }); setSaved(false); };

  async function save() {
    setSaving(true); setError("");
    const r = await send<{ settings: QualitySettings }>("/api/quality/settings", "PATCH", value);
    setSaving(false);
    if (!r.ok) { setError(r.error); return; }
    setValue(r.data.settings); markSaved(r.data.settings); setSaved(true);
  }

  const names = (ids?: string[]) => (ids?.length ? ids.map((id) => members.find((m) => m.user_id === id)?.name ?? "Former member").join(", ") : "Any admin");
  const step = open?.kind === "step" ? value.ncrChain[open.i] : null;
  const code = open?.kind === "code" ? value.rfiCodes[open.i] : null;
  const setStep = (patch: { label?: string; user_ids?: string[] }) => set({ ncrChain: value.ncrChain.map((s, i) => (i === open!.i ? { ...s, ...patch } : s)) });
  const setCode = (patch: Partial<NonNullable<typeof code>>) => set({ rfiCodes: value.rfiCodes.map((s, i) => (i === open!.i ? { ...s, ...patch } : s)) });
  const moveStep = (by: number) => {
    const to = open!.i + by;
    if (to < 0 || to >= value.ncrChain.length) return;
    const next = [...value.ncrChain];
    [next[open!.i], next[to]] = [next[to], next[open!.i]];
    set({ ncrChain: next }); setOpen({ kind: "step", i: to });
  };

  return (
    <div className={`${css.stack} bpm-tap`} style={{ maxWidth: 820 }} data-guide="quality.settings">
      <TopAlert message={error} />
      <SettingsSave dirty={dirty} saving={saving} saved={saved} onSave={() => void save()} />
      <SettingsSection id="quality.stages" title="Stages in use" summary={value.stages.map((s) => STAGE_LABEL[s]).join(", ")} info={QUALITY_TIPS.stages} defaultOpen>
        <div className={css.chips}>
          {QUALITY_STAGES.map((s) => (
            <button key={s} type="button" className={css.chip} aria-pressed={value.stages.includes(s)} disabled={s === "other"} data-guide="quality.settings.stage"
              onClick={() => set({ stages: QUALITY_STAGES.filter((x) => (x === s ? !value.stages.includes(s) : value.stages.includes(x))) })}>
              {STAGE_LABEL[s]}
            </button>
          ))}
        </div>
      </SettingsSection>
      <div className={css.card}>
        <SettingsRow label="Hold pieces when a test fails" help={QUALITY_TIPS.holdOnFailedTest} first>
          <input type="checkbox" checked={value.holdOnFailedTest} onChange={(e) => set({ holdOnFailedTest: e.target.checked })} style={{ width: 22, height: 22 }} aria-label="Hold pieces when a test fails" data-guide="quality.settings.hold" />
        </SettingsRow>
      </div>
      <SettingsSection id="quality.chain" title="NCR approval steps" summary={value.ncrChain.map((s) => s.label).join(" → ") || "Closes on send"} info={QUALITY_TIPS.ncrChain}>
        <RowTable label="NCR approval steps" columns={["Step", "People"]} empty={<div className={css.muted}>No steps: an NCR closes when it is sent.</div>}
          rows={value.ncrChain.map((s, i) => ({ id: String(i), openLabel: `${s.label}: edit`, onOpen: () => setOpen({ kind: "step", i }), cells: [`${i + 1}. ${s.label}`, names(s.user_ids)] }))} />
        {value.ncrChain.length < 6 && <Button variant="quiet" data-guide="quality.settings.add_step" onClick={() => { set({ ncrChain: [...value.ncrChain, { label: "New step" }] }); setOpen({ kind: "step", i: value.ncrChain.length }); }}>Add step</Button>}
      </SettingsSection>
      <SettingsSection id="quality.codes" title="Customer answer codes" summary={value.rfiCodes.map((c) => c.code).join(", ")} info={QUALITY_TIPS.rfiCodes}>
        <RowTable label="Customer answer codes" columns={["Code", "Label", "Accepts the work"]}
          rows={value.rfiCodes.map((c, i) => ({ id: String(i), openLabel: `${c.label}: edit`, onOpen: () => setOpen({ kind: "code", i }), cells: [c.code, c.label, c.accepts ? "Yes" : "No"] }))} />
        {value.rfiCodes.length < 6 && <Button variant="quiet" data-guide="quality.settings.add_code" onClick={() => { set({ rfiCodes: [...value.rfiCodes, { code: String.fromCharCode(65 + value.rfiCodes.length), label: "New code", accepts: false }] }); setOpen({ kind: "code", i: value.rfiCodes.length }); }}>Add code</Button>}
      </SettingsSection>
      <SettingsSection id="quality.departments" title="Departments" summary={value.departments.join(", ")}>
        <ChipList label="Department" items={value.departments} onChange={(departments) => set({ departments })} />
      </SettingsSection>
      <SettingsSection id="quality.causes" title="Causes" summary={value.causes.join(", ")}>
        <ChipList label="Cause" items={value.causes} onChange={(causes) => set({ causes })} />
      </SettingsSection>

      {step && open && (
        <SidePanel title="Approval step" onClose={() => setOpen(null)} actions={
          <>
            <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-sm bpm-btn-icon" aria-label="Move step up" onClick={() => moveStep(-1)}><ArrowIcon up /></button>
            <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-sm bpm-btn-icon" aria-label="Move step down" onClick={() => moveStep(1)}><ArrowIcon /></button>
            <Button size="sm" variant="danger" onClick={() => { set({ ncrChain: value.ncrChain.filter((_, i) => i !== open.i) }); setOpen(null); }}>Remove</Button>
          </>
        }>
          <SettingsField label="Name"><input className="bpm-input" value={step.label} maxLength={80} onChange={(e) => setStep({ label: e.target.value })} /></SettingsField>
          <Field label="People" hint="None ticked: any admin">
            <div>
              {members.map((m) => (
                <label key={m.user_id} className={css.row} style={{ minHeight: 44, fontSize: 13 }}>
                  <input type="checkbox" style={{ width: 20, height: 20 }} checked={step.user_ids?.includes(m.user_id) ?? false}
                    onChange={(e) => setStep({ user_ids: e.target.checked ? [...(step.user_ids ?? []), m.user_id] : (step.user_ids ?? []).filter((x) => x !== m.user_id) })} />
                  {m.name}
                </label>
              ))}
            </div>
          </Field>
        </SidePanel>
      )}
      {code && open && (
        <SidePanel title="Answer code" onClose={() => setOpen(null)} actions={<Button size="sm" variant="danger" onClick={() => { set({ rfiCodes: value.rfiCodes.filter((_, i) => i !== open.i) }); setOpen(null); }}>Remove</Button>}>
          <SettingsField label="Code"><input className="bpm-input" value={code.code} maxLength={8} onChange={(e) => setCode({ code: e.target.value })} /></SettingsField>
          <SettingsField label="Label"><input className="bpm-input" value={code.label} maxLength={80} onChange={(e) => setCode({ label: e.target.value })} /></SettingsField>
          <label className={css.row} style={{ minHeight: 44, fontSize: 13 }}><input type="checkbox" style={{ width: 20, height: 20 }} checked={code.accepts} onChange={(e) => setCode({ accepts: e.target.checked })} /> Accepts the work</label>
        </SidePanel>
      )}
    </div>
  );
}

function ChipList({ label, items, onChange }: { label: string; items: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState("");
  const add = () => { const t = text.trim(); if (t && !items.includes(t) && items.length < 30) onChange([...items, t]); setText(""); };
  return (
    <div className={css.stack}>
      <div className={css.chips}>
        {items.map((x) => (
          <button key={x} type="button" className={css.chip} aria-label={`Remove ${x}`} onClick={() => onChange(items.filter((y) => y !== x))}>{x} <CrossIcon /></button>
        ))}
      </div>
      <div className={css.row}>
        <input className={`bpm-input ${css.grow} ${css.input}`} aria-label={`New ${label.toLowerCase()}`} value={text} maxLength={80} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} />
        <Button onClick={add} disabled={!text.trim()}>Add</Button>
      </div>
    </div>
  );
}
