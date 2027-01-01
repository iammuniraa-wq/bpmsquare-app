"use client";

import { useState } from "react";
import Link from "next/link";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import { DataList, ErrorLine, STATUS_TONE, day, label, send, useLoad } from "./kit";

type Row = { id: string; source_type: string; source_id: string; source_ref: string | null; status: string; error: string | null; created_at: string };

/** Overview: documents waiting to post or failed (design 6.1). Renders nothing when the queue is empty. */
export default function QueueCard() {
  const q = useLoad<{ rows: Row[] }>("/api/finance/queue");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const rows = q.data?.rows ?? [];
  if (rows.length === 0 && !q.error) return null;
  async function act(id: string, body: unknown) {
    setBusy(id); setErr("");
    const r = await send("/api/finance/queue", "POST", body);
    setBusy("");
    if (!r.ok) setErr(r.error);
    q.reload();
  }
  return (
    <Card title="Documents not posted" info={FIN_TIPS.queue} action={<Button size="sm" loading={busy === "drain"} onClick={() => act("drain", { action: "drain" })} data-guide="finance.queue.drain">Post now</Button>}>
      <ErrorLine text={err || q.error} />
      <DataList rows={rows} rowKey={(r) => r.id} cols={[
        { label: "Document", cell: (r) => (r.source_type === "invoice" ? <Link href={ROUTES.invoice(r.source_id)} style={{ color: c.accent }}>{r.source_ref ?? "Invoice"}</Link> : label(r.source_type)) },
        { label: "Since", cell: (r) => day(r.created_at) },
        { label: "Status", cell: (r) => <StatusPill label={label(r.status)} tone={STATUS_TONE[r.status]} /> },
        { label: "Reason", cell: (r) => r.error ?? "" },
        { label: "", cell: (r) => (r.status === "failed" ? <Button size="sm" loading={busy === r.id} onClick={() => act(r.id, { action: "retry", id: r.id })} data-guide="finance.queue.retry">Retry</Button> : null) },
      ]} />
    </Card>
  );
}
