"use client";

import { useState } from "react";
import Link from "next/link";
import Tabs from "@/components/ui/Tabs";
import { Select } from "@/components/ui/Input";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import GlDetail from "./GlDetail";
import { CsvButton, DataList, ErrorLine, RangeBar, money, monthStart, today, useLoad } from "./kit";

const REPORTS = [
  { id: "trial-balance", label: "Trial balance", info: FIN_TIPS.trialBalance },
  { id: "gl", label: "General ledger", info: FIN_TIPS.gl },
];

type Tb = { rows: { account_id: string; code: string; name: string; opening: number; debit: number; credit: number; closing: number }[] };

export default function FinanceReports({ currency }: { currency: string }) {
  const tabs = REPORTS;
  const [tab, setTab] = useUrlTab(tabs.map((t) => t.id));
  return (
    <>
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      <div style={{ marginTop: 14 }}>
        {tab === "trial-balance" && <TrialBalance currency={currency} />}
        {tab === "gl" && <GlPicker currency={currency} />}
      </div>
    </>
  );
}

function TrialBalance({ currency }: { currency: string }) {
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const qs = `from=${from}&to=${to}`;
  const tb = useLoad<Tb>(`/api/finance/reports/trial-balance?${qs}`);
  const rows = tb.data?.rows ?? [];
  const tot = rows.reduce((s, r) => ({ opening: s.opening + r.opening, debit: s.debit + r.debit, credit: s.credit + r.credit, closing: s.closing + r.closing }), { opening: 0, debit: 0, credit: 0, closing: 0 });
  const gl = (id: string) => `${ROUTES.financeAccount(id)}?from=${from}&to=${to}`;
  return (
    <>
      <RangeBar from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }}><CsvButton href={`/api/finance/reports/trial-balance?${qs}&format=csv`} /></RangeBar>
      <ErrorLine text={tb.error} />
      <DataList rows={rows} rowKey={(r) => r.account_id} href={(r) => gl(r.account_id)} cols={[
        { label: "Code", cell: (r) => r.code },
        { label: "Account", cell: (r) => <Link href={gl(r.account_id)} style={{ color: "inherit" }}>{r.name}</Link> },
        { label: "Opening", right: true, cell: (r) => money(r.opening, currency) },
        { label: "Debit", right: true, cell: (r) => money(r.debit, currency) },
        { label: "Credit", right: true, cell: (r) => money(r.credit, currency) },
        { label: "Closing", right: true, cell: (r) => money(r.closing, currency) },
      ]} />
      {rows.length > 0 && (
        <div style={{ display: "flex", gap: 18, justifyContent: "flex-end", fontSize: 13, fontWeight: 700, marginTop: 8, flexWrap: "wrap" }}>
          <span>Debit {money(tot.debit, currency)}</span><span>Credit {money(tot.credit, currency)}</span>
          <span style={{ color: Math.abs(tot.debit - tot.credit) > 0.0005 ? "var(--err-ink)" : c.muted }}>Difference {money(tot.debit - tot.credit, currency)}</span>
        </div>
      )}
    </>
  );
}

function GlPicker({ currency }: { currency: string }) {
  const accs = useLoad<{ rows: { id: string; code: string; name: string; is_heading: boolean }[] }>("/api/finance/accounts");
  const [account, setAccount] = useState("");
  return (
    <>
      <Select data-guide="finance.gl.account" value={account} onChange={(e) => setAccount(e.target.value)} style={{ maxWidth: 360, marginBottom: 10 }}>
        <option value="">Choose an account</option>
        {(accs.data?.rows ?? []).filter((a) => !a.is_heading).map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
      </Select>
      {account && <GlDetail key={account} accountId={account} currency={currency} from={monthStart()} to={today()} />}
    </>
  );
}
