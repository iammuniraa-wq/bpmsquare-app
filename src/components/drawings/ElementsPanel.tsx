"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import EmptyState from "@/components/ui/EmptyState";
import { Select } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { ELEMENT_FIELDS, ELEMENT_FIELD_LABEL, type ElementField, type Quantity } from "@/lib/drawings/schedule";
import { DRAWING_TIPS } from "@/lib/drawings/tips";
import { ELEMENT_STATUS_STYLE, type ElementStatusAnswer, type ElementStatusKey } from "@/lib/erpInsights/elementStatus";
import { pillar } from "@/lib/theme";
import StatusPill from "@/components/ui/StatusPill";
import type { ElementRow } from "@/lib/drawings/types";
import { STATUS_LABEL } from "@/lib/drawings/types";
import { attachFile, call } from "./api";
import { fmtNum, type RevisionView } from "./view";
import s from "./Drawings.module.css";

// The Elements tab: what a revision declares (read from a schedule), and, on a draft, the loader: drop a file, see what would be read
// (headers, the column map, the units, ten rows, warnings), confirm any unit the file does not state, then load. Nothing is fetched from
// anywhere: a person drops the file.

type Preview = {
  headers: string[]; map: Partial<Record<ElementField, string>>; sheet: string; sheets: string[];
  units: Record<Quantity, { unit: string; assumed: boolean }>; unitChoices: Record<Quantity, string[]>; confirmUnits: Quantity[];
  count: number; skipped: number; warnings: { row?: number; message: string }[]; sample: Partial<ElementRow>[];
};

type AiPreview = {
  count: number; elements: Partial<ElementRow>[]; warnings: { row?: number; message: string }[]; notes: string; low_confidence: number; dropped: number;
  skipped: { name: string; reason: string }[]; file_name: string;
};

