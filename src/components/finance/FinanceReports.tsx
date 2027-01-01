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
import VatReturn from "./VatReturn";
import { CsvButton, DataList, ErrorLine, RangeBar, money, monthStart, today, useLoad } from "./kit";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";

const REPORTS = [
  { id: "trial-balance", label: "Trial balance", info: FIN_TIPS.trialBalance },
  { id: "pnl", label: "Profit and loss", info: FIN_TIPS.pnl },
  { id: "balance-sheet", label: "Balance sheet", info: FIN_TIPS.balanceSheet },
  { id: "gl", label: "General ledger", info: FIN_TIPS.gl },
  { id: "ar-ageing", label: "Receivables ageing", info: FIN_TIPS.arAgeing },
  { id: "ap-ageing", label: "Payables ageing", info: FIN_TIPS.apAgeing },
  { id: "grni", label: "Not invoiced", info: FIN_TIPS.grni },
  { id: "vat", label: "VAT return", info: FIN_TIPS.vatReturn },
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
        {tab === "pnl" && <Statement kind="pnl" currency={currency} />}
        {tab === "balance-sheet" && <Statement kind="balance-sheet" currency={currency} />}
        {tab === "gl" && <GlPicker currency={currency} />}
        {tab === "ar-ageing" && <ArAgeing currency={currency} />}
        {tab === "ap-ageing" && <ArAgeing currency={currency} payables />}
        {tab === "grni" && <Grni currency={currency} />}
        {tab === "vat" && <VatReturn currency={currency} />}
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
      <RangeBar from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }}><CsvButton href={`/api/finance/reports/trial-balance?${qs}&format=csv`} /><PdfButton href={`/api/finance/reports/trial-balance?${qs}&format=pdf`} /></RangeBar>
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

const PdfButton = ({ href }: { href: string }) => <Button size="sm" href={href} target="_blank" data-guide="finance.export.pdf">PDF</Button>;

type SRow = { account_id: string; code: string; name: string; amount: number; compare?: number };
type Section = { key: string; label: string; rows: SRow[]; total: number; compare?: number };
type StatementData = {
  from: string; to: string; prior: { from: string; to: string } | null; sections: Section[];
  grossProfit?: number; netProfit?: number; compareGross?: number; compareNet?: number;
  assets?: number; liabilitiesAndEquity?: number; difference?: number; compareAssets?: number; compareLiabilitiesAndEquity?: number;
};

function Statement({ kind, currency }: { kind: "pnl" | "balance-sheet"; currency: string }) {
  const isPnl = kind === "pnl";
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [compare, setCompare] = useState(false);
  const [project, setProject] = useState("");
  // Project profit (design F5): the P&L filtered by the project dimension. The list comes from Contract projects and is not
  // offered when that module is off or the person cannot open it.
  const projects = useLoad<{ rows?: { id: string; ref: string; name: string }[] }>(isPnl ? "/api/contract-projects?page_size=200&sort=ref" : null);
  const qs = `${isPnl ? `from=${from}&` : ""}to=${to}${compare ? "&compare=1" : ""}${isPnl && project ? `&project=${project}` : ""}`;
  const st = useLoad<StatementData>(`/api/finance/reports/${kind}?${qs}`);
  const d = st.data;
  const glFrom = d?.from ?? from;
  const gl = (id: string) => `${ROUTES.financeAccount(id)}?from=${glFrom}&to=${to}`;
  const cols = compare ? "minmax(0,1fr) 120px 120px" : "minmax(0,1fr) 130px";
  const line = (key: string, name: React.ReactNode, a: number | null, cmp: number | undefined, strong = false, href?: string) => (
    <div key={key} style={{ display: "grid", gridTemplateColumns: cols, gap: 8, padding: "7px 10px", borderTop: "1px solid var(--line)", fontWeight: strong ? 700 : 400, fontSize: 13 }}>
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{href ? <Link href={href} style={{ color: "inherit" }}>{name}</Link> : name}</span>
      <span style={{ textAlign: "right" }}>{a === null ? "" : money(a, currency)}</span>
      {compare && <span style={{ textAlign: "right", color: c.muted }}>{a === null ? "" : money(cmpOr0(cmp), currency)}</span>}
    </div>
  );
  const totals: [string, number | undefined, number | undefined][] = isPnl
    ? [["Gross profit", d?.grossProfit, d?.compareGross], ["Net profit", d?.netProfit, d?.compareNet]]
    : [["Total assets", d?.assets, d?.compareAssets], ["Total liabilities and equity", d?.liabilitiesAndEquity, d?.compareLiabilitiesAndEquity]];
  const dateBar = isPnl
    ? <RangeBar from={from} to={to} onChange={(a, b) => { setFrom(a); setTo(b); }}>{null}</RangeBar>
    : null;
  return (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        {dateBar}
        {isPnl && (projects.data?.rows ?? []).length > 0 && (
          <Select aria-label="Project" data-guide="finance.pnl.project" value={project} onChange={(e) => setProject(e.target.value)} style={{ maxWidth: 240 }}>
            <option value="">All projects</option>
            {(projects.data?.rows ?? []).map((p) => <option key={p.id} value={p.id}>{p.ref} {p.name}</option>)}
          </Select>
        )}
        {!isPnl && (
          <label style={{ fontSize: 12, color: c.hint }}>At <input data-guide="finance.bs.date" type="date" value={to} onChange={(e) => setTo(e.target.value)}
            style={{ height: 34, border: "1px solid var(--line)", borderRadius: 8, padding: "0 8px", background: "var(--panel)", color: "var(--ink)", fontSize: 13 }} /></label>
        )}
        <label style={{ fontSize: 13, display: "inline-flex", gap: 6, alignItems: "center", minHeight: 44 }}>
          <input data-guide={`finance.${kind}.compare`} type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> Compare with last year
          <InfoTip label="Compare with last year">{FIN_TIPS.compare}</InfoTip>
        </label>
        <CsvButton href={`/api/finance/reports/${kind}?${qs}&format=csv`} />
        <PdfButton href={`/api/finance/reports/${kind}?${qs}&format=pdf`} />
      </div>
      <ErrorLine text={st.error} />
      {d && (
        <div style={{ border: "1px solid var(--line)", borderRadius: 10, overflow: "hidden", background: "var(--panel)" }}>
          {compare && d.prior && line("head", <span style={{ color: c.hint, fontSize: 12 }}>Account</span>, null, undefined)}
          {d.sections.length === 0 && <div style={{ padding: 14, fontSize: 13, color: c.muted }}>Nothing posted for these dates.</div>}
          {d.sections.map((s) => (
            <div key={s.key}>
              <div style={{ padding: "9px 10px 4px", fontSize: 12, fontWeight: 700, color: c.hint, textTransform: "uppercase", letterSpacing: 0.3 }}>{s.label}</div>
              {s.rows.map((r) => line(r.account_id, r.code ? `${r.code} ${r.name}` : r.name, r.amount, r.compare, false, r.code ? gl(r.account_id) : undefined))}
              {line(`${s.key}-t`, `Total ${s.label.toLowerCase()}`, s.total, s.compare, true)}
            </div>
          ))}
          {totals.map(([l, a, cmp]) => line(l, l, a ?? 0, cmp, true))}
          {!isPnl && Math.abs(d.difference ?? 0) > 0.0005 && (
            <div style={{ padding: "8px 10px", color: "var(--err-ink)", fontSize: 13, fontWeight: 700 }}>Difference {money(d.difference ?? 0, currency)}</div>
          )}
        </div>
      )}
    </>
  );
}

