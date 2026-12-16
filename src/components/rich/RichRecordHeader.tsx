import Link from "next/link";
import "@/styles/rich-record-header.css";
import StatusPill from "@/components/ui/StatusPill";
import Tabs, { type TabDef } from "@/components/ui/Tabs";
import MoreMenu from "@/components/ui/MoreMenu";
import type { MenuItem } from "@/components/ui/menuItems";
import { HEADER_ACTIONS_ID } from "@/components/ui/headerActionsId";
import type { PillarKey } from "@/lib/theme";

/** One key field under the title. A field with an `href` points at another record and reads as a link. */
export type RichHeaderField = { label: string; value: React.ReactNode; href?: string };

/** The stage bar: the stage names in order, the index of the current one, and `allDone` once the last stage is finished. */
export type RichHeaderStages = { labels: string[]; current: number; allDone?: boolean };

export type RichHeaderStatus = { label: string; tone: PillarKey };

/** The most fields the header shows. A fifth is never drawn: it belongs on the Details tab. */
export const RICH_HEADER_MAX_FIELDS = 4;

/** Index of the stage that is current, clamped into the list; -1 (an unknown stage) reads as the first. */
export function clampStage(current: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(current, 0), count - 1);
}

function Stages({ stages }: { stages: RichHeaderStages }) {
  const n = stages.labels.length;
  if (n === 0) return null;
  const cur = clampStage(stages.current, n);
  const name = stages.labels[cur];
  return (
    <div className="rich-rh__prog" data-guide="record.stage">
      <span className="rich-rh__progtext">Stage <b>{name}</b>{` · ${cur + 1} of ${n}`}</span>
      <ol className="rich-rh__segs" aria-label={`Stage ${name}, ${cur + 1} of ${n}`}>
        {stages.labels.map((l, i) => (
          <li key={`${l}-${i}`} title={l} data-state={stages.allDone || i < cur ? "done" : i === cur ? "current" : "todo"} />
        ))}
      </ol>
    </div>
  );
}

/**
 * The Rich record header (docs/design/pcbs-record-header-mockup.html): back arrow, title, reference, status and the actions on one row
 * (secondary buttons, ONE primary button, the "⋯" menu); then at most four key fields and, on the right, a thin stage bar; then the tab
 * row. The first tab is the work on the record. Presentational: the page decides every value, and mounts this only for a Rich workspace.
 * The actions slot keeps its HEADER_ACTIONS_ID so Save (HeaderSave) still lands top right.
 */
export default function RichRecordHeader({
  backHref, backLabel, title, reference, status, statusNode, fields = [], stages, primary, secondary, menu, moreItems, extra,
  tabs, activeTab, hrefFor, onTabChange,
}: {
  backHref: string;
  backLabel: string;
  title: string;
  /** Mono, muted, beside the title. */
  reference?: string | null;
  status?: RichHeaderStatus;
  /** A ready-made status chip, for a page that already has its own (EstimateStatusPill). */
  statusNode?: React.ReactNode;
  fields?: RichHeaderField[];
  stages?: RichHeaderStages;
  /** The ONE primary button of the stage. */
  primary?: React.ReactNode;
  /** Secondary buttons, left of the primary. */
  secondary?: React.ReactNode;
  /** A ready-made "⋯" menu (RecordMoreMenu). */
  menu?: React.ReactNode;
  /** Items for a plain "⋯" menu, when the page has no RecordMoreMenu. */
  moreItems?: MenuItem[];
  /** A quiet line under the header (the ERP id line). */
  extra?: React.ReactNode;
  tabs: TabDef[];
  activeTab: string;
  hrefFor?: (id: string) => string;
  onTabChange?: (id: string) => void;
}) {
  const shown = fields.slice(0, RICH_HEADER_MAX_FIELDS);
  return (
    <div className="rich-rh bpm-record-head" data-record-head="" data-rich-record="true">
      <div className="rich-rh__top">
        <Link href={backHref} className="rich-rh__back" data-guide="record.back" aria-label={`Back to ${backLabel}`} title={backLabel}>
          <span aria-hidden="true">←</span>
        </Link>
        <h1 className="rich-rh__title" title={title}>{title}</h1>
        {reference ? <span className="rich-rh__ref">{reference}</span> : null}
        {statusNode ?? (status ? <StatusPill label={status.label} tone={status.tone} /> : null)}
        <div className="rich-rh__acts">
          <div id={HEADER_ACTIONS_ID} className="bpm-header-actions rich-rh__slot" />
          {secondary ? <div className="rich-rh__secondary">{secondary}</div> : null}
          {primary ? <span className="rich-rh__primary" data-guide="record.primary">{primary}</span> : null}
          {menu ?? (moreItems ? <MoreMenu items={moreItems} /> : null)}
        </div>
      </div>

      {(shown.length > 0 || stages) && (
        <div className="rich-rh__mid">
          {shown.length > 0 && (
            <dl className="rich-rh__fields">
              {shown.map((f, i) => (
                <div key={f.label} className="rich-rh__field" data-n={i + 1}>
                  <dt>{f.label}</dt>
                  <dd>{f.href ? <Link href={f.href}>{f.value}</Link> : f.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {stages ? <Stages stages={stages} /> : null}
        </div>
      )}

      {extra ? <div className="rich-rh__extra">{extra}</div> : null}

      {tabs.length > 1 && (
        <div className="rich-rh__tabs">
          <Tabs tabs={tabs} value={activeTab} hrefFor={hrefFor} onChange={onTabChange} />
        </div>
      )}
    </div>
  );
}
