import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import { FLOW_FO_LABEL, FLOW_FO_TONE } from "@/lib/drawings/flowStatus";
import { approvalChip } from "@/lib/recordApprovals/rules";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import type { FlowDrawing, FlowLine } from "@/lib/contractProjects/flowServer";
import { NewRevisionButton } from "./NewRevisionPanel";
import s from "./Flow.module.css";

// The drawings of a project, or (without `lines`) the ones made on a deal while estimating. One row each; everything else is on the drawing.

export default function FlowDrawings({ drawings, lines, newHref, canChange = false, empty }: { drawings: FlowDrawing[]; lines?: FlowLine[]; newHref?: string; canChange?: boolean; empty: string }) {
  const lineOf = new Map((lines ?? []).map((l) => [l.id, l]));
  return (
    <Card title="Drawings" info={lines ? undefined : FLOW_TIPS.dealDrawings} action={newHref && drawings.length > 0 ? <Button size="sm" variant="primary" href={newHref} data-guide="flow.drawing.new" style={{ minHeight: 40 }}>New drawing</Button> : undefined}>
      {drawings.length === 0 ? <EmptyState title="No drawings yet" text={empty} action={newHref ? <Button variant="primary" href={newHref} data-guide="flow.drawing.new">New drawing</Button> : undefined} /> : (
        <div className={s.scroll}>
          <table className={`${s.table} ${s.stack}`} data-guide="flow.drawings">
            <thead><tr><th>Drawing</th><th>Revision</th>{lines && <th>BOQ line</th>}<th><span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>Approval <InfoTip label="Approval">{FLOW_TIPS.approval}</InfoTip></span></th><th>D365</th>{canChange && <th><span className={s.srOnly}>Change</span></th>}</tr></thead>
            <tbody>
              {drawings.map((d) => {
                const chip = approvalChip(d.approval);
                const line = d.lineId ? lineOf.get(d.lineId) : undefined;
                return (
                  <tr key={d.id}>
                    <td data-full="true"><Link href={ROUTES.drawing(d.id)} className={s.rowLink}><b>{d.no}</b><span>{d.title}</span>{lines && d.fromDeal && <span className={s.quiet}>from the deal</span>}</Link></td>
                    <td data-label="Revision">{d.rev ? `Rev. ${d.rev}` : "—"}</td>
                    {lines && <td data-label="BOQ line">{line ? <span title={line.text}>{line.no}. {line.text.length > 42 ? `${line.text.slice(0, 40)}…` : line.text}</span> : <span className={s.muted}>None</span>}</td>}
                    <td data-label="Approval">{chip ? <StatusPill label={chip.label} tone={chip.tone} /> : <span className={s.muted}>—</span>}</td>
                    <td data-label="D365"><StatusPill label={FLOW_FO_LABEL[d.fo]} tone={FLOW_FO_TONE[d.fo]} /></td>
                    {canChange && <td data-full="true" className={s.num}><NewRevisionButton drawingId={d.id} current={d.rev} label="New revision" variant="secondary" size="sm" /></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
