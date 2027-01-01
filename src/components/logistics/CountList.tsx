"use client";

import { useState } from "react";
import PageHeader from "@/components/PageHeader";
import TabTitle from "@/components/TabTitle";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import EmptyState from "@/components/ui/EmptyState";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE } from "@/lib/logistics/types";
import { ROUTES } from "@/lib/constants";
import { DataList, ErrorLine, Pager, PendingNote, day, useLoad } from "./kit";

type Row = { id: string; ref: string; status: string; created_at: string; warehouses: { code: string } | null };

export default function CountList() {
  const [page, setPage] = useState(1);
  const list = useLoad<{ rows: Row[]; total: number; page_size: number; needsDatabaseUpdate?: boolean }>(`/api/logistics/counts?page=${page}`);
  return (
    <div>
      <TabTitle title="Counts" />
      <PageHeader title="Counts" action={<Button variant="primary" href={ROUTES.logisticsCountNew} data-guide="logistics.new_count">New count</Button>} />
      <Card>
        {list.data?.needsDatabaseUpdate ? <PendingNote /> : (
          <>
            <ErrorLine text={list.error} />
            {list.data && (
              <DataList<Row>
                rows={list.data.rows}
                rowKey={(r) => r.id}
                href={(r) => ROUTES.logisticsCount(r.id)}
                empty={<EmptyState title="No counts yet" action={<Button variant="primary" href={ROUTES.logisticsCountNew}>New count</Button>} />}
                cols={[
                  { label: "Number", cell: (r) => r.ref },
                  { label: "Warehouse", cell: (r) => r.warehouses?.code ?? "" },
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