const cmpOr0 = (v: number | undefined) => v ?? 0;

type Ageing = { as_of: string; rows: { party_id: string; name: string; buckets: number[]; total: number }[]; totals: number[] };
const BUCKETS = ["Not due", "1-30", "31-60", "61-90", "Over 90"];

function ArAgeing({ currency, payables }: { currency: string; payables?: boolean }) {
  const [asOf, setAsOf] = useState(today());
  const report = payables ? "ap-ageing" : "ar-ageing";
  const r = useLoad<Ageing>(`/api/finance/reports/${report}?as_of=${asOf}`);
  const rows = r.data?.rows ?? [];
  return (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <label style={{ fontSize: 12, color: c.hint }}>At <input data-guide="finance.ageing.date" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)}
          style={{ height: 34, border: "1px solid var(--line)", borderRadius: 8, padding: "0 8px", background: "var(--panel)", color: "var(--ink)", fontSize: 13 }} /></label>
        <CsvButton href={`/api/finance/reports/${report}?as_of=${asOf}&format=csv`} />
        <PdfButton href={`/api/finance/reports/${report}?as_of=${asOf}&format=pdf`} />
      </div>
      <ErrorLine text={r.error} />
      <DataList rows={rows} rowKey={(x) => x.party_id} href={(x) => (payables ? ROUTES.supplier(x.party_id) : `${ROUTES.account(x.party_id)}?tab=invoices`)} cols={[
        { label: payables ? "Supplier" : "Customer", cell: (x) => x.name },
        ...BUCKETS.map((b, i) => ({ label: b, right: true, cell: (x: Ageing["rows"][number]) => money(x.buckets[i] ?? 0, currency) })),
        { label: "Total", right: true, cell: (x) => money(x.total, currency) },
      ]} />
    </>
  );
}

type GrniData = { rows: { purchase_order_line_id: string; po_id: string; po_ref: string; supplier_name: string; description: string; received: number; billed: number; open: number }[]; total: number; ledger: number };

function Grni({ currency }: { currency: string }) {
  const r = useLoad<GrniData>("/api/finance/reports/grni");
  const d = r.data;
  const off = d ? Math.abs(d.total - d.ledger) > 0.005 : false;
  return (
    <>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center", marginBottom: 12, fontSize: 13 }}>
        {d && <span>Not invoiced <b>{money(d.total, currency)}</b></span>}
        {d && <span style={{ color: off ? "var(--err-ink)" : c.muted }}>Account {money(d.ledger, currency)}</span>}
        <span style={{ flex: 1 }} />
        <CsvButton href="/api/finance/reports/grni?format=csv" />
        <PdfButton href="/api/finance/reports/grni?format=pdf" />
      </div>
      <ErrorLine text={r.error} />
      <DataList rows={d?.rows ?? []} rowKey={(x) => x.purchase_order_line_id} href={(x) => ROUTES.purchaseOrder(x.po_id)} empty="Every receipt is billed." cols={[
        { label: "Order", cell: (x) => x.po_ref },
        { label: "Supplier", cell: (x) => x.supplier_name },
        { label: "Line", cell: (x) => x.description },
        { label: "Received", right: true, cell: (x) => money(x.received, currency) },
        { label: "Billed", right: true, cell: (x) => money(x.billed, currency) },
        { label: "Not invoiced", right: true, cell: (x) => <b>{money(x.open, currency)}</b> },
      ]} />
    </>
  );
}
