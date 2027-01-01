"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import StatusPill from "@/components/ui/StatusPill";
import { Input } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { MATCH_LABEL, type LineMatch } from "@/lib/finance/match";
import { c } from "@/lib/theme";
import BillForm from "./BillForm";
import { DataList, ErrorLine, Figure, STATUS_TONE, day, label, money, send, today, useLoad } from "./kit";

type Loaded = {
  bill: { id: string; ref: string; kind: string; status: string; match_status: string; supplier_id: string; supplier_ref: string | null; bill_date: string; due_date: string | null; net: number; vat: number; total: number; currency: string; override_note: string | null };
  lines: { id: string; line_no: number; description: string; qty: number; rate: number; amount: number; vat_category: string; match: LineMatch; purchase_order_line_id: string | null }[];
  supplier: { id: string; name: string } | null; order: { id: string; ref: string } | null; entry: { id: string; ref: string } | null;
  openItem: { open_amount: number; due_date: string; status: string } | null; original: { id: string; ref: string } | null;
};

/** The bill record: state, money and match up top; lines below. A draft is edited in place; a posted bill is paid, credited
 *  or (controllers) reversed. */
export default function BillView({ id, currency, controller, vatOn }: { id: string; currency: string; controller: boolean; vatOn: boolean }) {
  const router = useRouter();
  const load = useLoad<Loaded>(`/api/finance/supplier-bills/${id}`);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const d = load.data;
  if (!d) return <ErrorLine text={load.error} />;
  const b = d.bill;
  const open = d.openItem ? Math.abs(Number(d.openItem.open_amount)) : null;
  const mismatch = b.match_status === "mismatch";

  async function run(action: string, body: unknown = {}) {
    setBusy(action); setErr("");
    const r = await send(`/api/finance/supplier-bills/${id}/${action}`, "POST", body);
    setBusy("");
    if (!r.ok) return setErr(r.error);
    if (action === "credit") return router.push(ROUTES.supplierBill(String(r.data.id)));
    load.reload();
    router.refresh();
  }
  async function remove() {
    setBusy("delete"); setErr("");
    const r = await send(`/api/finance/supplier-bills/${id}`, "DELETE");
    setBusy("");
    if (!r.ok) return setErr(r.error);
    router.push(ROUTES.financePayables);
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Card>
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "center" }}>
          <StatusPill label={label(b.status)} tone={STATUS_TONE[b.status]} />
          <StatusPill label={b.match_status === "none" ? "No order" : label(b.match_status)} tone={STATUS_TONE[b.match_status]} />
          <Figure label={b.kind === "credit" ? "Credit" : "Total"} value={money(b.total, currency)} />
          {vatOn && <Figure label="VAT" value={money(b.vat, currency)} />}
          {open !== null && <Figure label="Open" value={money(open, currency)} tone={open > 0 && (d.openItem?.due_date ?? "") < today() ? "bad" : undefined} />}
          <span style={{ flex: 1 }} />
          {d.entry && <Link href={ROUTES.financeEntry(d.entry.id)} style={{ color: c.accent, fontSize: 13 }} data-guide="finance.bill.entry">Entry {d.entry.ref}</Link>}
        </div>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13, color: c.muted, marginTop: 10 }}>
          <span>{d.supplier ? <Link href={ROUTES.supplier(d.supplier.id)} style={{ color: c.accent }}>{d.supplier.name}</Link> : "—"}</span>
          {b.supplier_ref && <span>Their no. {b.supplier_ref}</span>}
          <span>{day(b.bill_date)}</span>
          {b.due_date && <span>Due {day(b.due_date)}</span>}
          {d.order && <Link href={ROUTES.purchaseOrder(d.order.id)} style={{ color: c.accent }}>{d.order.ref}</Link>}
          {d.original && <Link href={ROUTES.supplierBill(d.original.id)} style={{ color: c.accent }}>Credit for {d.original.ref}</Link>}
          {b.override_note && <span>Override: {b.override_note}</span>}
        </div>
      </Card>

      {b.status === "draft" ? (
        <>
          <BillForm id={id} currency={currency} vatOn={vatOn} />
          {mismatch && <div role="alert" style={{ fontSize: 13, color: "var(--err-ink)" }}>The bill does not match the order. {controller ? "Give a reason to post it anyway." : "A finance controller can post it with a reason."}</div>}
          <ErrorLine text={err} />
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
            <Button variant="danger" loading={busy === "delete"} onClick={remove} data-guide="finance.bill.delete">Delete draft</Button>
            {mismatch && controller && <Input aria-label="Why it is posted" data-guide="finance.bill.override" placeholder="Why it is posted anyway" value={note} onChange={(e) => setNote(e.target.value)} style={{ maxWidth: 260 }} />}
            <Button variant="primary" loading={busy === "post"} disabled={mismatch && (!controller || !note.trim())} onClick={() => run("post", { note })} data-guide="finance.bill.post">Post</Button>
          </div>
        </>
      ) : (
        <>
          <Card title="Lines" info={FIN_TIPS.match}>
            <DataList rows={d.lines} rowKey={(l) => l.id} cols={[
              { label: "Line", cell: (l) => l.description },
              { label: "Qty", right: true, cell: (l) => String(l.qty) },
              { label: "Rate", right: true, cell: (l) => money(l.rate, currency) },
              { label: "Amount", right: true, cell: (l) => money(l.amount, currency) },
              { label: "Match", cell: (l) => (l.purchase_order_line_id ? MATCH_LABEL[l.match] : "—") },
            ]} />
          </Card>
          <ErrorLine text={err} />
          {b.status === "posted" && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              {controller && <Input aria-label="Why it is reversed" data-guide="finance.bill.note" placeholder="Why it is reversed" value={note} onChange={(e) => setNote(e.target.value)} style={{ maxWidth: 240 }} />}
              {controller && <Button variant="danger" loading={busy === "reverse"} onClick={() => run("reverse", { note, date: today() })} data-guide="finance.bill.reverse">Reverse</Button>}
              {b.kind === "bill" && <Button loading={busy === "credit"} onClick={() => run("credit")} data-guide="finance.bill.credit">Supplier credit</Button>}
              {b.kind === "bill" && open !== null && open > 0 && <Button variant="primary" href={`${ROUTES.finance}/payments/new?direction=out&bill=${id}`} data-guide="finance.bill.pay">Pay</Button>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
