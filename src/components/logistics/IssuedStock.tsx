"use client";

import Link from "next/link";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import { ROUTES } from "@/lib/constants";
import { DataList, day, qty, useLoad } from "./kit";

type Row = { id: string; journal_id: string; ref: string; date: string; name: string; uom: string; qty: number; cost?: number };

/** "Parts" on a work order, "Materials" on a project: what was issued from stock. */
export default function IssuedStock({ source, id }: { source: "work_order" | "project"; id: string }) {
  const data = useLoad<{ rows: Row[]; needsDatabaseUpdate?: boolean }>(source === "project" ? `/api/contract-projects/${id}/materials` : `/api/work-orders/${id}/parts`);
  if (!data.data || data.data.needsDatabaseUpdate) return null;
  const rows = data.data.rows;
  const href = `${ROUTES.logisticsJournalNew}?${source === "project" ? `kind=project_issue&contract_project_id=${id}` : `kind=work_order_issue&work_order_id=${id}`}`;
  return (
    <Card title={source === "project" ? "Materials" : "Parts"} style={{ marginTop: 12 }} action={<Button size="sm" href={href} data-guide="logistics.issue_from_stock">Issue from stock</Button>}>
      <DataList<Row>
        rows={rows}
        rowKey={(r) => r.id}
        empty={<div style={{ fontSize: 13 }}>Nothing issued yet</div>}
        cols={[
          { label: "Item", cell: (r) => r.name },
          { label: "Quantity", right: true, cell: (r) => `${qty(r.qty)} ${r.uom}` },
          { label: "Date", cell: (r) => day(r.date) },
          { label: "Adjustment", cell: (r) => <Link href={ROUTES.logisticsJournal(r.journal_id)} style={{ color: "var(--accent)" }}>{r.ref}</Link> },
          ...(rows.some((r) => r.cost !== undefined) ? [{ label: "Cost", right: true, cell: (r: Row) => qty(r.cost) }] : []),
        ]}
      />
    </Card>
  );
}
