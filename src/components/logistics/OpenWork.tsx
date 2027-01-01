"use client";

import Link from "next/link";
import Card from "@/components/ui/Card";
import StatusPill from "@/components/ui/StatusPill";
import EmptyState from "@/components/ui/EmptyState";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE } from "@/lib/logistics/types";
import { c } from "@/lib/theme";
import { DataList, ReturnRef, day } from "./kit";

export type OpenRow = {
  id: string; ref: string; href: string; isReturn: boolean; party: string | null; warehouse: string | null;
  date: string | null; status: string; work: string | null;
};
export type OpenFilter = { label: string; n: number; href: string };
export type OpenBlock = { key: string; title: string; partyLabel: string; emptyTitle: string; listHref: string; rows: OpenRow[]; filters: OpenFilter[] };

/** The next receipts and deliveries to work on, a few rows each; the figures open the filtered list. */
export default function OpenWork({ blocks }: { blocks: OpenBlock[] }) {
  if (blocks.length === 0) return null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 520px), 1fr))", gap: 12, marginTop: 16 }}>
      {blocks.map((b) => (
        <Card key={b.key} title={b.title}
          action={<Link href={b.listHref} data-guide={`logistics.open.${b.key}.all`} style={{ fontSize: 12.5, color: c.accent, textDecoration: "none" }}>Show all</Link>}>
          {b.filters.some((f) => f.n > 0) && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginBottom: 8, fontSize: 12.5 }}>
              {b.filters.filter((f) => f.n > 0).map((f) => (
                <Link key={f.label} href={f.href} data-guide={`logistics.open.${b.key}.${f.label.toLowerCase().replaceAll(" ", "_")}`}
                  style={{ color: c.muted, textDecoration: "none", minHeight: 24, display: "inline-flex", alignItems: "center", gap: 5 }}>
                  {f.label} <strong style={{ color: c.ink }}>{f.n}</strong>
                </Link>
              ))}
            </div>
          )}
          <DataList<OpenRow>
            rows={b.rows}
            rowKey={(r) => r.id}
            href={(r) => r.href}
            empty={<EmptyState title={b.emptyTitle} />}
            cols={[
              { label: "Number", cell: (r) => <ReturnRef label={r.ref} isReturn={r.isReturn} /> },
              { label: b.partyLabel, cell: (r) => r.party ?? "—" },
              { label: "Warehouse", cell: (r) => r.warehouse ?? "" },
              { label: "Date", cell: (r) => day(r.date) },
              { label: "Status", cell: (r) => <>
                <StatusPill label={DOC_STATUS_LABEL[r.status] ?? r.status} tone={DOC_STATUS_TONE[r.status]} />
                {r.work && <span style={{ marginLeft: 6, fontSize: 12, color: c.muted }}>{r.work}</span>}
              </> },
            ]}
          />
        </Card>
      ))}
    </div>
  );
}
