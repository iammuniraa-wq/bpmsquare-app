"use client";

import { useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import StatusPill from "@/components/ui/StatusPill";
import TopAlert from "@/components/ui/TopAlert";
import { ROUTES } from "@/lib/constants";
import { areaMm2, densityKgM3, heightMm, strengthMpa, type AgeSummary } from "@/lib/quality/strength";
import { QUALITY_TIPS } from "@/lib/quality/tips";
import { SAMPLE_LABEL, SAMPLE_TONE } from "@/lib/quality/words";
import type { QualityTestResult, QualityTestSample } from "@/lib/types";
import type { RaisePreset } from "./RaiseNcrPanel";
import { day, Fold, send, useLoad } from "./shared";
import css from "./Quality.module.css";

type SampleData = {
  sample: QualityTestSample; results: QualityTestResult[]; summary: AgeSummary[];
  subjects: { id: string; label: string; element_item_id: string | null; piece_no: number | null }[];
  ncrs: { id: string; ref: string | null }[]; canEdit: boolean;
};

export default function SamplePanel({ id, onClose, onChanged, onRaise }: { id: string | null; onClose: () => void; onChanged: () => void; onRaise: (p: RaisePreset) => void }) {
  const [current, setCurrent] = useState(id);
  return current
    ? <OpenSample id={current} onClose={onClose} onChanged={onChanged} onRaise={onRaise} />
    : <NewSample onClose={onClose} onMade={(made) => { setCurrent(made); onChanged(); }} />;
}

const num = (v: string): number | null => (v.trim() === "" ? null : Number(v));

function NewSample({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [f, setF] = useState({
    mix_ref: "", cast_date: new Date().toLocaleDateString("en-CA"), required_mpa: "", specimen: "cylinder", diameter_mm: "150", height_mm: "300", side_mm: "150",
    project_label: "", place_label: "", pieces: "", ages: "3, 7, 28", specimens_per_age: "3", slump_mm: "", concrete_temp_c: "", air_temp_c: "", shift: "", note: "",
  });
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });

  async function save() {
    setBusy(true); setProblem("");
    const r = await send<{ sample: { id: string } }>("/api/quality/samples", "POST", {
      mix_ref: f.mix_ref, cast_date: f.cast_date, required_mpa: num(f.required_mpa), specimen: f.specimen === "cube" ? "cube" : "cylinder",
      diameter_mm: num(f.diameter_mm), height_mm: num(f.height_mm), side_mm: num(f.side_mm),
      project_label: f.project_label || null, place_label: f.place_label || null, shift: f.shift || null, note: f.note || null,
      ages: f.ages.split(/[,\s]+/).filter(Boolean).map(Number), specimens_per_age: num(f.specimens_per_age),
      slump_mm: num(f.slump_mm), concrete_temp_c: num(f.concrete_temp_c), air_temp_c: num(f.air_temp_c),
      subjects: f.pieces.split("\n").map((l) => l.trim()).filter(Boolean).map((label) => ({ label })),
    });
    setBusy(false);
    if (!r.ok) { setProblem(r.error); return; }
    onMade(r.data.sample.id);
  }

  const input = (label: string, key: keyof typeof f, type = "text", required = false, info?: string) => (
    <Field label={label} required={required} info={info}>
      <input type={type} step={type === "number" ? "any" : undefined} className={`bpm-input ${css.input}`} value={f[key]} onChange={(e) => set({ [key]: e.target.value })} data-guide={`quality.sample.${key}`} />
    </Field>
  );
  return (
    <SidePanel title="New test sample" onClose={onClose} actions={<Button size="sm" variant="primary" loading={busy} onClick={() => void save()} data-guide="quality.sample.save">Save</Button>}>
      <div className="bpm-tap">
        <TopAlert message={problem} />
        {input("Mix ref", "mix_ref", "text", true)}
        {input("Cast date", "cast_date", "date", true)}
        {input("Required MPa", "required_mpa", "number", true)}
        <Field label="Specimen" info={QUALITY_TIPS.specimen}>
          <select className={`bpm-input ${css.input}`} value={f.specimen} data-guide="quality.sample.specimen"
            onChange={(e) => set({ specimen: e.target.value, ...(e.target.value === "cylinder" ? { diameter_mm: "150", height_mm: "300" } : {}) })}>
            <option value="cylinder">Cylinder 150 x 300</option>
            <option value="cube">Cube 150</option>
            <option value="other">Other size</option>
          </select>
        </Field>
        {f.specimen === "other" && <div className={css.grid2}>{input("Diameter mm", "diameter_mm", "number")}{input("Height mm", "height_mm", "number")}</div>}
        {input("Project", "project_label")}
        {input("Table / bed", "place_label")}
        <Field label="Pieces" hint="One per line, optional"><textarea className="bpm-input" rows={3} value={f.pieces} onChange={(e) => set({ pieces: e.target.value })} data-guide="quality.sample.pieces" /></Field>
        <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-md" aria-expanded={more} onClick={() => setMore(!more)} data-guide="quality.sample.more">{more ? "Less" : "More"}</button>
        {more && (
          <>
            {input("Test ages in days", "ages", "text", false, QUALITY_TIPS.ages)}
            {input("Specimens per age", "specimens_per_age", "number")}
            {input("Slump mm", "slump_mm", "number")}
            {input("Concrete °C", "concrete_temp_c", "number")}
            {input("Air °C", "air_temp_c", "number")}
            {input("Shift", "shift")}
            {input("Note", "note")}
          </>
        )}
      </div>
    </SidePanel>
  );
}

