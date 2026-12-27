"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import s from "./SidePanel.module.css";

/**
 * A side panel on a desktop, a bottom sheet under 780 px. Escape and the backdrop close it; focus goes to Close
 * when it opens. The panel's actions (`actions`, or `footer` -- the older name every caller still uses) render in
 * the panel's HEADER beside the title and Close, never in a bar at the bottom (owner decision 2026-12-12). When they
 * do not fit the width they wrap to a second header line; on a phone the sheet keeps them at the top. A generalised
 * copy of the Integration middleware panel; that page keeps its own until the owner validates, then they merge.
 */
export default function SidePanel({ title, subtitle, onClose, children, footer, actions, label, wide = false }: {
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  /** Alias of `footer`; both land in the header. */
  footer?: React.ReactNode;
  actions?: React.ReactNode;
  label?: string;
  /** A wide drawer for a grid (a timesheet); on a phone it fills the screen instead of a 90% sheet. */
  wide?: boolean;
}) {
  const headActions = actions ?? footer;
  const closeRef = useRef<HTMLButtonElement>(null);
  // Drawn at the top of the themed shell, not where it was opened: a sticky record header (or any ancestor with its own
  // stacking context) would otherwise keep the panel under the top bar, hiding its title and Save.
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => { setHost(document.querySelector("[data-theme]") ?? document.body); }, []);
  useEffect(() => { closeRef.current?.focus(); }, [host]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const panel = (
    <>
      <div className={s.backdrop} data-side-backdrop="" onClick={onClose} />
      <aside className={wide ? `${s.panel} ${s.wide}` : s.panel} data-side-panel="" role="dialog" aria-modal="true" aria-label={label ?? title}>
        <div className={s.head} data-side-head="">
          <div className={s.headText}>
            <div className={`bpm-t-section ${s.title}`}>{title}</div>
            {subtitle ? <div className={s.sub}>{subtitle}</div> : null}
          </div>
          {headActions ? <div className={s.actions} data-side-actions="">{headActions}</div> : null}
          <button ref={closeRef} type="button" className={`bpm-btn bpm-btn-secondary bpm-btn-sm ${s.close}`} onClick={onClose}>Close</button>
        </div>
        <div className={s.body}>{children}</div>
      </aside>
    </>
  );
  // A server render (and the first client paint) draws it in place; once mounted it moves to the shell.
  return host ? createPortal(panel, host) : panel;
}
