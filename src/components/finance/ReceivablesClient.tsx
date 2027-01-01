"use client";

import Reminders from "./Reminders";
import { useState } from "react";
import Link from "next/link";
import Tabs from "@/components/ui/Tabs";
import Button from "@/components/ui/Button";
import SidePanel from "@/components/ui/SidePanel";
import Field from "@/components/ui/Field";
import StatusPill from "@/components/ui/StatusPill";
import { Input, Select } from "@/components/ui/Input";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import { DataList, ErrorLine, FinPending, Pager, STATUS_TONE, day, label, money, send, today, useLoad } from "./kit";

const TABS = ["open", "receipts", "reminders"] as const;
const BUCKETS = ["Not due", "1-30", "31-60", "61-90", "Over 90"];

export default function ReceivablesClient({ currency, controller }: { currency: string; controller: boolean }) {
  const [tab, setTab] = useUrlTab(TABS);
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <Tabs value={tab} onChange={setTab} tabs={[
          { id: "open", label: "Open items", info: FIN_TIPS.ageing },
          { id: "receipts", label: "Receipts", info: FIN_TIPS.receipt },
          { id: "reminders", label: "Reminders", info: FIN_TIPS.reminders },
        ]} />
        <Button variant="primary" href={`${ROUTES.finance}/payments/new`} data-guide="finance.receivables.record">Record receipt</Button>
      </div>
      <div style={{ marginTop: 14 }}>
        {tab === "open" && <OpenItems currency={currency} controller={controller} />}
        {tab === "receipts" && <Receipts currency={currency} />}
        {tab === "reminders" && <Reminders currency={currency} />}
      </div>
    </>
  );
}

type AgeRow = { party_id: string; name: string; buckets: number[]; total: number; overdue: number };
function OpenItems({ currency, controller }: { currency: string; controller: boolean }) {
  const [asOf, setAsOf] = useState(today());
  const [open, setOpen] = useState<AgeRow | null>(null);
  const list = useLoad<{ rows: AgeRow[]; totals: number[]; needsDatabaseUpdate?: boolean }>(`/api/finance/open-items?as_of=${asOf}`);
  if (list.data?.needsDatabaseUpdate) return <FinPending />;
  const totals = list.data?.totals ?? [];
  return (
    <>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
        <label style={{ fontSize: 12, color: c.hint }}>As of <Input data-guide="finance.receivables.as_of" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} style={{ maxWidth: 170 }} /></label>
        {totals.length === 6 && <span style={{ fontSize: 13, color: c.muted }}>Total {money(totals[5], currency)} · overdue <b style={{ color: "var(--red)" }}>{money(totals[1] + totals[2] + totals[3] + totals[4], currency)}</b></span>}
      </div>
      <ErrorLine text={list.error} />
      <DataList rows={list.data?.rows ?? []} rowKey={(r) => r.party_id} onOpen={setOpen} empty="Nothing is owed." cols={[
        { label: "Customer", cell: (r) => r.name || "—" },
        ...BUCKETS.map((b, i) => ({ label: b, right: true, cell: (r: AgeRow) => money(r.buckets[i], currency, true) })),
        { label: "Total", right: true, cell: (r) => <b>{money(r.total, currency)}</b> },
      ]} />
      {open && <CustomerPanel row={open} currency={currency} controller={controller} onClose={() => { setOpen(null); list.reload(); }} />}
    </>
  );
}

