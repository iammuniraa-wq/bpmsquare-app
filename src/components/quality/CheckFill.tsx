"use client";

import { useState } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { evaluateCheck, photoKey, rangeText, resolveBound, lookupIn, sectionProgress, meanVariation } from "@/lib/quality/evaluate";
import { isPerSubject, isRequired } from "@/lib/quality/template";
import type { Answer, CheckResult, TemplateItem, TemplateSection } from "@/lib/quality/types";
import type { QualityCheck } from "@/lib/types";
import { CameraIcon, CrossIcon, Fold } from "./shared";
import css from "./Quality.module.css";

export type Subject = { id: string; label: string; outcome: "pass" | "fail" | null; element_item_id: string | null; piece_no: number | null };
export type CheckFile = { id: string; item_id: string | null; subject_id: string | null; row_no: number | null; kind: string };

type Where = { itemId: string; subjectId?: string; row?: number };
type Props = {
  check: QualityCheck;
  subjects: Subject[];
  files: CheckFile[];
  result: CheckResult;
  readOnly: boolean;
  onChange: (next: CheckResult) => void;
  onPhotos: (where: Where, files: FileList) => void;
  onRemovePhoto: (id: string) => void;
};

/** The photos attached to one answer. */
function Photos({ files, readOnly, onAdd, onRemove, label }: { files: CheckFile[]; readOnly: boolean; onAdd: (f: FileList) => void; onRemove: (id: string) => void; label: string }) {
  return (
    <div className={css.thumbs}>
      {files.map((f) => (
        <span key={f.id} className={css.thumb}>
          <a href={`/api/quality/files/${f.id}`} target="_blank" rel="noreferrer" aria-label={`Open photo of ${label}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/quality/files/${f.id}`} alt={label} />
          </a>
          {!readOnly && <button type="button" className={css.thumbRemove} aria-label="Remove photo" onClick={() => onRemove(f.id)}><CrossIcon /></button>}
        </span>
      ))}
      {!readOnly && (
        <label className={css.camera} data-guide="quality.check.photo">
          <CameraIcon />
          <span className="bpm-sr-only">Add photo of {label}</span>
          <input type="file" accept="image/*" capture="environment" multiple onChange={(e) => { if (e.target.files?.length) onAdd(e.target.files); e.target.value = ""; }} />
        </label>
      )}
    </div>
  );
}