function OpenSample({ id, onClose, onChanged, onRaise }: { id: string; onClose: () => void; onChanged: () => void; onRaise: (p: RaisePreset) => void }) {
  const { data, error, reload } = useLoad<SampleData>(`/api/quality/samples/${id}`);
  const [problem, setProblem] = useState("");
  if (!data) return <SidePanel title="Test sample" onClose={onClose}><TopAlert message={error} />{!error && <div className={css.muted}>Loading…</div>}</SidePanel>;
  const { sample, summary, results, subjects, ncrs, canEdit } = data;
  const last = summary[summary.length - 1];
  const done = async () => { await reload(); onChanged(); };

  async function cancel() {
    const reason = window.prompt("Why is this sample cancelled?");
    if (!reason) return;
    const r = await send(`/api/quality/samples/${id}/cancel`, "POST", { reason });
    if (!r.ok) { setProblem(r.error); return; }
    await done();
  }

  return (
    <SidePanel title={sample.ref ?? "Test sample"} subtitle={`${sample.mix_ref} · cast ${day(sample.cast_date)}`} onClose={onClose}
      actions={canEdit && sample.status !== "cancelled" ? <Button size="sm" variant="quiet" onClick={() => void cancel()} data-guide="quality.sample.cancel">Cancel sample</Button> : undefined}>
      <div className={`${css.stack} bpm-tap`}>
        <TopAlert message={problem} />
        <div className={css.row}>
          <StatusPill label={SAMPLE_LABEL[sample.status]} tone={SAMPLE_TONE[sample.status]} />
          <span>Required {sample.required_mpa} MPa</span>
          {subjects.length > 0 && <span className={css.muted}>{subjects.map((s) => s.label).join(", ")}</span>}
        </div>
        <div className={css.bar}>
          {summary.map((a) => (
            <div key={a.age} className={css.barCol}>
              <span>{a.average ?? "–"}</span>
              <div className={css.barTrack}><div className={css.barFill} data-short={a.average !== null && a.average < sample.required_mpa && a.age === last.age} style={{ height: `${Math.min(100, ((a.average ?? 0) / (sample.required_mpa * 1.25)) * 100)}%` }} /></div>
              <span>{a.age} d</span>
            </div>
          ))}
        </div>
        {sample.status === "failed" && (
          <div className={css.row}>
            <span className={css.err} role="alert">Below the required strength</span>
            {canEdit && !ncrs.length && (
              <Button size="sm" variant="primary" data-guide="quality.sample.raise" onClick={() => onRaise({
                sample_id: sample.id, title: `${sample.ref}: ${sample.mix_ref} below required strength`, project_label: sample.project_label,
                subjects: subjects.map((s) => (s.element_item_id && s.piece_no ? { element_item_id: s.element_item_id, piece_no: s.piece_no } : { label: s.label })),
              })}>Raise NCR</Button>
            )}
          </div>
        )}
        {ncrs.map((n) => <Link key={n.id} className={css.link} href={ROUTES.qualityNcr(n.id)}>{n.ref}</Link>)}
        {summary.map((a) => (
          <AgeBlock key={`${a.age}.${results.filter((r) => r.age_days === a.age).length}`} sample={sample} age={a}
            results={results.filter((r) => r.age_days === a.age)} readOnly={!canEdit || sample.status !== "open"} onSaved={done} />
        ))}
      </div>
    </SidePanel>
  );
}