type Item = { id: string; doc_type: string; doc_id: string | null; doc_ref: string; doc_date: string; due_date: string; amount: number; open_amount: number; status: string };
function CustomerPanel({ row, currency, controller: _controller, onClose }: { row: AgeRow; currency: string; controller: boolean; onClose: () => void }) {
  const items = useLoad<{ rows: Item[] }>(`/api/finance/open-items?party_id=${row.party_id}`);
  const rows = items.data?.rows ?? [];
  const owed = rows.filter((i) => Number(i.open_amount) > 0);
  const credits = rows.filter((i) => Number(i.open_amount) < 0);
  const [debit, setDebit] = useState("");
  const [credit, setCredit] = useState("");
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const d = owed.find((i) => i.id === debit);
  const cr = credits.find((i) => i.id === credit);
  const max = d && cr ? Math.min(Number(d.open_amount), -Number(cr.open_amount)) : 0;
  async function allocate() {
    setBusy(true); setErr("");
    const r = await send("/api/finance/allocations", "POST", { debit_item_id: debit, credit_item_id: credit, amount: Number(amount) || max });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setDebit(""); setCredit(""); setAmount(""); items.reload();
  }
  const docHref = (i: Item) => (i.doc_id && ["invoice", "credit_note", "debit_note"].includes(i.doc_type) ? ROUTES.invoice(i.doc_id) : i.doc_id && i.doc_type === "payment" ? ROUTES.financePayment(i.doc_id) : null);
  return (
    <SidePanel title={row.name || "Customer"} subtitle={`Owes ${money(row.total, currency)}`} onClose={onClose} footer={
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button href={`/api/finance/statements/${row.party_id}`} target="_blank" data-guide="finance.receivables.panel.statement">Statement</Button>
        <Button variant="primary" href={`${ROUTES.finance}/payments/new?party=${row.party_id}`} data-guide="finance.receivables.panel.record">Record receipt</Button>
      </div>
    }>
      <ErrorLine text={items.error} />
      <div style={{ display: "grid", gap: 6 }}>
        {rows.map((i) => {
          const href = docHref(i);
          return (
            <div key={i.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <span>
                {href ? <Link href={href} style={{ color: c.accent, fontWeight: 600 }}>{i.doc_ref}</Link> : <b>{i.doc_ref}</b>}
                <span style={{ color: c.hint }}> · {label(i.doc_type)} · due {day(i.due_date)}</span>
              </span>
              <span style={{ color: Number(i.open_amount) < 0 ? "var(--teal)" : i.due_date < today() ? "var(--red)" : undefined, whiteSpace: "nowrap" }}>{money(i.open_amount, currency)}</span>
            </div>
          );
        })}
        {rows.length === 0 && !items.loading && <div style={{ fontSize: 13, color: c.muted }}>Nothing open.</div>}
      </div>
      {owed.length > 0 && credits.length > 0 && (
        <div style={{ marginTop: 16, display: "grid", gap: 8 }}>
          <Field label="Allocate" info={FIN_TIPS.allocate}>
            <Select data-guide="finance.receivables.allocate.debit" value={debit} onChange={(e) => setDebit(e.target.value)}>
              <option value="">Owed…</option>
              {owed.map((i) => <option key={i.id} value={i.id}>{i.doc_ref} · {money(i.open_amount, currency)}</option>)}
            </Select>
          </Field>
          <Select aria-label="Paid or credited" data-guide="finance.receivables.allocate.credit" value={credit} onChange={(e) => setCredit(e.target.value)}>
            <option value="">Paid or credited…</option>
            {credits.map((i) => <option key={i.id} value={i.id}>{i.doc_ref} · {money(-i.open_amount, currency)}</option>)}
          </Select>
          <Input aria-label="Amount" data-guide="finance.receivables.allocate.amount" inputMode="decimal" placeholder={max ? String(max) : "Amount"} value={amount} onChange={(e) => setAmount(e.target.value)} />
          <ErrorLine text={err} />
          <Button onClick={allocate} disabled={!debit || !credit || busy} data-guide="finance.receivables.allocate.go">Allocate</Button>
        </div>
      )}
    </SidePanel>
  );
}

type PayRow = { id: string; ref: string; payment_date: string; party_name: string; amount: number; on_account: number; status: string; reference: string | null };
function Receipts({ currency }: { currency: string }) {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const list = useLoad<{ rows: PayRow[]; total: number; size: number; needsDatabaseUpdate?: boolean }>(`/api/finance/payments?direction=in&page=${page}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  if (list.data?.needsDatabaseUpdate) return <FinPending />;
  return (
    <>
      <Input aria-label="Search receipts" data-guide="finance.receipts.search" placeholder="Search number or reference" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} style={{ maxWidth: 280, marginBottom: 10 }} />
      <ErrorLine text={list.error} />
      <DataList rows={list.data?.rows ?? []} rowKey={(r) => r.id} href={(r) => ROUTES.financePayment(r.id)} empty="No receipts yet." cols={[
        { label: "Receipt", cell: (r) => r.ref },
        { label: "Date", cell: (r) => day(r.payment_date) },
        { label: "Customer", cell: (r) => r.party_name },
        { label: "Amount", right: true, cell: (r) => money(r.amount, currency) },
        { label: "On account", right: true, cell: (r) => money(r.on_account, currency, true) },
        { label: "Status", cell: (r) => <StatusPill label={label(r.status)} tone={STATUS_TONE[r.status]} /> },
      ]} />
      <Pager page={page} size={list.data?.size ?? 25} total={list.data?.total ?? 0} onPage={setPage} />
    </>
  );
}
