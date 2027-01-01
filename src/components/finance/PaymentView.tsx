"use client";

import { useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import StatusPill from "@/components/ui/StatusPill";
import { Input } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import type { LoadedPayment } from "@/lib/finance/paymentServer";
import { DataList, ErrorLine, Figure, STATUS_TONE, day, label, money, send, today, useLoad } from "./kit";

/** The receipt or supplier payment record: the money, where it went (allocations), what is left on account. Reverse for
 *  controllers. */
export default function PaymentView({ id, controller }: { id: string; controller: boolean }) {
  const load = useLoad<LoadedPayment>(`/api/finance/payments/${id}`);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const d = load.data;
  if (!d) return <ErrorLine text={load.error} />;
  const p = d.payment;
  const cur = p.currency;
  const allocated = d.allocations.filter((a) => a.status === "active").reduce((s, a) => s + Number(a.amount), 0);

  async function run(label: string, url: string, method: "POST" | "DELETE", body?: unknown) {
    setBusy(label); setErr("");
    const r = await send(url, method, body);
    setBusy("");
    if (!r.ok) return setErr(r.error);
    load.reload();
  }
  const out = p.direction === "out";
  const docHref = (o: NonNullable<LoadedPayment["allocations"][number]["other"]>) =>
    o.doc_id && ["invoice", "credit_note", "debit_note"].includes(o.doc_type) ? ROUTES.invoice(o.doc_id)
      : o.doc_id && ["supplier_bill", "supplier_credit"].includes(o.doc_type) ? ROUTES.supplierBill(o.doc_id) : null;

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Card>
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "center" }}>
          <StatusPill label={label(p.status)} tone={STATUS_TONE[p.status]} />
          <Figure label={out ? "Paid" : "Received"} value={money(p.amount, cur)} />
          <Figure label="Allocated" value={money(allocated, cur)} />
          <Figure label="On account" value={money(d.on_account, cur)} tone={d.on_account > 0 ? "good" : undefined} />
          <span style={{ flex: 1 }} />
          {d.entry && <Link href={ROUTES.financeEntry(d.entry.id)} style={{ color: c.accent, fontSize: 13 }} data-guide="finance.payment.entry">Entry {d.entry.ref}</Link>}
          <Button size="sm" href={`/api/finance/payments/${id}/pdf`} target="_blank" data-guide="finance.payment.pdf">PDF</Button>
          <Button size="sm" loading={busy === "email"} onClick={() => run("email", `/api/finance/payments/${id}/email`, "POST", {})} data-guide="finance.payment.email">Email</Button>
        </div>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13, color: c.muted, marginTop: 10 }}>
          <span>{d.party ? <Link href={out ? ROUTES.supplier(d.party.id) : ROUTES.account(d.party.id)} style={{ color: c.accent }}>{d.party.name}</Link> : "—"}</span>
          <span>{day(p.payment_date)}</span>
          <span>{d.bank?.name ?? "—"}</span>
          {p.method && <span>{label(p.method)}</span>}
          {p.reference && <span>Ref {p.reference}</span>}
          {Number(p.charges) > 0 && <span>Charges {money(p.charges, cur)}</span>}
        </div>
        {p.note && <div style={{ fontSize: 13, marginTop: 8 }}>{p.note}</div>}
      </Card>

      <Card title="Allocations" info={FIN_TIPS.allocate}>
        <DataList rows={d.allocations} rowKey={(a) => a.id} empty="Not allocated. The whole amount is on account." cols={[
          { label: "Document", cell: (a) => (a.other ? (docHref(a.other) ? <Link href={docHref(a.other)!} style={{ color: c.accent }}>{a.other.doc_ref}</Link> : a.other.doc_ref) : "—") },
          { label: "Date", cell: (a) => day(a.alloc_date) },
          { label: "Amount", right: true, cell: (a) => money(a.amount, cur) },
          { label: "Status", cell: (a) => <StatusPill label={label(a.status)} tone={a.status === "active" ? "green" : "purple"} /> },
          { label: "", cell: (a) => (controller && a.status === "active" && p.status === "posted"
            ? <Button size="sm" data-guide="finance.payment.unallocate" loading={busy === a.id} onClick={() => run(a.id, `/api/finance/allocations/${a.id}`, "DELETE")}>Undo</Button> : null) },
        ]} />
      </Card>

      <ErrorLine text={err} />
      {controller && p.status === "posted" && (
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <Input aria-label="Why it is reversed" data-guide="finance.payment.note" placeholder="Why it is reversed" value={note} onChange={(e) => setNote(e.target.value)} style={{ maxWidth: 260 }} />
          <Button variant="danger" data-guide="finance.payment.reverse" loading={busy === "reverse"} onClick={() => run("reverse", `/api/finance/payments/${id}/reverse`, "POST", { note, date: today() })}>Reverse</Button>
        </div>
      )}
    </div>
  );
}
