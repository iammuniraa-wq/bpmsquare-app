"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { Input } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import { c } from "@/lib/theme";
import { ErrorLine, send } from "./kit";

/** One line on an invoice in a Finance workspace: where it stands in the books, and the two next steps (design 8.1). */
export default function InvoiceFinanceStrip({ invoiceId, status, entry, queue, canReceive, canCredit }: {
  invoiceId: string; status: string;
  entry: { id: string; ref: string; reversed: boolean } | null;
  queue: { status: string; error: string | null } | null;
  canReceive: boolean; canCredit: boolean;
}) {
  const router = useRouter();
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function credit() {
    setBusy(true); setErr("");
    const r = await send(`/api/invoices/${invoiceId}/credit-note`, "POST", { reason });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    router.push(ROUTES.invoice(String(r.data.id)));
  }
  const chip = entry
    ? <Link href={ROUTES.financeEntry(entry.id)} style={{ textDecoration: "none" }} data-guide="invoice.finance.entry"><StatusPill label={entry.reversed ? `Reversed · ${entry.ref}` : `Posted · ${entry.ref}`} tone={entry.reversed ? "purple" : "green"} /></Link>
    : queue?.status === "failed" ? <Link href={ROUTES.finance} style={{ textDecoration: "none" }}><StatusPill label="Not posted" tone="red" /></Link>
    : queue?.status === "pending" ? <StatusPill label="Posting" tone="amber" />
    : status === "draft" ? null
    : <StatusPill label="Not in the books" tone="blue" />;
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13, color: c.muted }}>
        <span>Finance</span>
        {chip}
        {queue?.status === "failed" && queue.error && <span role="alert" style={{ color: "var(--err-ink)" }}>{queue.error}</span>}
        <span style={{ flex: 1 }} />
        {canReceive && <Button size="sm" href={`${ROUTES.finance}/payments/new?invoice=${invoiceId}`} data-guide="invoice.finance.receipt">Record receipt</Button>}
        {canCredit && reason === null && <Button size="sm" onClick={() => setReason("")} data-guide="invoice.finance.credit">Credit note</Button>}
      </div>
      {reason !== null && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Input aria-label="Reason for the credit note" data-guide="invoice.finance.credit_reason" placeholder="Reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} style={{ maxWidth: 320 }} />
          <Button size="sm" variant="primary" loading={busy} disabled={!reason.trim()} onClick={credit} data-guide="invoice.finance.credit_create">Create</Button>
          <Button size="sm" onClick={() => setReason(null)}>Cancel</Button>
        </div>
      )}
      <ErrorLine text={err} />
    </div>
  );
}
