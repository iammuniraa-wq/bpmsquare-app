"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import { FLOW_FO_LABEL, FLOW_FO_TONE } from "@/lib/drawings/flowStatus";
import { lineProgress, sizeText, type LineProgress } from "@/lib/contractProjects/flow";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import type { FlowDrawing, FlowLine } from "@/lib/contractProjects/flowServer";
import s from "./Flow.module.css";

// The BOQ of the project: the awarded quote's lines, what their drawings cover and what is left. Quantities only. A line opens to its drawings.

const n = (x: number) => x.toLocaleString("en", { maximumFractionDigits: 2 });
const SHOWN = 30;

function Drawn({ p, uom, count }: { p: LineProgress; uom: string | null; count: number }) {
  if (p.otherUnit) return count === 0 ? <span className={s.muted}>—</span> : <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>{count} {count === 1 ? "drawing" : "drawings"}<InfoTip label="Different unit">{`The line is in ${uom ?? "its own unit"}, which a drawing does not carry, so nothing is added up.`}</InfoTip></span>;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      {n(p.drawn)}
      {p.unknown > 0 && <InfoTip label="Not counted">{`${p.unknown} ${p.unknown === 1 ? "drawing has" : "drawings have"} no piece count or size yet, so ${p.unknown === 1 ? "it is" : "they are"} not in this number.`}</InfoTip>}
    </span>
  );
}

export default function FlowBoq({ projectId, lines, drawings, quote, canDraw }: {
  projectId: string; lines: FlowLine[]; drawings: FlowDrawing[]; quote: { href: string | null; ref: string | null } | null; canDraw: boolean;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [all, setAll] = useState(false);
  const toggle = (id: string) => setOpen((x) => { const y = new Set(x); if (!y.delete(id)) y.add(id); return y; });
  const of = (id: string) => drawings.filter((d) => d.lineId === id);
  const loose = drawings.filter((d) => !d.lineId || !lines.some((l) => l.id === d.lineId)).length;
  const shown = all ? lines : lines.slice(0, SHOWN);

  return (
    <Card title="BOQ" info={FLOW_TIPS.boq} action={quote?.href ? <Button size="sm" href={quote.href} data-guide="flow.boq.quote" style={{ minHeight: 40 }}>Quote {quote.ref ?? ""}</Button> : undefined}>
      {lines.length === 0 ? <p className={s.quiet} style={{ margin: 0 }}>{quote ? "The quote has no lines." : "This project was not made from a quote, so it has no BOQ."}</p> : (
        <div className={s.scroll}>
          <table className={s.table} data-guide="flow.boq">
            <thead>
              <tr><th>Line</th><th className={s.num}>Sold</th><th className={`${s.num} ${s.wide}`}><span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>Drawn <InfoTip label="Drawn">{FLOW_TIPS.drawn}</InfoTip></span></th><th className={s.num}>Left</th><th className={s.wide}>Progress</th></tr>
            </thead>
            <tbody>
              {shown.map((l) => {
                const mine = of(l.id);
                const p = lineProgress(l, mine.map((d) => d.size));
                const on = open.has(l.id);
                return (
                  <Fragment key={l.id}>
                    <tr>
                      <td>
                        <button type="button" className={s.toggle} aria-expanded={on} aria-controls={`boq-${l.id}`} onClick={() => toggle(l.id)}>
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                          <span><span className={s.muted}>{l.no}</span> {l.text}</span>
                        </button>
                      </td>
                      <td className={s.num}>{n(l.qty)} {l.uom ?? ""}</td>
                      <td className={`${s.num} ${s.wide}`}><Drawn p={p} uom={l.uom} count={mine.length} /></td>
                      <td className={s.num}>{p.otherUnit ? <span className={s.muted}>—</span> : n(p.left)}</td>
                      <td className={s.wide}>{p.otherUnit ? null : <span className={s.meter} role="img" aria-label={`${Math.round(p.percent)}% drawn`}><i data-full={p.percent >= 100} style={{ width: `${p.percent}%` }} /></span>}</td>
                    </tr>
                    {on && (
                      <tr className={s.sub} id={`boq-${l.id}`}>
                        <td colSpan={5}>
                          {mine.length === 0 && <div className={s.dr}><span className={s.quiet}>No drawing for this line yet.</span></div>}
                          {mine.map((d) => (
                            <div key={d.id} className={s.dr}>
                              <Link href={ROUTES.drawing(d.id)} className={`${s.rowLink} ${s.drText}`}><b>{d.no}</b><span>{d.title}{d.size.pieces ? `, ${n(d.size.pieces)} ${d.size.pieces === 1 ? "piece" : "pieces"}${sizeText(d.size) ? ` × ${sizeText(d.size)}` : ""}` : ""}</span></Link>
                              <StatusPill label={FLOW_FO_LABEL[d.fo]} tone={FLOW_FO_TONE[d.fo]} />
                            </div>
                          ))}
                          {canDraw && <Link className={s.rowLink} href={`${ROUTES.drawingNew}?project=${projectId}&line=${l.id}`} data-guide="flow.boq.new_drawing"><span className={s.linkBtn}>New drawing for this line</span></Link>}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {lines.length > SHOWN && <Button variant="quiet" aria-expanded={all} onClick={() => setAll(!all)} style={{ minHeight: 44 }}>{all ? "Show fewer" : `Show all ${lines.length}`}</Button>}
      {lines.length > 0 && loose > 0 && <p className={s.quiet} style={{ margin: "10px 0 0" }}>{loose} {loose === 1 ? "drawing has" : "drawings have"} no BOQ line. Choose it on the drawing.</p>}
    </Card>
  );
}