export default function ElementsPanel({ drawingId, revisions, canEdit, isAdmin }: { drawingId: string; revisions: RevisionView[]; canEdit: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const feel = useFeel();
  const ordered = [...revisions].sort((a, b) => b.rev_no - a.rev_no);
  const open = ordered.find((r) => r.status === "draft") ?? ordered[0];
  const [revId, setRevId] = useState(open?.id ?? "");
  const rev = ordered.find((r) => r.id === revId) ?? open;
  const [rows, setRows] = useState<ElementRow[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [map, setMap] = useState<Partial<Record<ElementField, string>>>({});
  const [units, setUnits] = useState<Partial<Record<Quantity, string>>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [saveMap, setSaveMap] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shown, setShown] = useState(100);
  const input = useRef<HTMLInputElement>(null);
  const aiInput = useRef<HTMLInputElement>(null);
  const [ai, setAi] = useState<AiPreview | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");

  const load = useCallback(async () => {
    if (!revId) return;
    setRows(null);
    const r = await call<{ elements: ElementRow[] }>(`/api/drawings/${drawingId}/revisions/${revId}/elements`, "GET");
    setRows(r.ok ? r.data.elements : []);
  }, [drawingId, revId]);
  useEffect(() => { void load(); }, [load]);

  // The D365 production status of each element (read-back, never the ERP itself). Anything that goes wrong leaves the table uncoloured.
  const [prod, setProd] = useState<ElementStatusAnswer | null>(null);
  useEffect(() => {
    let live = true;
    setProd(null);
    if (!revId) return;
    void call<ElementStatusAnswer>(`/api/drawings/${drawingId}/revisions/${revId}/production-status`, "GET").then((r) => { if (live && r.ok && r.data.available) setProd(r.data); });
    return () => { live = false; };
  }, [drawingId, revId, rows !== null]);

  async function send(mode: "preview" | "load", f: File, m = map, u = units) {
    setBusy(true); setError("");
    const form = new FormData();
    form.set("file", f); form.set("mode", mode);
    form.set("map", JSON.stringify({ columns: m, units: u }));
    if (confirmed) form.set("confirm_units", "true");
    if (saveMap) form.set("save_map", "true");
    try {
      const res = await fetch(`/api/drawings/${drawingId}/revisions/${revId}/elements`, { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) { setError(typeof json.error === "string" ? json.error : "The schedule could not be read"); return; }
      if (mode === "preview") {
        const p = json as unknown as Preview;
        setPreview(p); setMap(p.map);
        setUnits(Object.fromEntries(Object.entries(p.units).map(([q, x]) => [q, x.unit])) as Partial<Record<Quantity, string>>);
        setConfirmed(p.confirmUnits.length === 0);
      } else {
        feel.toast({ text: `${json.count as number} elements loaded`, tone: "success" });
        setPreview(null); setFile(null);
        await load();
        router.refresh();
      }
    } finally { setBusy(false); }
  }

  async function aiRead(files: File[]) {
    setAiBusy(true); setAiError(""); setAi(null);
    const form = new FormData();
    for (const f of files) form.append("files", f);
    try {
      const res = await fetch(`/api/drawings/${drawingId}/revisions/${revId}/elements/ai`, { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) setAiError(typeof json.error === "string" ? json.error : "The file could not be read");
      else {
        setAi(json as unknown as AiPreview);
        // A revision with no file keeps the one that was just read, so the register shows it and it need not be chosen again.
        if (rev && !rev.file_path && rev.status === "draft" && files.length === 1) {
          const up = await attachFile(drawingId, revId, files[0]);
          if (up.ok) router.refresh();
        }
      }
    } catch { setAiError("Network error. Try again."); }
    setAiBusy(false);
  }

  async function aiReadStored() {
    setAiBusy(true); setAiError(""); setAi(null);
    try {
      const res = await fetch(`/api/drawings/${drawingId}/revisions/${revId}/elements/ai`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ use_stored: true }) });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) setAiError(typeof json.error === "string" ? json.error : "The stored file could not be read");
      else setAi(json as unknown as AiPreview);
    } catch { setAiError("Network error. Try again."); }
    setAiBusy(false);
  }

  async function aiLoad() {
    if (!ai) return;
    setAiBusy(true); setAiError("");
    try {
      const res = await fetch(`/api/drawings/${drawingId}/revisions/${revId}/elements/ai`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ elements: ai.elements, file_name: ai.file_name }) });
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) { setAiError(typeof json.error === "string" ? json.error : "The elements could not be loaded"); setAiBusy(false); return; }
      feel.toast({ text: `${json.count as number} elements loaded`, tone: "success" });
      setAi(null);
      await load();
      router.refresh();
    } catch { setAiError("Network error. Try again."); }
    setAiBusy(false);
  }

  if (!rev) return <EmptyState title="No revision yet" text="Start a revision first, then load its element schedule." />;
  const isDraft = rev.status === "draft" && canEdit && rev.canEdit;

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className={s.toolbar}>
        <label className="bpm-t-label" htmlFor="el-rev">Revision</label>
        <Select id="el-rev" value={revId} onChange={(e) => { setRevId(e.target.value); setPreview(null); setFile(null); setShown(100); }} style={{ maxWidth: 240 }}>
          {ordered.map((r) => <option key={r.id} value={r.id}>{r.rev_label} ({STATUS_LABEL[r.status]})</option>)}
        </Select>
        <InfoTip label="Elements">{DRAWING_TIPS.elements}</InfoTip>
      </div>

      {isDraft && (
        <Card title="Load a schedule" info={DRAWING_TIPS.schedule} padding={14}>
          <input ref={input} type="file" accept=".xlsx,.csv" hidden data-guide="drawings.schedule_input"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setFile(f); void send("preview", f, {}, {}); } }} />
          <div className={s.actions}>
            <Button size="sm" onClick={() => input.current?.click()} loading={busy && !preview} data-guide="drawings.schedule_pick">{file ? "Choose another file" : "Choose an Excel or CSV schedule"}</Button>
            {file && <span className={s.quiet}>{file.name}</span>}
          </div>
          {error && <div role="alert" className={s.alert} style={{ marginTop: 10 }}>{error}</div>}

          {preview && (
            <div style={{ marginTop: 12, display: "grid", gap: 12 }}>
              <div className={s.two}>
                <div>
                  <div className="bpm-t-label" style={{ marginBottom: 6 }}>Columns</div>
                  <div style={{ display: "grid", gap: 6 }}>
                    {ELEMENT_FIELDS.map((f) => (
                      <label key={f} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8, alignItems: "center", fontSize: 12.5 }}>
                        <span>{ELEMENT_FIELD_LABEL[f]}</span>
                        <Select value={map[f] ?? ""} onChange={(e) => { const next = { ...map }; if (e.target.value) next[f] = e.target.value; else delete next[f]; setMap(next); }}>
                          <option value="">Not in the file</option>
                          {preview.headers.filter(Boolean).map((h) => <option key={h} value={h}>{h}</option>)}
                        </Select>
                      </label>
                    ))}
                  </div>
                  <p className={s.quiet} style={{ fontSize: 12, margin: "8px 0 0" }}>Per piece <InfoTip label="Per piece">{DRAWING_TIPS.perPiece}</InfoTip></p>
                </div>
                <div>
                  <div className="bpm-t-label" style={{ marginBottom: 6 }}>Units <InfoTip label="Units">{DRAWING_TIPS.units}</InfoTip></div>
                  <div style={{ display: "grid", gap: 6 }}>
                    {(Object.keys(preview.unitChoices) as Quantity[]).map((q) => (
                      <label key={q} style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 8, alignItems: "center", fontSize: 12.5 }}>
                        <span style={{ textTransform: "capitalize" }}>{q}{preview.confirmUnits.includes(q) ? " (assumed)" : ""}</span>
                        <Select value={units[q] ?? preview.units[q].unit} onChange={(e) => setUnits({ ...units, [q]: e.target.value })}>
                          {preview.unitChoices[q].map((u) => <option key={u} value={u}>{u}</option>)}
                        </Select>
                      </label>
                    ))}
                  </div>
                  {preview.confirmUnits.length > 0 && (
                    <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, fontSize: 13, minHeight: 44 }}>
                      <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                      <span>These units are right</span>
                    </label>
                  )}
                  {isAdmin && (
                    <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, minHeight: 44 }}>
                      <input type="checkbox" checked={saveMap} onChange={(e) => setSaveMap(e.target.checked)} />
                      <span>Keep these columns for this type</span> <InfoTip label="Keep columns">{DRAWING_TIPS.saveMap}</InfoTip>
                    </label>
                  )}
                </div>
              </div>

              <div className={s.actions}>
                <Button size="sm" onClick={() => file && send("preview", file)} loading={busy}>Check again</Button>
                <Button size="sm" variant="primary" disabled={!confirmed || busy} loading={busy} onClick={() => file && send("load", file)} data-guide="drawings.schedule_load">Load {preview.count} elements</Button>
                <span className={s.quiet} style={{ fontSize: 12.5 }}>{preview.skipped > 0 ? `${preview.skipped} rows skipped. ` : ""}Sheet {preview.sheet}</span>
              </div>
              {preview.warnings.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--amberink)" }}>
                  {preview.warnings.slice(0, 6).map((w, i) => <li key={i}>{w.row ? `Row ${w.row}: ` : ""}{w.message}</li>)}
                  {preview.warnings.length > 6 && <li>and {preview.warnings.length - 6} more</li>}
                </ul>
              )}
              <ElementTable rows={preview.sample as ElementRow[]} caption="First rows that would be loaded" />
            </div>
          )}
        </Card>
      )}

      {isDraft && (
        <Card title="Read from a drawing or PDF" info={DRAWING_TIPS.aiRead} padding={14}>
          <input ref={aiInput} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.xlsx,.docx" hidden data-guide="drawings.ai_input"
            onChange={(e) => { const fs = Array.from(e.target.files ?? []); e.target.value = ""; if (fs.length) void aiRead(fs); }} />
          <div className={s.actions}>
            {rev.file_path && <Button size="sm" variant="primary" onClick={() => void aiReadStored()} loading={aiBusy && !ai} data-guide="drawings.ai_stored">Read {rev.file_name ?? "the stored file"}</Button>}
            <Button size="sm" onClick={() => aiInput.current?.click()} loading={aiBusy && !ai} data-guide="drawings.ai_pick">{rev.file_path ? "Choose other files" : "Choose files to read"}</Button>
          </div>
          {aiError && <div role="alert" className={s.alert} style={{ marginTop: 10 }}>{aiError}</div>}
          {ai && (
            <div style={{ marginTop: 12, display: "grid", gap: 12 }}>
              <div className={s.actions}>
                <Button size="sm" variant="primary" disabled={aiBusy || ai.count === 0} loading={aiBusy} onClick={() => void aiLoad()} data-guide="drawings.ai_load">Load {ai.count} elements</Button>
                <span className={s.quiet} style={{ fontSize: 12.5 }}>{ai.low_confidence > 0 ? `${ai.low_confidence} read with low confidence. ` : ""}{ai.dropped > 0 ? `${ai.dropped} rows left out. ` : ""}</span>
              </div>
              {ai.notes && <div className={s.quiet} style={{ fontSize: 12.5 }}>{ai.notes}</div>}
              {ai.skipped.map((k) => <div key={k.name} role="alert" className={s.alert}>{k.name}: {k.reason}</div>)}
              {ai.warnings.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--amberink)" }}>
                  {ai.warnings.slice(0, 6).map((w, i) => <li key={i}>{w.message}</li>)}
                  {ai.warnings.length > 6 && <li>and {ai.warnings.length - 6} more</li>}
                </ul>
              )}
              <ElementTable rows={ai.elements.slice(0, 20)} caption={ai.count > 20 ? `First 20 of ${ai.count} rows that would be loaded` : "Rows that would be loaded"} />
            </div>
          )}
        </Card>
      )}

      <Card title={`Elements of revision ${rev.rev_label}`} padding={14}>
        {rows === null ? <p className={s.quiet}>Loading</p> : rows.length === 0 ? (
          <EmptyState title="No elements loaded" text={isDraft ? "Load a schedule exported from the model to compare this revision with the last release." : "This revision declares no elements."} />
        ) : (
          <>
            {prod && <StatusLegend prod={prod} />}
            <ElementTable rows={rows.slice(0, shown)} status={prod?.byId} />
            {rows.length > shown && <div style={{ marginTop: 10 }}><Button size="sm" onClick={() => setShown((n) => n + 400)}>Show more ({rows.length - shown} left)</Button></div>}
          </>
        )}
      </Card>
    </div>
  );
}

