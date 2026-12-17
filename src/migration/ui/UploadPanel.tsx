"use client";
// Upload a file for one object when the project reads files. The one primary button of the panel sits in its footer.
import { useState } from "react";
import type { ObjectId, ProjectView } from "../contract";
import { Button, Field, Input, InfoTip, Select, SidePanel } from "../host/ui";
import { api, errorText } from "./api";
import { TIPS } from "./dataKit";
import { num } from "./words";
import s from "./data.module.css";

export type UploadPanelProps = {
  id: string;
  view: ProjectView;
  object: ObjectId;
  onClose: () => void;
  reload: () => Promise<void>;
};

const MB = 1024 * 1024;
// A second file for the same company replaces the first, so "split it" would lose half of it.
export const TOO_BIG = "This file is too big, and a second file would replace the first. Remove columns you do not need.";
export const LIMITS = { xlsx: 4 * MB, csvPacked: 20 * MB, csvPlain: 4 * MB, sent: 4.4 * MB };

export type Prepared = { file: File; packed: boolean } | { error: string };

/** The host refuses bodies above 4.5 MB: a CSV is gzipped in the browser, a big Excel file is refused with advice. */
export async function prepareFile(file: File, canPack: boolean = typeof CompressionStream !== "undefined"): Promise<Prepared> {
  const csv = /\.csv$/i.test(file.name);
  if (!csv) return file.size > LIMITS.xlsx ? { error: "This Excel file is too big. Save it as CSV and upload that." } : { file, packed: false };
  if (!canPack) return file.size > LIMITS.csvPlain ? { error: TOO_BIG } : { file, packed: false };
  if (file.size > LIMITS.csvPacked) return { error: TOO_BIG };
  const zipped = await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).blob();
  if (zipped.size > LIMITS.sent) return { error: TOO_BIG };
  return { file: new File([zipped], file.name, { type: "application/gzip" }), packed: true };
}

export type UploadResult = { rows: number; columns: string[] };

export function uploadCompanies(view: ProjectView): { code: string; name: string }[] {
  return view.companies.filter((c) => c.mode !== "skip").map((c) => ({ code: c.old_code, name: c.old_name }));
}

/** The body of the panel, separate from its state so it can be shown with sample data. */
export function UploadForm({ id, view, object, company, setCompany, onFile, file, busy, error, result }: {
  id: string; view: ProjectView; object: ObjectId; company: string; setCompany: (c: string) => void;
  onFile: (f: File | null) => void; file: File | null; busy: boolean; error: string | null; result: UploadResult | null;
}) {
  const companies = uploadCompanies(view);
  return (
    <div className={s.panelForm}>
      <div className={s.cardHead} style={{ padding: 0 }}>
        <Button size="sm" href={api.templateUrl(id, object)} download>Template</Button>
        <InfoTip label="Upload">{TIPS.upload}</InfoTip>
      </div>
      {companies.length > 1 ? (
        <Field label="Company">
          <Select value={company} onChange={(e) => setCompany(e.target.value)} aria-label="Company">
            {companies.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
          </Select>
        </Field>
      ) : companies.length === 0 ? (
        <Field label="Company code" required>
          <Input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Code in the old system" />
        </Field>
      ) : null}
      <Field label="File" required>
        <Input
          type="file"
          accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => onFile(e.target.files?.[0] ?? null)}
          aria-label="File"
        />
      </Field>
      {file ? <div className={`${s.small} ${s.muted}`}>{file.name}</div> : null}
      {error ? <div className={`${s.note} ${s.noteBad}`} role="alert">{error}</div> : null}
      {result ? (
        <div className={`${s.note} ${s.noteOk}`} role="status">
          <span><b>{num(result.rows)} rows</b> read, {result.columns.length} columns found.</span>
        </div>
      ) : null}
      {busy ? <div className={`${s.small} ${s.muted}`} role="status">Reading the file</div> : null}
    </div>
  );
}

export default function UploadPanel({ id, view, object, onClose, reload }: UploadPanelProps) {
  const companies = uploadCompanies(view);
  const [company, setCompany] = useState(companies[0]?.code ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const label = view.objects.find((o) => o.id === object)?.label ?? object;

  async function send() {
    if (!file) { setError("Choose a file first."); return; }
    if (!company.trim()) { setError("Enter the company code."); return; }
    setBusy(true); setError(null); setResult(null);
    try {
      const prep = await prepareFile(file);
      if ("error" in prep) { setError(prep.error); return; }
      const r = await api.uploadFile(id, object, prep.file, company.trim(), prep.packed);
      setResult(r);
      await reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SidePanel
      title={`Upload ${label.toLowerCase()}`}
      onClose={onClose}
      footer={result
        ? <Button variant="primary" onClick={onClose}>Done</Button>
        : <Button variant="primary" loading={busy} disabled={!file} onClick={() => void send()}>Upload</Button>}
    >
      <UploadForm id={id} view={view} object={object} company={company} setCompany={setCompany} onFile={setFile} file={file} busy={busy} error={error} result={result} />
    </SidePanel>
  );
}
