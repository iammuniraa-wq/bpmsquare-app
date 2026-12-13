"use client";

import { useRef, useState } from "react";
import { c } from "@/lib/theme";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import { createBrowserSupabase } from "@/lib/supabase-browser";
import { isZip, readZip } from "@/lib/tender/read/zip";
import { READ_ACCEPT, READ_BUCKET, READ_LIMITS, type ReadFileReport, type TenderProposal } from "@/lib/tender/read/proposal";
import { READ_TIPS } from "@/lib/tender/read/tips";

export type ReadResult = { files: ReadFileReport[]; proposal: TenderProposal; names: string[]; packageName: string };
type Picked = { name: string; file: Blob };
type Phase = { kind: "idle" } | { kind: "opening" } | { kind: "sending"; done: number; total: number } | { kind: "reading"; files: number };

const SHOWN = 4;
const mb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * "Read tender package": the person drops the client's package (a zip is opened here, in the browser), the files go straight to private
 * storage, and the server reads them with AI once. The answer is a proposal handed to `onRead`; nothing is saved by this component.
 * A failure is handed to `onError` with why and what to do, for the screen to show at its top.
 */
export default function TenderPackageReader({ onRead, onError, guide = "tender.read" }: {
  onRead: (r: ReadResult) => void; onError: (m: string) => void; guide?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [packageName, setPackageName] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [showAll, setShowAll] = useState(false);
  const [over, setOver] = useState(false);
  const busy = phase.kind !== "idle";

  async function take(list: FileList | File[]) {
    const files = Array.from(list);
    if (files.length === 0) return;
    onError("");
    setPhase({ kind: "opening" });
    const out: Picked[] = [];
    const skipped: string[] = [];
    for (const f of files) {
      const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
      if (/\.zip$/i.test(f.name) || (isZip(head) && !/\.(docx|xlsx)$/i.test(f.name))) {
        const z = await readZip(new Uint8Array(await f.arrayBuffer()));
        if (!z.ok) { skipped.push(`${f.name}: ${z.error}`); continue; }
        for (const e of z.files) out.push({ name: e.name, file: new Blob([e.bytes as BlobPart]) });
        for (const s of z.skipped) skipped.push(`${s.name}: ${s.reason}`);
        if (!packageName) setPackageName(f.name.replace(/\.zip$/i, "").slice(0, 80));
      } else {
        out.push({ name: f.name, file: f });
      }
    }
    const kept: Picked[] = [];
    for (const p of out) {
      if (!/\.(pdf|png|jpe?g|docx|xlsx)$/i.test(p.name)) { skipped.push(`${p.name}: only PDF, Word, Excel, PNG and JPG are read.`); continue; }
      if (p.file.size > READ_LIMITS.maxFileBytes) { skipped.push(`${p.name}: larger than ${READ_LIMITS.maxFileBytes / 1048576} MB.`); continue; }
      kept.push(p);
    }
    setPicked((cur) => [...cur, ...kept].slice(0, READ_LIMITS.maxFiles));
    if (kept.length + picked.length > READ_LIMITS.maxFiles) skipped.push(`Only the first ${READ_LIMITS.maxFiles} files are read.`);
    if (!packageName && files.length === 1 && !/\.zip$/i.test(files[0].name)) setPackageName(files[0].name.replace(/\.[a-z0-9]+$/i, "").slice(0, 80));
    setNotes((cur) => [...cur, ...skipped]);
    setPhase({ kind: "idle" });
    if (kept.length === 0 && picked.length === 0) onError(skipped.length ? `Nothing in it can be read. ${skipped.slice(0, 3).join(" ")}` : "Nothing in it can be read. Add PDF, Word, Excel or photo files.");
  }

  async function read() {
    if (picked.length === 0) { onError("Add the tender documents first: drop the zip or the PDFs here."); return; }
    onError("");
    setPhase({ kind: "sending", done: 0, total: picked.length });
    const post = async (body: unknown) => {
      const res = await fetch("/api/opportunities/tender/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({}));
      return { res, j };
    };
    try {
      const prep = await post({ step: "prepare", files: picked.map((p) => ({ name: p.name, size: p.file.size })) });
      if (!prep.res.ok) { onError(prep.j.error ?? "Could not start the read. Try again."); return; }
      const targets = prep.j.targets as { path: string; token: string }[];
      const store = createBrowserSupabase().storage.from(READ_BUCKET);
      for (let i = 0; i < picked.length; i++) {
        const { error } = await store.uploadToSignedUrl(targets[i].path, targets[i].token, picked[i].file, { contentType: "application/octet-stream" });
        if (error) { onError(`${picked[i].name} could not be sent. Check the connection and press Read again.`); return; }
        setPhase({ kind: "sending", done: i + 1, total: picked.length });
      }
      setPhase({ kind: "reading", files: picked.length });
      const out = await post({ step: "read", read_id: prep.j.read_id, files: picked.map((p, i) => ({ path: targets[i].path, name: p.name })) });
      if (!out.res.ok) {
        onError(out.res.status === 504 ? "Reading took too long. Leave out the forms and photos, keep the booklet and the BOQ, and press Read again." : out.j.error ?? "The documents could not be read. Press Read again.");
        return;
      }
      const files = out.j.files as ReadFileReport[];
      onRead({ files, proposal: out.j.proposal as TenderProposal, names: files.filter((f) => f.status === "read").map((f) => f.name), packageName: packageName || "Tender documents" });
    } catch {
      onError("The connection dropped while reading. Press Read again.");
    } finally {
      setPhase({ kind: "idle" });
    }
  }

  const status = phase.kind === "opening" ? "Opening the package…"
    : phase.kind === "sending" ? `Sending files ${phase.done} of ${phase.total}…`
    : phase.kind === "reading" ? `Reading ${phase.files} file${phase.files === 1 ? "" : "s"} with AI. This takes a minute or two.` : "";
  const shown = showAll ? picked : picked.slice(0, SHOWN);

  return (
    <div data-guide={guide} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <input ref={input} type="file" multiple accept={READ_ACCEPT} hidden onChange={(e) => { if (e.target.files) void take(e.target.files); e.target.value = ""; }} />
      <div
        onDragOver={(e) => { e.preventDefault(); if (!busy) setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) void take(e.dataTransfer.files); }}
        data-guide={`${guide}.drop`}
        style={{
          border: `1.5px dashed ${over ? "var(--blueink)" : c.line}`, borderRadius: 10, padding: "14px 16px",
          display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, background: over ? c.accentbg : "transparent",
        }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden style={{ color: c.hint, flexShrink: 0 }}>
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M12 12v6M9 15l3-3 3 3" />
        </svg>
        <span style={{ fontSize: 13, color: c.ink, flex: "1 1 180px" }}>Drop the tender package here</span>
        <Button variant="secondary" disabled={busy} onClick={() => input.current?.click()} style={{ minHeight: 44 }} data-guide={`${guide}.choose`}>Choose files</Button>
        <InfoTip label="Read tender package">{READ_TIPS.reader}</InfoTip>
      </div>

      {picked.length > 0 && (
        <ul aria-label="Files to read" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 4 }}>
          {shown.map((p, i) => (
            <li key={`${p.name}-${i}`} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: c.ink, minHeight: 32 }}>
              <span dir="auto" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
              <span style={{ color: c.hint, flexShrink: 0 }}>{mb(p.file.size)}</span>
              <button type="button" disabled={busy} aria-label={`Remove ${p.name}`} onClick={() => setPicked((cur) => cur.filter((_, j) => j !== i))}
                style={{ minWidth: 32, minHeight: 32, border: "none", background: "transparent", color: c.hint, cursor: "pointer", fontSize: 16 }}>×</button>
            </li>
          ))}
          {picked.length > SHOWN && (
            <li><button type="button" className="bpm-link" onClick={() => setShowAll((v) => !v)} style={{ minHeight: 32, fontSize: 12.5, background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--blueink)" }}>
              {showAll ? "Show fewer" : `Show all ${picked.length}`}
            </button></li>
          )}
        </ul>
      )}
      {notes.length > 0 && <div role="status" style={{ fontSize: 12, color: "var(--amberink)" }}>Not read: {notes.slice(0, 4).join(" · ")}{notes.length > 4 ? ` · and ${notes.length - 4} more` : ""}</div>}

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <Button variant="primary" loading={busy} disabled={picked.length === 0} onClick={() => void read()} style={{ minHeight: 44 }} data-guide={`${guide}.read`}>Read with AI</Button>
        {picked.length > 0 && !busy && <button type="button" onClick={() => { setPicked([]); setNotes([]); setPackageName(""); }} style={{ minHeight: 44, background: "none", border: "none", color: c.hint, cursor: "pointer", fontSize: 12.5 }}>Clear</button>}
        {status && <span role="status" aria-live="polite" style={{ fontSize: 12.5, color: c.hint }}>{status}</span>}
      </div>
    </div>
  );
}
