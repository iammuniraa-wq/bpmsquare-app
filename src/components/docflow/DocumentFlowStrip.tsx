"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import InfoTip from "@/components/ui/InfoTip";
import { COLUMN_VISIBLE, DOC_LABEL, compactChain, type FlowColumn, type FlowDoc } from "@/lib/docflow/flow";
import s from "./DocumentFlow.module.css";

const STORE = "bpm.fold.document-flow";
const TIP = "Where this record came from and what came after it. Each box opens its record; a dashed box is the next step.";

function Doc({ d }: { d: FlowDoc }) {
  const sub = [d.status, d.amountText].filter(Boolean).join(" · ");
  const body = (
    <>
      <span className={`${s.dot} ${s[d.tone] ?? ""}`} aria-hidden="true" />
      <div className={s.kind}>{d.current ? `${DOC_LABEL[d.kind]} · this record` : DOC_LABEL[d.kind]}</div>
      <div className={s.ref} title={d.ref}>{d.ref}</div>
      {sub && <div className={s.sub} title={sub}>{sub}</div>}
    </>
  );
  if (d.current || !d.href) {
    return <div className={`${s.doc} ${d.current ? s.current : ""}`} data-doc={d.kind} aria-current={d.current ? "page" : undefined}>{body}</div>;
  }
  return <Link href={d.href} className={s.doc} data-doc={d.kind} aria-label={`Open ${DOC_LABEL[d.kind]} ${d.ref}`}>{body}</Link>;
}

function Column({ col }: { col: FlowColumn }) {
  const [all, setAll] = useState(false);
  if (col.planned) {
    return (
      <div className={s.col}>
        <div className={`${s.doc} ${s.planned}`} data-doc={col.planned.kind} aria-label={`${col.planned.label} not yet`}>
          <span className={s.dot} aria-hidden="true" />
          <div className={s.kind}>{col.planned.label}</div>
          <div className={s.ref}>Not yet</div>
        </div>
      </div>
    );
  }
  const shown = all ? col.docs : col.docs.slice(0, COLUMN_VISIBLE);
  const hidden = col.docs.length - shown.length;
  return (
    <div className={s.col}>
      {shown.map((d) => <Doc key={d.key} d={d} />)}
      {hidden > 0 && <button type="button" className={s.more} onClick={() => setAll(true)}>{`+${hidden} more`}</button>}
    </div>
  );
}

/**
 * The document flow strip on every transaction record: one column per business stage, the record itself outlined, the
 * next step dashed. Folds to one line and remembers that choice in this browser (3c rule 4). Left to right on a desktop,
 * top to bottom under 900 px so a phone never scrolls sideways.
 */
export default function DocumentFlowStrip({ columns }: { columns: FlowColumn[] }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    try { const v = window.localStorage.getItem(STORE); if (v === "0" || v === "1") setOpen(v === "1"); } catch { /* storage is a convenience */ }
  }, []);
  const toggle = () => {
    setOpen((o) => {
      try { window.localStorage.setItem(STORE, o ? "0" : "1"); } catch { /* ignore */ }
      return !o;
    });
  };
  const line = compactChain(columns);

  return (
    <section className={s.wrap} data-guide="record.document_flow" aria-label="Document flow">
      <div className={s.head}>
        <span className={s.headText}>Document flow <InfoTip label="Document flow">{TIP}</InfoTip></span>
        <button type="button" className={s.toggle} aria-expanded={open} onClick={toggle} data-guide="record.document_flow.toggle">{open ? "Hide" : "Show"}</button>
      </div>
      {open ? (
        <div className={s.chain}>
          {columns.map((c, i) => (
            <div key={`${c.rank}-${i}`} style={{ display: "contents" }}>
              {i > 0 && <span className={s.arrow} aria-hidden="true" />}
              <Column col={c} />
            </div>
          ))}
        </div>
      ) : (
        <div className={s.compact}>
          {line.map((p, i) => (
            <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              {i > 0 && <span className={s.sep} aria-hidden="true">›</span>}
              {p.href ? <Link href={p.href}>{p.text}</Link> : <span className={p.current ? s.compactCurrent : undefined}>{p.text}</span>}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
