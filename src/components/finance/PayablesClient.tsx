"use client";

import { useState } from "react";
import Tabs from "@/components/ui/Tabs";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { Input, Select } from "@/components/ui/Input";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import { DataList, ErrorLine, FinPending, Pager, STATUS_TONE, day, label, money, today, useLoad } from "./kit";

const TABS = ["bills", "open", "payments"] as const;
const BUCKETS = ["Not due", "1-30", "31-60", "61-90", "Over 90"];

/** Payables (design 9): supplier bills, what is owed by age, and payments made. */
export default function PayablesClient({ currency }: { currency: string }) {
  const [tab, setTab] = useUrlTab(TABS);
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <Tabs value={tab} onChange={setTab} tabs={[
          { id: "bills", label: "Bills", info: FIN_TIPS.bill },
          { id: "open", label: "Owed", info: FIN_TIPS.apAgeing },
          { id: "payments", label: "Payments", info: FIN_TIPS.supplierPayment },
        ]} />
        <div style={{ display: "flex", gap: 8 }}>
          <Button href={`${ROUTES.finance}/payments/new?direction=out`} data-guide="finance.payables.pay">Pay supplier</Button>
          <Button variant="primary" href={ROUTES.supplierBillNew} data-guide="finance.payables.new">New bill</Button>
        </div>
      </div>
      <div style={{ marginTop: 14 }}>
        {tab === "bills" && <Bills currency={currency} />}
        {tab === "open" && <Owed currency={currency} />}
        {tab === "payments" && <Payments currency={currency} />}
      </div>
    </>
  );
}

type BillRow = { id: string; ref: string; kind: string; supplier_name: string; supplier_ref: string | null; bill_date: string; due_date: string | null; status: string; match_status: string; total: number; open_amount: number | null };
function Bills({ currency }: { currency: string }) {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const list = useLoad<{ rows: BillRow[]; total: number; size: number; needsDatabaseUpdate?: boolean }>(`/api/finance/supplier-bills?page=${page}${status ? `&status=${status}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  if (list.data?.needsDatabaseUpdate) return <FinPending />;
  return (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <Input aria-label="Search bills" data-guide="finance.bills.search" placeholder="Search number or supplier invoice" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} style={{ maxWidth: 280 }} />
        <Select aria-label="Status" data-guide="finance.bills.status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} style={{ maxWidth: 160 }}>
          <option value="">All</option><option value="draft">Draft</option><option value="posted">Posted</option><option value="reversed">Reversed</option>
        </Select>
      </div>
      <ErrorLine text={list.error} />
      <DataList rows={list.data?.rows ?? []} rowKey={(r) => r.id} href={(r) => ROUTES.supplierBill(r.id)} empty="No bills yet." cols={[
        { label: "Bill", cell: (r) => <>{r.ref}{r.kind === "credit" && <span style={{ color: c.hint }}> · credit</span>}</> },
        { label: "Supplier", cell: (r) => r.supplier_name },
        { label: "Their no.", cell: (r) => r.supplier_ref ?? "—" },
        { label: "Date", cell: (r) => day(r.bill_date) },
        { label: "Total", right: true, cell: (r) => money(r.total, currency) },
        { label: "Open", right: true, cell: (r) => (r.open_amount === null ? "—" : <span style={{ color: r.open_amount > 0 && (r.due_date ?? "") < today() ? "var(--red)" : undefined }}>{money(r.open_amount, currency, true)}</span>) },
        { label: "Status", cell: (r) => <StatusPill label={r.match_status === "mismatch" && r.status === "draft" ? "Mismatch" : label(r.status)} tone={STATUS_TONE[r.match_status === "mismatch" && r.status === "draft" ? "mismatch" : r.status]} /> },
      ]} />
      <Pager page={page} size={list.data?.size ?? 25} total={list.data?.total ?? 0} onPage={setPage} />
    </>
  );
}

type AgeRow = { party_id: string; name: string; buckets: number[]; total: number };
function Owed({ currency }: { currency: string }) {
  const [asOf, setAsOf] = useState(today());
  const list = useLoad<{ rows: AgeRow[]; totals: number[]; needsDatabaseUpdate?: boolean }>(`/api/finance/open-items?control=ap&as_of=${asOf}`);
  if (list.data?.needsDatabaseUpdate) return <FinPending />;
  const totals = list.data?.totals ?? [];
  return (
    <>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
        <label style={{ fontSize: 12, color: c.hint }}>As of <Input data-guide="finance.payables.as_of" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} style={{ maxWidth: 170 }} /></label>
        {totals.length === 6 && <span style={{ fontSize: 13, color: c.muted }}>Total {money(totals[5], currency)} · overdue <b style={{ color: "var(--red)" }}>{money(totals[1] + totals[2] + totals[3] + totals[4], currency)}</b></span>}
      </div>
      <ErrorLine text={list.error} />
      <DataList rows={list.data?.rows ?? []} rowKey={(r) => r.party_id} href={(r) => `${ROUTES.finance}/payments/new?direction=out&party=${r.party_id}`} empty="Nothing is owed to suppliers." cols={[
        { label: "Supplier", cell: (r) => r.name || "—" },
        ...BUCKETS.map((b, i) => ({ label: b, right: true, cell: (r: AgeRow) => money(r.buckets[i], currency, true) })),
        { label: "Total", right: true, cell: (r) => <b>{money(r.total, currency)}</b> },
      ]} />
    </>
  );
}

type PayRow = { id: string; ref: string; payment_date: string; party_name: string; amount: number; on_account: number; status: string };
function Payments({ currency }: { currency: string }) {
  const [page, setPage] = useState(1);
  const list = useLoad<{ rows: PayRow[]; total: number; size: number; needsDatabaseUpdate?: boolean }>(`/api/finance/payments?direction=out&page=${page}`);
  if (list.data?.needsDatabaseUpdate) return <FinPending />;
  return (
    <>
      <ErrorLine text={list.error} />
      <DataList rows={list.data?.rows ?? []} rowKey={(r) => r.id} href={(r) => ROUTES.financePayment(r.id)} empty="No payments yet." cols={[
        { label: "Payment", cell: (r) => r.ref },
        { label: "Date", cell: (r) => day(r.payment_date) },
        { label: "Supplier", cell: (r) => r.party_name },
        { label: "Amount", right: true, cell: (r) => money(r.amount, currency) },
        { label: "On account", right: true, cell: (r) => money(r.on_account, currency, true) },
        { label: "Status", cell: (r) => <StatusPill label={label(r.status)} tone={STATUS_TONE[r.status]} /> },
      ]} />
      <Pager page={page} size={list.data?.size ?? 25} total={list.data?.total ?? 0} onPage={setPage} />
    </>
  );
}