function AgeBlock({ sample, age, results, readOnly, onSaved }: { sample: QualityTestSample; age: AgeSummary; results: QualityTestResult[]; readOnly: boolean; onSaved: () => Promise<void> }) {
  const [rows, setRows] = useState(() => Array.from({ length: sample.specimens_per_age }, (_, i) => {
    const r = results.find((x) => x.specimen_no === i + 1);
    return { weight: r?.weight_g?.toString() ?? "", load: r?.load_kn?.toString() ?? "" };
  }));
  const [testedOn, setTestedOn] = useState(results[0]?.tested_on ?? new Date().toLocaleDateString("en-CA"));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const area = areaMm2(sample);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  async function save() {
    setBusy(true); setProblem("");
    const r = await send(`/api/quality/samples/${sample.id}/results`, "PUT", {
      age_days: age.age, tested_on: testedOn, specimens: rows.map((x, i) => ({ no: i + 1, weight_g: num(x.weight), load_kn: num(x.load) })),
    });
    setBusy(false);
    if (!r.ok) { setProblem(r.error); return; }
    await onSaved();
  }

  return (
    <Fold id={`sample.${sample.id}.${age.age}`} title={`${age.age} days`} count={age.average !== null ? `${age.average} MPa` : `due ${day(age.due)}`}
      defaultOpen={age.state === "due" || age.state === "overdue" || age.state === "partial"}
      action={!readOnly ? <Button size="sm" variant="primary" loading={busy} onClick={() => void save()} data-guide="quality.sample.results">Save results</Button> : undefined}>
      <TopAlert message={problem} />
      <Field label="Tested on"><input type="date" className={`bpm-input ${css.input}`} disabled={readOnly} value={testedOn} onChange={(e) => setTestedOn(e.target.value)} /></Field>
      <table className={css.rowsTable}>
        <thead><tr><th>Specimen</th><th>Weight g</th><th>Load kN</th><th>Strength MPa</th><th>Density kg/m³</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td data-label="Specimen">{i + 1}</td>
              <td data-label="Weight g"><input type="number" inputMode="decimal" step="any" className="bpm-input" aria-label={`Weight of specimen ${i + 1}`} disabled={readOnly} value={r.weight} onChange={(e) => set(i, { weight: e.target.value })} /></td>
              <td data-label="Load kN"><input type="number" inputMode="decimal" step="any" className="bpm-input" aria-label={`Load of specimen ${i + 1}`} disabled={readOnly} value={r.load} onChange={(e) => set(i, { load: e.target.value })} /></td>
              <td data-label="Strength MPa">{Number(r.load) > 0 ? strengthMpa(Number(r.load), area) : "–"}</td>
              <td data-label="Density kg/m³">{Number(r.weight) > 0 ? densityKgM3(Number(r.weight), area, heightMm(sample)) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Fold>
  );
}
