import Link from "next/link";
import "@/styles/rich-record-header.css";
import { DOC_LABEL, type DocKind, type FlowTone } from "@/lib/docflow/flow";
import { loadFlowColumns, type FlowColumnText } from "./loadFlowColumns";

export type RelatedRow = { key: string; kind: string; ref: string; sub?: string | null; status: string | null; tone: FlowTone; href: string | null; current?: boolean };

/** The columns of a document flow as one flat list, in flow order; a planned (not yet made) step is left out. */
export function flowRows(columns: FlowColumnText[]): RelatedRow[] {
  return columns.flatMap((c) => c.docs.map((d) => ({
    key: d.key, kind: DOC_LABEL[d.kind], ref: d.ref, sub: d.amountText, status: d.status, tone: d.tone, href: d.current ? null : d.href, current: d.current,
  })));
}

/** One row per linked record: kind, reference, status dot and status. A row with a link opens that record. */
export function RelatedRows({ rows, empty = "Nothing is linked to this record yet." }: { rows: RelatedRow[]; empty?: string }) {
  if (rows.length === 0) return <div className="rich-rel"><div className="rich-rel__empty">{empty}</div></div>;
  return (
    <section className="rich-rel" aria-label="Related records" data-guide="record.related">
      {rows.map((r) => {
        const body = (
          <>
            <span className="rich-rel__kind">{r.current ? `${r.kind} · this record` : r.kind}</span>
            <span className="rich-rel__ref" title={r.ref}>{r.ref}{r.sub ? <small>{r.sub}</small> : null}</span>
            <span className="rich-rel__status"><i className="rich-rel__dot" data-tone={r.tone} aria-hidden="true" />{r.status ?? "—"}</span>
          </>
        );
        return r.href
          ? <Link key={r.key} href={r.href} className="rich-rel__row" aria-label={`Open ${r.kind} ${r.ref}`}>{body}</Link>
          : <div key={r.key} className="rich-rel__row" aria-current={r.current ? "page" : undefined}>{body}</div>;
      })}
    </section>
  );
}

/** The Rich "Related" tab for a transaction record: the whole document flow (where it came from, what came after) as a list. */
export default async function RelatedFlowList({ kind, id, extraRows = [] }: { kind: DocKind; id: string; extraRows?: RelatedRow[] }) {
  const columns = await loadFlowColumns(kind, id);
  return <RelatedRows rows={[...(columns ? flowRows(columns) : []), ...extraRows]} />;
}
