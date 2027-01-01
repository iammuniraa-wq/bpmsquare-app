"use client";

import { useState } from "react";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import EmptyState from "@/components/ui/EmptyState";
import Tabs from "@/components/ui/Tabs";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE } from "@/lib/logistics/types";
import { ROUTES } from "@/lib/constants";
import { DataList, ErrorLine, Pager, PendingNote, ReturnRef, day, useLoad } from "./kit";

const STATUSES = ["all", "expected", "draft", "posted", "reversed"] as const;
type Row = {
  id: string; ref: string; kind: string; status: string; putaway_status: string; quality_status: string; expected_date: string | null; received_date: string | null;
  suppliers: { name: string } | null; purchase_orders: { ref: string } | null; accounts: { name: string } | null; warehouses: { code: string } | null;
  return_of: { ref: string; party: string | null; order_ref: string | null } | null;
};

export default function ReceiptList() {
  const [status, setStatus] = useUrlTab(STATUSES, "status");
  const [page, setPage] = useState(1);
  const list = useLoad<{ rows: Row[]; total: number; page_size: number; needsDatabaseUpdate?: boolean }>(`/api/logistics/receipts?page=${page}${status === "all" ? "" : `&status=${status}`}`);
  const newButton = <Button variant="primary" href={ROUTES.logisticsReceiptNew} data-guide="logistics.new_receipt">New receipt</Button>;
  return (
    <div>
      <TabTitle title="Receipts" />
      <PageHeader title="Receipts" action={newButton} />
      <Tabs label="Status" value={status} onChange={(s) => { setStatus(s); setPage(1); }}
        tabs={STATUSES.map((s) => ({ id: s, label: s === "all" ? "All" : DOC_STATUS_LABEL[s] }))} />
      <Card style={{ marginTop: 12 }}>
        {list.data?.needsDatabaseUpdate ? <PendingNote /> : (
          <>
            <ErrorLine text={list.error} />
            {list.data && (
              <DataList<Row>
                rows={list.data.rows}
                rowKey={(r) => r.id}
                href={(r) => ROUTES.logisticsReceipt(r.id)}
                empty={<EmptyState title="No receipts" action={newButton} />}
                cols={[
                  { label: "Number", cell: (r) => <ReturnRef label={r.ref} isReturn={r.kind === "customer_return"} /> },
                  { label: "Supplier", cell: (r) => r.suppliers?.name ?? r.accounts?.name ?? r.return_of?.party ?? "—" },
                  { label: "Order", cell: (r) => r.purchase_orders?.ref ?? (r.return_of ? [r.return_of.ref, r.return_of.order_ref].filter(Boolean).join(" · ") : "—") },
                  { label: "Warehouse", cell: (r) => r.warehouses?.code ?? "" },
                  { label: "Date", cell: (r) => day(r.received_date ?? r.expected_date) },
                  { label: "Status", cell: (r) => <StatusPill label={DOC_STATUS_LABEL[r.status]} tone={DOC_STATUS_TONE[r.status]} /> },
                  { label: "Open work", cell: (r) => [r.putaway_status === "open" ? "Put away" : "", r.quality_status === "on_hold" ? "Quality" : ""].filter(Boolean).join(", ") || "—" },
                ]}
              />
            )}
            {list.data && <Pager page={page} size={list.data.page_size} total={list.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </div>
  );
}