/** One chip per production status that occurs, with its count: the glyph and the words carry the meaning, the tone only helps. */
function StatusLegend({ prod }: { prod: ElementStatusAnswer }) {
  const keys = (Object.keys(ELEMENT_STATUS_STYLE) as ElementStatusKey[]).filter((k) => prod.counts[k] > 0);
  return (
    <div role="group" aria-label="Production status of the elements" data-guide="drawings.production_legend" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
      {keys.map((k) => <StatusChip key={k} status={k} count={prod.counts[k]} />)}
      <InfoTip label="Production status">{DRAWING_TIPS.productionStatus}</InfoTip>
    </div>
  );
}

function StatusChip({ status, count }: { status: ElementStatusKey; count?: number }) {
  const st = ELEMENT_STATUS_STYLE[status];
  return <StatusPill label={`${st.icon} ${st.label}${count === undefined ? "" : `: ${count}`}`} tone={st.tone} />;
}

function ElementTable({ rows, caption, status }: { rows: Partial<ElementRow>[]; caption?: string; status?: Record<string, ElementStatusKey> }) {
  if (rows.length === 0) return null;
  return (
    <div className={s.tableWrap}>
      <table className={s.table}>
        {caption && <caption style={{ textAlign: "left", padding: "6px 10px", fontSize: 12, color: "var(--hint)" }}>{caption}</caption>}
        <thead><tr><th>Code</th><th>Type</th><th>Building</th><th>Level</th><th className={s.num}>Pieces</th><th className={s.num}>m3</th><th className={s.num}>t</th>{status && <th>Production</th>}</tr></thead>
        <tbody>
          {rows.map((e, i) => (
            <tr key={e.id ?? `${e.element_code}-${i}`} style={status && e.id && status[e.id] && status[e.id] !== "none" ? { boxShadow: `inset 3px 0 0 ${pillar[ELEMENT_STATUS_STYLE[status[e.id]].tone].base}` } : undefined}>
              <td>{e.element_code ?? e.model_uid ?? ""}</td><td>{e.element_type ?? ""}</td><td>{e.building ?? ""}</td><td>{e.level ?? ""}</td>
              <td className={s.num}>{fmtNum(e.qty, 3)}</td><td className={s.num}>{fmtNum(e.volume_m3, 3)}</td>
              <td className={s.num} title={e.weight_calculated ? "Calculated from the volume" : undefined}>{fmtNum(e.weight_t, 3)}{e.weight_calculated ? " (calc.)" : ""}</td>
              {status && <td>{e.id ? <StatusChip status={status[e.id] ?? "none"} /> : null}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
