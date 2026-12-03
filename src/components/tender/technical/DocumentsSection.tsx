"use client";

import { useRef, useState } from "react";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { CARD_SURFACE } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { BID_LIMITS, FILE_STATE_LABEL, type BidAction, type BidFile, type FileState } from "@/lib/tender/technical/types";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import { bidFetch } from "./api";
import type { BidStore } from "./useBidWorkspace";
import type { ReadyWorkspace } from "./Gate";
import { UPLOAD_CONCURRENCY, runPool, uploadBidFile, uploadProblem } from "./uploads";
import { coverage, fileHref, sizeText, type Tone } from "./view";
import { Chip, ErrorLine, Meter, pct } from "./kit";
import s from "./technical.module.css";

// The client's documents: coverage, bulk upload (picker and drag and drop, three at a time), AI reading one request at a time, and the list.

const SHOWN = 25;
const STATE_TONE: Record<FileState, Tone> = { uploading: "plain", not_read: "plain", read: "good", listed: "info", duplicate: "plain", failed: "bad" };
const readable = (f: BidFile) => f.kind === "client" && (f.state === "not_read" || f.state === "failed");

type Upload = { key: string; name: string; state: "waiting" | "uploading" | "done" | "error"; error: string };

export default function DocumentsSection({ opportunityId, store, workspace: w, cards, onNotice }: {
  opportunityId: string;
  store: BidStore;
  workspace: ReadyWorkspace;
  cards: boolean;
  onNotice: (message: string) => void;
}) {
  const { confirm } = useFeel();
  const input = useRef<HTMLInputElement>(null);
  const stop = useRef(false);
  const [over, setOver] = useState(false);
  const [addendum, setAddendum] = useState("");
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const [readingId, setReadingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState<BidFile | null>(null);

  const files = w.files.filter((f) => f.kind === "client");
  const c = coverage(w.files);
  const unread = files.filter((f) => f.state === "not_read");
  const aiOn = w.ai_available && w.setup.ai_reading;
  const shown = showAll ? files : files.slice(0, SHOWN);
  const busy = uploading || reading !== null || readingId !== null;

  async function upload(list: File[]) {
    if (!list.length || uploading || !w.can_edit) return;
    setError("");
    if (w.files.length + list.length > BID_LIMITS.files) { setError(`A tender holds at most ${BID_LIMITS.files} files`); return; }
    const no = addendum.trim() === "" ? null : Number(addendum);
    if (no !== null && !(Number.isInteger(no) && no > 0)) { setError("The addendum number is a whole number from 1"); return; }
    const rows: Upload[] = list.map((f, i) => ({ key: `${i}-${f.name}-${f.size}`, name: f.name, state: uploadProblem(f) ? "error" : "waiting", error: uploadProblem(f) ?? "" }));
    setUploads(rows);
    setUploading(true);
    const mark = (i: number, next: Partial<Upload>) => setUploads((u) => u.map((x, j) => (j === i ? { ...x, ...next } : x)));
    await runPool(list, UPLOAD_CONCURRENCY, async (file, i) => {
      if (uploadProblem(file)) return;
      mark(i, { state: "uploading" });
      const res = await uploadBidFile(opportunityId, file, { kind: "client", addendum_no: no });
      if (!res.ok) { mark(i, { state: "error", error: res.error }); return; }
      mark(i, { state: "done" });
      store.apply((x) => ({ ...x, files: [...x.files.filter((f) => f.id !== res.file.id), res.file] }));
    });
    setUploading(false);
    await store.reload();
  }

  /** null when it was read; otherwise why not, and whether going on to the next file makes sense. */
  async function readFile(id: string): Promise<{ error: string; goOn: boolean } | null> {
    setReadingId(id);
    const res = await bidFetch<{ file: BidFile; actions: BidAction[] }>(opportunityId, `/files/${id}/read`, "POST");
    setReadingId(null);
    if (!res.ok) return { error: res.error, goOn: res.status === 422 };
    const found = res.data.actions ?? [];
    store.apply((x) => ({
      ...x,
      files: x.files.map((f) => (f.id === id ? res.data.file : f)),
      actions: [...x.actions.filter((a) => !found.some((n) => n.id === a.id)), ...found],
    }));
    return null;
  }

  async function readOne(f: BidFile) {
    setError("");
    const problem = await readFile(f.id);
    if (problem) setError(`${f.name}: ${problem.error}`);
    await store.reload();
  }

  async function readAll() {
    const queue = unread.slice();
    stop.current = false;
    setError("");
    setReading({ done: 0, total: queue.length });
    const failed: string[] = [];
    let done = 0;
    for (const f of queue) {
      if (stop.current) break;
      const problem = await readFile(f.id);
      if (problem) {
        failed.push(`${f.name}: ${problem.error}`);
        if (!problem.goOn) break;
      } else done += 1;
      setReading({ done: done + failed.length, total: queue.length });
    }
    setReading(null);
    setError(failed.slice(0, 3).join(" · "));
    onNotice(`${done} of ${queue.length} documents read`);
    await store.reload();
  }

  async function remove(f: BidFile) {
    if (!(await confirm({ title: `Delete ${f.name}?`, body: "The file is removed from this tender. Tasks already assigned stay.", confirmLabel: "Delete", tone: "danger" }))) return;
    setError("");
    const res = await bidFetch(opportunityId, `/files/${f.id}`, "DELETE");
    if (!res.ok) { setError(res.error); return; }
    await store.reload();
  }

  const uploaded = uploads.filter((u) => u.state === "done").length;
  const failedUploads = uploads.filter((u) => u.state === "error");

  const meta = (f: BidFile) => [f.doc_type, f.addendum_no != null ? `Addendum ${f.addendum_no}` : null, f.pages != null ? `${f.pages} pages` : null, sizeText(f.size_bytes)].filter(Boolean).join(" · ");

  const rowActions = (f: BidFile, row = false) => (
    <div className={row ? `${s.actions} ${s.rowActions}` : s.actions}>
      <a className={s.link} href={fileHref(opportunityId, f.id)} target="_blank" rel="noopener noreferrer" data-guide="tender.bid.file_open" aria-label={`Open ${f.name}`}>Open</a>
      {w.can_edit && aiOn && readable(f) && <Button variant="secondary" size="sm" loading={readingId === f.id} disabled={busy && readingId !== f.id} data-guide="tender.bid.read" aria-label={`Read with AI: ${f.name}`} onClick={() => void readOne(f)}>Read with AI</Button>}
      {w.can_edit && <Button variant="quiet" size="sm" data-guide="tender.bid.file_edit" aria-label={`Edit ${f.name}`} onClick={() => setEditing(f)}>Edit</Button>}
      {w.can_edit && <Button variant="quiet" size="sm" disabled={busy} data-guide="tender.bid.file_delete" aria-label={`Delete ${f.name}`} onClick={() => void remove(f)}>Delete</Button>}
    </div>
  );

  const nameCell = (f: BidFile) => (
    <div style={{ minWidth: 0, padding: "4px 0" }}>
      <div className={s.title}>{f.name}</div>
      <div className={s.sub}>{meta(f)}</div>
      {f.state_note && (f.state === "failed" || f.state === "listed" || f.state === "duplicate") && <div style={{ fontSize: 12.5, color: f.state === "failed" ? "var(--redink)" : "var(--muted)" }}>{f.state_note}</div>}
      {f.summary && <Summary text={f.summary} />}
    </div>
  );

  return (
    <div className={s.col}>
      <div className="bpm-card" data-guide="tender.bid.coverage" style={{ ...CARD_SURFACE, padding: 14 }}>
        <div className={s.bar} style={{ marginBottom: 10 }}>
          <span className={`${s.title} ${s.label}`} style={{ textTransform: "none", fontSize: 14, color: "var(--ink)", letterSpacing: 0 }}>
            {c.total} {c.total === 1 ? "document" : "documents"} · {sizeText(c.bytes)}<InfoTip label="Documents">{BID_TIPS.documents}</InfoTip>
          </span>
          <span className={s.sub}>
            {c.read} read · {c.listed} listed only · {c.unread} not read · {c.duplicates} duplicates
            {c.failed > 0 && <strong style={{ color: "var(--redink)" }}> · {c.failed} could not be read</strong>}
          </span>
        </div>
        <Meter
          label={`${c.read} read, ${c.listed} listed only, ${c.unread} not read, ${c.duplicates} duplicates, ${c.failed} could not be read`}
          segments={[{ pct: pct(c.read, c.total), tone: "good" }, { pct: pct(c.listed, c.total), tone: "info" }, { pct: pct(c.unread, c.total), tone: "plain" }, { pct: pct(c.duplicates, c.total), tone: "ai" }, { pct: pct(c.failed, c.total), tone: "bad" }]}
        />
      </div>

      {w.can_edit && (
        <div
          className={s.drop} data-over={over} data-guide="tender.bid.drop"
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void upload(Array.from(e.dataTransfer.files)); }}
        >
          <div className={s.bar} style={{ alignItems: "flex-end" }}>
            <div className={s.actions} style={{ alignItems: "flex-end" }}>
              <Button variant="primary" loading={uploading} disabled={reading !== null} data-guide="tender.bid.upload" onClick={() => input.current?.click()}>Upload documents</Button>
              <span className={s.sub} style={{ alignSelf: "center", color: "var(--muted)" }}>or drop files here</span>
              <input ref={input} className={s.hidden} type="file" multiple aria-label="Choose documents" tabIndex={-1} onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ""; void upload(list); }} />
            </div>
            <Field label="Addendum number" info={BID_TIPS.addendumNo} guide="tender.bid.addendum_no" style={{ marginBottom: 0, maxWidth: 190 }}>
              <Input type="number" min="1" inputMode="numeric" value={addendum} onChange={(e) => setAddendum(e.target.value)} />
            </Field>
          </div>
          {uploads.length > 0 && (
            <div role="status">
              <div className={s.sub} style={{ marginBottom: 6 }}>{uploaded} of {uploads.length} uploaded{failedUploads.length ? `, ${failedUploads.length} failed` : ""}</div>
              <Meter label={`${uploaded} of ${uploads.length} uploaded`} segments={[{ pct: pct(uploaded, uploads.length), tone: "good" }, { pct: pct(failedUploads.length, uploads.length), tone: "bad" }]} />
              {failedUploads.map((u) => <div key={u.key} role="alert" style={{ fontSize: 12.5, color: "var(--redink)", marginTop: 4 }}>{u.name}: {u.error}</div>)}
            </div>
          )}
        </div>
      )}

      {w.can_edit && aiOn && (unread.length > 0 || reading) && (
        <div className={s.actions}>
          {!reading && <Button variant="secondary" disabled={busy} data-guide="tender.bid.read_all" onClick={() => void readAll()}>Read all unread ({unread.length})</Button>}
          {reading && (
            <>
              <span role="status" className={s.sub}>Reading {Math.min(reading.done + 1, reading.total)} of {reading.total}...</span>
              <Button variant="secondary" data-guide="tender.bid.read_stop" onClick={() => { stop.current = true; }}>Stop</Button>
            </>
          )}
        </div>
      )}

      <ErrorLine message={error} />

      {files.length === 0 ? (
        <EmptyState title="No documents yet" text={w.can_edit ? "Upload the client's tender documents to start the breakdown." : "Nobody has uploaded the client's documents."} />
      ) : cards ? (
        <div className={s.cards} data-guide="tender.bid.documents">
          {shown.map((f) => (
            <div key={f.id} className={s.card}>
              {nameCell(f)}
              <div><Chip tone={STATE_TONE[f.state]} label={FILE_STATE_LABEL[f.state]} /></div>
              {rowActions(f)}
            </div>
          ))}
        </div>
      ) : (
        <div className={s.wrap} data-guide="tender.bid.documents">
          <table className={s.table}>
            <thead><tr><th>Document</th><th>State</th><th><span className={s.hidden}>Actions</span></th></tr></thead>
            <tbody>
              {shown.map((f) => (
                <tr key={f.id}>
                  <td style={{ minWidth: 220 }}>{nameCell(f)}</td>
                  <td><Chip tone={STATE_TONE[f.state]} label={FILE_STATE_LABEL[f.state]} /></td>
                  <td>{rowActions(f, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {files.length > SHOWN && <Button variant="quiet" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${files.length}`}</Button>}

      {editing && <FilePanel opportunityId={opportunityId} file={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await store.reload(); }} />}
    </div>
  );
}

function Summary({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (text.length <= 140) return <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{text}</div>;
  const space = text.lastIndexOf(" ", 140);
  return (
    <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
      <div>{open ? text : `${text.slice(0, space > 80 ? space : 140)}...`}</div>
      <button type="button" className={s.textButton} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : "Show more"}</button>
    </div>
  );
}

function FilePanel({ opportunityId, file, onClose, onSaved }: { opportunityId: string; file: BidFile; onClose: () => void; onSaved: () => Promise<void> }) {
  const [docType, setDocType] = useState(file.doc_type ?? "");
  const [no, setNo] = useState(file.addendum_no != null ? String(file.addendum_no) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    const res = await bidFetch(opportunityId, `/files/${file.id}`, "PATCH", { doc_type: docType.trim() || null, addendum_no: no.trim() === "" ? null : Number(no) });
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    await onSaved();
  }
  return (
    <SidePanel title={file.name} label="Edit document" onClose={onClose} footer={<Button variant="primary" loading={busy} data-guide="tender.bid.file_save" style={{ minHeight: 44, flex: "1 1 160px" }} onClick={() => void save()}>Save</Button>}>
      <div>
        <ErrorLine message={error} />
        <Field label="Document type"><Input value={docType} onChange={(e) => setDocType(e.target.value)} /></Field>
        <Field label="Addendum number" info={BID_TIPS.addendumNo}><Input type="number" min="1" inputMode="numeric" value={no} onChange={(e) => setNo(e.target.value)} /></Field>
      </div>
    </SidePanel>
  );
}
