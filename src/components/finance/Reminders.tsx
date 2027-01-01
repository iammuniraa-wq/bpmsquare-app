"use client";

import { useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";
import { DataList, ErrorLine, FinPending, day, money, send, useLoad } from "./kit";

type Row = { party_id: string; name: string; level: 1 | 2 | 3; days: number; overdue: number; items: { doc_ref: string }[]; last: { level: number; sent_at: string } | null };
const TONE = { 1: "blue", 2: "amber", 3: "red" } as const;

/** Payment reminders (design 8.4): customers past a reminder level. Sending e-mails their statement; nothing is automatic. */
export default function Reminders({ currency }: { currency: string }) {
  const r = useLoad<{ rows: Row[]; steps: number[]; needsDatabaseUpdate?: boolean }>("/api/finance/reminders");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [sent, setSent] = useState("");
  if (r.data?.needsDatabaseUpdate) return <FinPending />;
  async function remind(row: Row) {
    setBusy(row.party_id); setErr(""); setSent("");
    const res = await send("/api/finance/reminders", "POST", { account_id: row.party_id });
    setBusy("");
    if (!res.ok) setErr(`${row.name}: ${res.error}`); else { setSent(`Reminder sent to ${row.name}.`); r.reload(); }
  }
  const steps = r.data?.steps ?? [];
  return (
    <>
      {steps.length === 3 && <div style={{ fontSize: 12.5, color: c.muted, marginBottom: 10 }}>Levels at {steps.join(", ")} days overdue</div>}
      <ErrorLine text={r.error || err} />
      {sent && <div role="status" style={{ fontSize: 13, color: "var(--greenink)", margin: "8px 0" }}>{sent}</div>}
      <DataList rows={r.data?.rows ?? []} rowKey={(x) => x.party_id} empty="No customer is past a reminder level." cols={[
        { label: "Customer", cell: (x) => <Link href={`${ROUTES.account(x.party_id)}?tab=invoices`} style={{ color: c.accent, textDecoration: "none" }}>{x.name}</Link> },
        { label: "Level", cell: (x) => <StatusPill label={`Level ${x.level}`} tone={TONE[x.level]} /> },
        { label: "Oldest", right: true, cell: (x) => `${x.days} days` },
        { label: "Invoices", right: true, cell: (x) => x.items.length },
        { label: "Overdue", right: true, cell: (x) => money(x.overdue, currency) },
        { label: "Last sent", cell: (x) => (x.last ? `${day(x.last.sent_at.slice(0, 10))} · level ${x.last.level}` : "—") },
        { label: "", cell: (x) => <Button size="sm" loading={busy === x.party_id} onClick={() => remind(x)} data-guide="finance.reminders.send">Send reminder</Button> },
      ]} />
    </>
  );
}