export default function CheckFill({ check, subjects, files, result, readOnly, onChange, onPhotos, onRemovePhoto }: Props) {
  const def = check.definition;
  const subjectIds = subjects.map((s) => s.id);
  const keys = new Set(files.filter((f) => f.kind === "photo" && f.item_id).map((f) => photoKey(f.item_id!, f.subject_id, f.row_no)));
  const evaluation = evaluateCheck(def, result, subjectIds, keys, check.comment);
  const firstOpen = def.sections.find((s) => { const p = sectionProgress(s, result, subjectIds, keys); return p.answered < p.total; }) ?? def.sections[0];
  const [open, setOpen] = useState(readOnly ? "" : firstOpen?.id ?? "");

  const answerAt = (w: Where, section: TemplateSection): Answer | undefined =>
    w.row !== undefined ? result.rows?.[section.id]?.[w.row]?.[w.itemId] : w.subjectId ? result.subjects?.[w.subjectId]?.[w.itemId] : result.check?.[w.itemId];

  function write(w: Where, section: TemplateSection, patch: Partial<Answer>) {
    const merge = (a?: Answer): Answer => ({ ...(a ?? { v: null }), ...patch }) as Answer;
    if (w.row !== undefined) {
      const rows = [...(result.rows?.[section.id] ?? [])];
      while (rows.length <= w.row) rows.push({});
      rows[w.row] = { ...rows[w.row], [w.itemId]: merge(rows[w.row][w.itemId]) };
      onChange({ ...result, rows: { ...result.rows, [section.id]: rows } });
    } else if (w.subjectId) {
      const own = result.subjects?.[w.subjectId] ?? {};
      onChange({ ...result, subjects: { ...result.subjects, [w.subjectId]: { ...own, [w.itemId]: merge(own[w.itemId]) } } });
    } else {
      onChange({ ...result, check: { ...result.check, [w.itemId]: merge(result.check?.[w.itemId]) } });
    }
  }

  const photosAt = (w: Where) => files.filter((f) => f.kind === "photo" && f.item_id === w.itemId && (f.subject_id ?? undefined) === w.subjectId && (f.row_no ?? undefined) === w.row);
  const failedAt = (w: Where) => evaluation.failures.some((f) => f.itemId === w.itemId && f.subjectId === w.subjectId && f.row === w.row);

  function control(item: TemplateItem, section: TemplateSection, w: Where, compact = false) {
    const a = answerAt(w, section);
    const value = a?.v ?? "";
    const set = (v: unknown) => write(w, section, { v: v as Answer["v"] });
    const bad = failedAt(w);
    const range = item.kind === "measure" && item.bound ? resolveBound(item.bound, lookupIn(result, w.row !== undefined ? result.rows?.[section.id]?.[w.row] : undefined)) : null;
    const labelText = item.label;
    let body: React.ReactNode;
    if (item.kind === "ok") {
      const options = [["ok", "OK"], ["nok", "Not OK"], ...(item.na === false ? [] : [["na", "N/A"]])] as const;
      body = (
        <span className={css.tri} role="group" aria-label={labelText}>
          {options.map(([v, text]) => (
            <button key={v} type="button" className={css.triButton} data-v={v} aria-pressed={value === v} disabled={readOnly} onClick={() => set(value === v ? null : v)} data-guide={`quality.check.${v}`}>{text}</button>
          ))}
        </span>
      );
    } else if (item.kind === "measure" || item.kind === "number") {
      body = (
        <span className={css.answer}>
          <input type="number" inputMode="decimal" step="any" className={`bpm-input ${compact ? "" : css.number}`} aria-label={labelText} aria-invalid={bad} disabled={readOnly}
            value={value as number | string} onChange={(e) => set(e.target.value === "" ? null : Number(e.target.value))} />
          {!compact && item.unit && <span className={css.muted}>{item.unit}</span>}
          {range && <span className={bad ? css.err : css.hint}>{rangeText(range, item.unit)}</span>}
        </span>
      );
    } else if (item.kind === "choice") {
      body = compact ? (
        <select className="bpm-input" aria-label={labelText} disabled={readOnly} value={String(value)} onChange={(e) => set(e.target.value || null)}>
          <option value="">—</option>
          {(item.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <span className={css.chips} role="group" aria-label={labelText}>
          {(item.options ?? []).map((o) => <button key={o} type="button" className={css.chip} aria-pressed={value === o} disabled={readOnly} onClick={() => set(value === o ? null : o)}>{o}</button>)}
        </span>
      );
    } else if (item.kind === "photo") {
      body = <Photos files={photosAt(w)} readOnly={readOnly} label={labelText} onAdd={(f) => onPhotos(w, f)} onRemove={onRemovePhoto} />;
    } else {
      body = <input type={item.kind === "date" ? "date" : item.kind === "time" ? "time" : "text"} className={`bpm-input ${compact ? "" : css.input}`} aria-label={labelText} disabled={readOnly}
        value={String(value)} maxLength={500} onChange={(e) => set(e.target.value === "" ? null : e.target.value)} />;
    }
    const needsProof = item.kind === "ok" && value === "nok";
    return (
      <>
        {body}
        {(needsProof || !!a?.note) && item.kind !== "photo" && (
          <>
            <input className={`bpm-input ${css.noteBox}`} aria-label={`Note on ${labelText}`} placeholder="Note" disabled={readOnly} maxLength={500} value={a?.note ?? ""} onChange={(e) => write(w, section, { note: e.target.value })} />
            <Photos files={photosAt(w)} readOnly={readOnly} label={labelText} onAdd={(f) => onPhotos(w, f)} onRemove={onRemovePhoto} />
          </>
        )}
      </>
    );
  }

  return (
    <div className={css.stack}>
      {def.sections.map((section) => {
        const p = sectionProgress(section, result, subjectIds, keys);
        const failed = evaluation.failures.some((f) => section.items.some((i) => i.id === f.itemId));
        const rows = result.rows?.[section.id] ?? [];
        const count = Math.max(rows.length, section.repeat?.min ?? 0);
        const rule = section.rules?.[0];
        const mean = rule ? meanVariation(rows, rule.item, rule.nominalFrom, result) : null;
        return (
          <Fold key={section.id} id={`check.${check.id}.${section.id}`} title={section.title} count={`${p.answered} / ${p.total}`} alert={failed}
            open={open === section.id} onToggle={() => setOpen(open === section.id ? "" : section.id)}>
            {!section.repeat && section.items.map((item) => (
              <div key={item.id} className={css.item}>
                <div className={css.itemLabel}>{item.label}{isRequired(item) ? "" : <span className={css.hint}>optional</span>}{item.hint && <InfoTip label={item.label}>{item.hint}</InfoTip>}</div>
                {isPerSubject(section, item) ? (
                  <>
                    {!readOnly && item.kind === "ok" && subjects.length > 1 && (
                      <button type="button" className="bpm-btn bpm-btn-quiet bpm-btn-md" onClick={() => {
                        const next = { ...result.subjects };
                        for (const s of subjects) next[s.id] = { ...next[s.id], [item.id]: { ...next[s.id]?.[item.id], v: "ok" } };
                        onChange({ ...result, subjects: next });
                      }} data-guide="quality.check.all_ok">All OK</button>
                    )}
                    {subjects.map((s) => (
                      <div key={s.id} className={css.pieceRow}>
                        <span className={css.pieceName}>{s.label}</span>
                        {control(item, section, { itemId: item.id, subjectId: s.id })}
                      </div>
                    ))}
                  </>
                ) : (
                  <div className={css.answer}>{control(item, section, { itemId: item.id })}</div>
                )}
              </div>
            ))}
            {section.repeat && (
              <>
                <div className={css.scroll}>
                  <table className={css.rowsTable}>
                    <thead><tr><th>{section.repeat.label}</th>{section.items.map((i) => <th key={i.id}>{i.label}{i.unit ? ` (${i.unit})` : ""}</th>)}</tr></thead>
                    <tbody>
                      {Array.from({ length: count }, (_, n) => (
                        <tr key={n}>
                          <td data-label={section.repeat!.label}>{section.repeat!.start + n}</td>
                          {section.items.map((item) => <td key={item.id} data-label={item.label}>{control(item, section, { itemId: item.id, row: n }, true)}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!readOnly && count < section.repeat.max && (
                  <button type="button" className="bpm-btn bpm-btn-secondary bpm-btn-md" data-guide="quality.check.add_row"
                    onClick={() => onChange({ ...result, rows: { ...result.rows, [section.id]: [...rows, ...Array.from({ length: count + 1 - rows.length }, () => ({}))] } })}>
                    Add row
                  </button>
                )}
                {rule && mean !== null && (
                  <div className={Math.abs(mean) > rule.pct ? css.err : css.okText}>Mean variation {mean > 0 ? "+" : ""}{mean.toFixed(1)} %, allowed ± {rule.pct} %</div>
                )}
              </>
            )}
          </Fold>
        );
      })}
    </div>
  );
}
