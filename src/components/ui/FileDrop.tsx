"use client";

import { useId, useRef, useState } from "react";
import { filterFiles, fmtSize, type FileRejection } from "./fileDropFilter";
import s from "./FileDrop.module.css";

// The real <input type="file"> stays in the DOM, visually hidden, so the keyboard and a screen reader reach it; the zone is its label.
// Inline on purpose: the markup must be provably not a visible native control wherever the CSS module is not loaded (tests, print).
const HIDDEN: React.CSSProperties = { position: "absolute", width: 1, height: 1, opacity: 0, overflow: "hidden", left: 0, top: 0, margin: 0, padding: 0, border: 0 };

/**
 * The one file drop zone: drag a file in, or press it (Enter / Space on the focused zone) to open the file dialog.
 * It filters by `accept` and `maxBytes` for a drop as well as for the dialog, and shows what it turned away; what it keeps goes to `onFiles`.
 */
export default function FileDrop({
  onFiles, accept, maxBytes, multiple = false, formats, title = "Drop the file here", prompt = "or choose a file", ariaLabel = "Add files",
  compact = false, disabled = false, guide, children,
}: {
  onFiles: (files: File[]) => void;
  /** Same list an <input accept> takes: ".pdf,.dxf". */
  accept?: string;
  maxBytes?: number;
  multiple?: boolean;
  /** Format chips ("PDF", "DXF"). */
  formats?: string[];
  title?: string;
  /** The "or choose files" line; the words "choose" are the underlined part. */
  prompt?: string;
  ariaLabel?: string;
  /** One line instead of a tall zone. */
  compact?: boolean;
  disabled?: boolean;
  guide?: string;
  children?: React.ReactNode;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [rejected, setRejected] = useState<FileRejection[]>([]);

  function take(list: FileList | null) {
    if (disabled || !list || list.length === 0) return;
    const r = filterFiles([...list], { accept, maxBytes, multiple });
    setRejected(r.rejected);
    if (r.accepted.length > 0) onFiles(r.accepted);
  }

  const cls = [s.zone, compact ? s.compact : "", over ? s.over : "", disabled ? s.disabled : ""].filter(Boolean).join(" ");
  return (
    <div data-guide={guide}>
      <label
        className={cls}
        htmlFor={id}
        onDragEnter={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
        onDragOver={(e) => { e.preventDefault(); if (!disabled) setOver(true); }}
        onDragLeave={(e) => { e.preventDefault(); setOver(false); }}
        onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}
      >
        <input
          id={id} ref={input} type="file" data-filedrop-input="" accept={accept} multiple={multiple} disabled={disabled} aria-label={ariaLabel} style={HIDDEN}
          onChange={(e) => { take(e.target.files); e.target.value = ""; }}
        />
        <span className={s.icon} aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M12 16V5M7.5 9.5L12 5l4.5 4.5M5 15v3a2 2 0 002 2h10a2 2 0 002-2v-3" /></svg>
        </span>
        <span className={s.title}>{title}</span>
        <span className={s.sub}>{prompt.split(/(choose (?:files|a file))/i).map((p, i) => (/^choose /i.test(p) ? <u key={i}>{p}</u> : p))}</span>
        {!compact && formats && formats.length > 0 && <span className={s.chips}>{formats.map((f) => <span key={f} className={s.chip}>{f}</span>)}</span>}
        {!compact && maxBytes ? <span className={s.limit}>{`Up to ${fmtSize(maxBytes)} each`}</span> : null}
        {children}
      </label>
      {rejected.length > 0 && (
        <div role="alert" className={s.reject}>
          Not added:
          <ul>{rejected.map((r, i) => <li key={`${r.name}-${i}`}>{r.name}: {r.reason}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
