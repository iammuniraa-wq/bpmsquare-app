"use client";

import { useState } from "react";
import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import { SOURCE_LABEL } from "@/lib/finance/sourceLinks";
import { CsvButton, DataList, ErrorLine, Pager, RangeBar, day, money, useLoad } from "./kit";

type Gl = { opening: number; rows: { id: string; entry_id: string; entry_ref: string; entry_date: string; source_type: string; source_ref: string | null; description: string | null; debit: number; credit: number; balance: number }[]; total: number; account: { code: string; name: string } };

/** The GL detail of one account: every posted line with the running balance. Each line opens its entry. */
export default function GlDetail({ accountId, currency, from: f0, to: t0 }: { accountId: string; currency: string; from: string; to: string }) {
  const [from, setFrom] = useState(f0);
  const [to, setTo] = useState(t0);
  const [page, setPage] = useState(1);
  const qs = `account=${accountId}&from=${from}&to=${to}`;
  const gl = useLoad<Gl>(`/api/finance/reports/gl?${qs}&page=${page}`);
  return (
    <>
      <RangeBar from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); setPage(1); }}><CsvButton href={`/api/finance/reports/gl?${qs}&format=csv`} /></RangeBar>
      <ErrorLine text={gl.error} />
      {gl.data && <div style={{ fontSize: 13, marginBottom: 8 }}>Opening balance <b>{money(gl.data.opening, currency)}</b></div>}
      <DataList rows={gl.data?.rows ?? []} rowKey={(r) => r.id} cols={[
        { label: "Date", cell: (r) => <Link href={ROUTES.financeEntry(r.entry_id)} style={{ color: "inherit" }}>{day(r.entry_date)}</Link> },
        { label: "Entry", cell: (r) => <Link href={ROUTES.financeEntry(r.entry_id)} style={{ color: "var(--blueink)" }}>{r.entry_ref}</Link> },
        { label: "Source", cell: (r) => `${SOURCE_LABEL[r.source_type] ?? r.source_type}${r.source_ref ? ` ${r.source_ref}` : ""}` },
        { label: "Description", cell: (r) => r.description ?? "" },
        { label: "Debit", right: true, cell: (r) => money(r.debit, currency, true) },
        { label: "Credit", right: true, cell: (r) => money(r.credit, currency, true) },
        { label: "Balance", right: true, cell: (r) => money(r.balance, currency) },
      ]} />
      <Pager page={page} size={100} total={gl.data?.total ?? 0} onPage={setPage} />
    </>
  );
}
