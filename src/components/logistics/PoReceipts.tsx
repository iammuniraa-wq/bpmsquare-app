"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE } from "@/lib/logistics/types";
import { ROUTES } from "@/lib/constants";
import { DataList, ErrorLine, day, send, useLoad } from "./kit";

type Row = { id: string; ref: string; status: string; received_date: string | null };

/** On a purchase order of a Logistics workspace: receiving makes a goods receipt, and the receipts are listed. */
export default function PoReceipts({ poId, canReceive }: { poId: string; canReceive: boolean }) {
  const router = useRouter();
  const list = useLoad<{ rows: Row[] }>(`/api/logistics/receipts?purchase_order_id=${poId}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function receive() {
    setBusy(true);
    setError("");
    const r = await send(`/api/logistics/receipts/from-po/${poId}`, "POST", {});
    if (!r.ok) { setBusy(false); return setError(r.error); }
    router.push(ROUTES.logisticsReceipt(String(r.data.id)));
  }

  return (
    <Card title="Receipts" style={{ marginBottom: 12 }} action={canReceive ? <Button variant="primary" size="sm" loading={busy} onClick={receive} data-guide="logistics.po.receive">Receive</Button> : undefined}>
      <ErrorLine text={error} />
      <DataList<Row>
        rows={list.data?.rows ?? []}
        rowKey={(r) => r.id}
        href={(r) => ROUTES.logisticsReceipt(r.id)}
        cols={[
          { label: "Receipt", cell: (r) => r.ref },
          { label: "Date", cell: (r) => day(r.received_date) },
          { label: "Status", cell: (r) => <StatusPill label={DOC_STATUS_LABEL[r.status]} tone={DOC_STATUS_TONE[r.status]} /> },
        ]}
        empty={<div style={{ fontSize: 13 }}>No receipts yet.</div>}
      />
    </Card>
  );
}
