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
import { DataList, ErrorLine, Pager, PendingNote, day, useLoad } from "./kit";

const STATUSES = ["all", "draft", "in_transit", "received"] as const;
type Row = { id: string; ref: string; status: string; created_at: string; from: { code: string } | null; to: { code: string } | null };

export default function TransferList() {
  const [status, setStatus] = useUrlTab(STATUSES, "status");
  const [page, setPage] = useState(1);
  const list = useLoad<{ rows: Row[]; total: number; page_size: number; needsDatabaseUpdate?: boolean }>(`/api/logistics/transfers?page=${page}${status === "all" ? "" : `&status=${status}`}`);
  return (
    <div>
      <TabTitle title="Transfers" />
      <PageHeader title="Transfers" action={<Button variant="primary" href={ROUTES.logisticsTransferNew} data-guide="logistics.new_transfer">New transfer</Button>} />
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
                href={(r) => ROUTES.logisticsTransfer(r.id)}
                empty={<EmptyState title="No transfers" action={<Button variant="primary" href={ROUTES.logisticsTransferNew}>New transfer</Button>} />}
                cols={[
                  { label: "Number", cell: (r) => r.ref },
                  { label: "From", cell: (r) => r.from?.code ?? "" },
                  { label: "To", cell: (r) => r.to?.code ?? "" },
                  { label: "Created", cell: (r) => day(r.created_at) },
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
