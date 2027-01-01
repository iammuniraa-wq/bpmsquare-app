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

const STATUSES = ["all", "draft", "released", "picked", "packed", "shipped", "delivered"] as const;
type Row = {
  id: string; ref: string; kind: string; status: string; planned_date: string | null; shipped_at: string | null;
  accounts: { name: string } | null; suppliers: { name: string } | null; sales_orders: { ref: string } | null; warehouses: { code: string } | null;
  return_of: { ref: string; party: string | null; order_ref: string | null } | null;
};

export default function DeliveryList() {
  const [status, setStatus] = useUrlTab(STATUSES, "status");
  const [page, setPage] = useState(1);
  const list = useLoad<{ rows: Row[]; total: number; page_size: number; needsDatabaseUpdate?: boolean }>(`/api/logistics/deliveries?page=${page}${status === "all" ? "" : `&status=${status}`}`);
  const newButton = <Button variant="primary" href={ROUTES.logisticsDeliveryNew} data-guide="logistics.new_delivery">New delivery</Button>;
  return (
    <div>
      <TabTitle title="Deliveries" />
      <PageHeader title="Deliveries" action={newButton} />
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
                href={(r) => ROUTES.logisticsDelivery(r.id)}
                empty={<EmptyState title="No deliveries" action={newButton} />}
                cols={[
                  { label: "Number", cell: (r) => <ReturnRef label={r.ref} isReturn={r.kind === "supplier_return"} /> },
                  { label: "Customer", cell: (r) => r.accounts?.name ?? r.suppliers?.name ?? r.return_of?.party ?? "—" },
                  { label: "Order", cell: (r) => r.sales_orders?.ref ?? (r.return_of ? [r.return_of.ref, r.return_of.order_ref].filter(Boolean).join(" · ") : "—") },
                  { label: "Warehouse", cell: (r) => r.warehouses?.code ?? "" },
                  { label: "Date", cell: (r) => day(r.shipped_at ?? r.planned_date) },
                  { label: "Status", cell: (r) => <StatusPill label={DOC_STATUS_LABEL[r.status]} tone={DOC_STATUS_TONE[r.status]} /> },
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
