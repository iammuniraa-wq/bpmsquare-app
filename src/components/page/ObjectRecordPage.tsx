import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import Tabs from "@/components/ui/Tabs";
import RecordFacts, { type RecordFact } from "./RecordFacts";
import { RecordEditProvider } from "./RecordEditContext";
import RichRecordHeader, { type RichHeaderField, type RichHeaderStages } from "@/components/rich/RichRecordHeader";

/** What a Rich workspace's record header needs beyond the props every record page already has. Absent, the page renders as it always did. */
export type RichRecordSpec = { fields?: RichHeaderField[]; stages?: RichHeaderStages; secondary?: React.ReactNode };

export type RecordTab = {
  id: string;
  label: string;
  count?: number;
  /** Only the active tab's content is rendered. */
  content: React.ReactNode;
};

export type { RecordFact };

/**
 * The shared record (detail) page.
 *
 *   <- All <objects>
 *   Title  [status]            [Save / form actions] [primary action] [...]
 *   REF . detail
 *   [fact] [fact] [fact] [fact]              (at most four)
 *   Overview | Lines | Related | Activity    (?tab=, first tab is the default)
 *   main column (active tab)                 right rail (stacks on a phone)
 *
 * Server component: the page loads its data, builds the tab contents and
 * passes them in. `menu` is a RecordMoreMenu; `primaryAction` is the
 * object's single next step, or nothing. A single tab hides the strip. Everything above the tab content is one
 * sticky block (`.bpm-record-head`), so the title, facts and actions stay in view; the header's actions slot
 * (HeaderActions) sits before the primary action.
 */
export default function ObjectRecordPage({
  backHref, backLabel, title, tabTitle, reference, meta, status,
  primaryAction, menu, facts = [], externalLine, tabs, activeTab, basePath, explicitFirstTab = false, rail, rich,
}: {
  backHref: string;
  /** "All suppliers" -- the arrow is added here. */
  backLabel: string;
  title: string;
  tabTitle?: string;
  reference?: string | null;
  /** The rest of the subtitle after the reference ("Vendor . Mumbai"). */
  meta?: string;
  status?: React.ReactNode;
  primaryAction?: React.ReactNode;
  menu?: React.ReactNode;
  facts?: RecordFact[];
  /** A quiet line under the facts, e.g. <ExternalRecordSlot />; renders nothing of its own when empty. */
  externalLine?: React.ReactNode;
  tabs: RecordTab[];
  /** The `tab` search param as received; unknown values fall back to the first tab. */
  activeTab?: string;
  /** This page's own path, for the tab links. */
  basePath: string;
  /** Link the first tab as `?tab=<id>` too -- for a page where the bare URL means something else (the Nova account landing). */
  explicitFirstTab?: boolean;
  rail?: React.ReactNode;
  /** Set by a page only when the workspace is on the Rich theme (isRichTenant): swaps the header for the Rich record header. */
  rich?: RichRecordSpec;
}) {
  const active = tabs.find((t) => t.id === activeTab) ?? tabs[0];
  const subtitle = [reference, meta].filter(Boolean).join(" · ");
  const shownFacts = facts.slice(0, 4);
  const hrefFor = (id: string) => (id === tabs[0].id && !explicitFirstTab ? basePath : `${basePath}?tab=${id}`);

  if (rich) {
    return (
      <RecordEditProvider>
        <TabTitle title={tabTitle ?? title} />
        <RichRecordHeader
          backHref={backHref} backLabel={backLabel} title={title} reference={reference} statusNode={status}
          fields={rich.fields} stages={rich.stages} primary={primaryAction} secondary={rich.secondary} menu={menu} extra={externalLine}
          tabs={tabs.map(({ id, label, count }) => ({ id, label, count }))} activeTab={active.id} hrefFor={hrefFor}
        />
        <div
          className="hub-grid"
          style={{ display: "grid", gridTemplateColumns: rail ? "minmax(0, 1fr) 260px" : "minmax(0, 1fr)", gap: 16, alignItems: "start" }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>{active.content}</div>
          {rail && <aside aria-label="Context" style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>{rail}</aside>}
        </div>
      </RecordEditProvider>
    );
  }

  return (
    <RecordEditProvider>
      <TabTitle title={tabTitle ?? title} />

      {/* The header block (back link, title row, facts, tab row) stays at the top while the page scrolls. */}
      <div className="bpm-record-head" data-record-head="">
      <div className="bpm-record-back" style={{ marginBottom: 8 }}>
        <Link href={backHref} className="bpm-backlink" data-guide="record.back" aria-label={`Back to ${backLabel}`}>
          ←<span className="bpm-backlink-label"> {backLabel}</span>
        </Link>
      </div>

      <PageHeader
        title={title}
        subtitle={subtitle || undefined}
        badge={status}
        action={(primaryAction || menu) ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {primaryAction && <span data-guide="record.primary" style={{ display: "inline-flex" }}>{primaryAction}</span>}
            {menu}
          </div>
        ) : undefined}
      />

      <RecordFacts facts={shownFacts} />
      {externalLine && <div className="bpm-record-extra">{externalLine}</div>}

      {tabs.length > 1 && (
        <div style={{ marginBottom: 14 }}>
          <Tabs tabs={tabs.map(({ id, label, count }) => ({ id, label, count }))} value={active.id} hrefFor={hrefFor} />
        </div>
      )}
      </div>

      <div
        className="hub-grid"
        style={{ display: "grid", gridTemplateColumns: rail ? "minmax(0, 1fr) 260px" : "minmax(0, 1fr)", gap: 16, alignItems: "start" }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>{active.content}</div>
        {rail && <aside aria-label="Context" style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>{rail}</aside>}
      </div>
    </RecordEditProvider>
  );
}
