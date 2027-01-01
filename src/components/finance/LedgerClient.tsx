"use client";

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
import { SOURCE_LABEL } from "@/lib/finance/sourceLinks";
import { c } from "@/lib/theme";
import { DataList, ErrorLine, FinPending, Pager, STATUS_TONE, day, label, money, send, useLoad, type Json } from "./kit";

const TABS = ["journals", "entries", "accounts", "periods"] as const;

export default function LedgerClient({ currency, controller, admin }: { currency: string; controller: boolean; admin: boolean }) {
  const [tab, setTab] = useUrlTab(TABS);
  return (
    <>
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: "journals", label: "Journals", info: FIN_TIPS.journal },
        { id: "entries", label: "Entries", info: FIN_TIPS.entries },
        { id: "accounts", label: "Chart of accounts" },
        { id: "periods", label: "Periods", info: FIN_TIPS.period },
      ]} />
      <div style={{ marginTop: 14 }}>
        {tab === "journals" && <Journals currency={currency} />}
        {tab === "entries" && <Entries currency={currency} />}
        {tab === "accounts" && <Accounts controller={controller} />}
        {tab === "periods" && <Periods controller={controller} admin={admin} />}
      </div>
    </>
  );
}

type JRow = { id: string; ref: string; journal_date: string; description: string | null; status: string };
function Journals({ currency: _c }: { currency: string }) {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const list = useLoad<{ rows: JRow[]; total: number; size: number; needsDatabaseUpdate?: boolean }>(`/api/finance/journals?page=${page}${status ? `&status=${status}` : ""}`);
  if (list.data?.needsDatabaseUpdate) return <FinPending />;
  return (
    <>
      <div style={{ display: "flex", gap: 8, justifyContent: "space-between", flexWrap: "wrap", marginBottom: 10 }}>
        <Select data-guide="finance.journals.status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} style={{ maxWidth: 200 }}>
          <option value="">Every status</option>
          {["draft", "submitted", "posted", "rejected", "reversed"].map((s) => <option key={s} value={s}>{label(s)}</option>)}
        </Select>
        <Button variant="primary" href={ROUTES.financeJournalNew} data-guide="finance.journals.new">New journal</Button>
      </div>
      <ErrorLine text={list.error} />
      <DataList rows={list.data?.rows ?? []} rowKey={(r) => r.id} href={(r) => ROUTES.financeJournal(r.id)} cols={[
        { label: "Journal", cell: (r) => r.ref },
        { label: "Date", cell: (r) => day(r.journal_date) },
        { label: "Description", cell: (r) => r.description ?? "" },
        { label: "Status", cell: (r) => <StatusPill label={label(r.status)} tone={STATUS_TONE[r.status]} /> },
      ]} />
      <Pager page={page} size={list.data?.size ?? 25} total={list.data?.total ?? 0} onPage={setPage} />
    </>
  );
}

type ERow = { id: string; ref: string; entry_date: string; source_type: string; source_ref: string | null; description: string | null; total: number; reverses_id: string | null; reversed_by_id: string | null };
function Entries({ currency }: { currency: string }) {
  const [page, setPage] = useState(1);
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const list = useLoad<{ rows: ERow[]; total: number; size: number; needsDatabaseUpdate?: boolean }>(`/api/finance/entries?page=${page}${source ? `&source=${source}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  if (list.data?.needsDatabaseUpdate) return <FinPending />;
  return (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <Select data-guide="finance.entries.source" value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }} style={{ maxWidth: 200 }}>
          <option value="">Every source</option>
          {Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Input data-guide="finance.entries.search" placeholder="Search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} style={{ maxWidth: 240 }} />
      </div>
      <ErrorLine text={list.error} />
      <DataList rows={list.data?.rows ?? []} rowKey={(r) => r.id} href={(r) => ROUTES.financeEntry(r.id)} cols={[
        { label: "Entry", cell: (r) => r.ref },
        { label: "Date", cell: (r) => day(r.entry_date) },
        { label: "Source", cell: (r) => `${SOURCE_LABEL[r.source_type] ?? r.source_type}${r.source_ref ? ` ${r.source_ref}` : ""}` },
        { label: "Description", cell: (r) => r.description ?? "" },
        { label: "Amount", right: true, cell: (r) => money(r.total, currency) },
        { label: "", cell: (r) => (r.reverses_id ? "Reversal" : r.reversed_by_id ? "Reversed" : "") },
      ]} />
      <Pager page={page} size={list.data?.size ?? 25} total={list.data?.total ?? 0} onPage={setPage} />
    </>
  );
}

type Acc = { id: string; code: string; name: string; name_ar: string | null; type: string; subtype: string; control: string | null; parent_id: string | null; is_heading: boolean; active: boolean };
const SUBTYPES: Record<string, string[]> = {
  asset: ["current_asset", "fixed_asset"], liability: ["current_liability", "long_term_liability"], equity: ["equity"],
  income: ["revenue", "other_income"], expense: ["cost_of_sales", "operating_expense", "other_expense"],
};
function Accounts({ controller }: { controller: boolean }) {
  const list = useLoad<{ rows: Acc[]; needsDatabaseUpdate?: boolean }>("/api/finance/accounts");
  const [open, setOpen] = useState<Partial<Acc> | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (list.data?.needsDatabaseUpdate) return <FinPending />;
  const rows = list.data?.rows ?? [];
  const save = async () => {
    if (!open) return;
    setBusy(true); setError("");
    const r = open.id ? await send(`/api/finance/accounts/${open.id}`, "PATCH", open) : await send("/api/finance/accounts", "POST", open);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOpen(null); list.reload();
  };
  return (
    <>
      {controller && <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}><Button variant="primary" data-guide="finance.accounts.new" onClick={() => setOpen({ type: "expense", subtype: "operating_expense", active: true })}>New account</Button></div>}
      <ErrorLine text={list.error} />
      <DataList rows={rows} rowKey={(r) => r.id} onOpen={(r) => setOpen(r)} cols={[
        { label: "Code", cell: (r) => <span style={{ paddingLeft: r.parent_id ? 14 : 0, fontWeight: r.is_heading ? 700 : 400 }}>{r.code}</span> },
        { label: "Name", cell: (r) => <Link href={ROUTES.financeAccount(r.id)} style={{ color: "inherit" }}>{r.name}</Link> },
        { label: "Type", cell: (r) => label(r.subtype) },
        { label: "Control", cell: (r) => (r.control ? r.control.toUpperCase() : "") },
        { label: "Active", cell: (r) => (r.active ? "Yes" : "No") },
      ]} />
      {open && (
        <SidePanel title={open.id ? `${open.code} ${open.name}` : "New account"} onClose={() => setOpen(null)} footer={controller ? <Button variant="primary" loading={busy} onClick={save} data-guide="finance.account.save">Save</Button> : undefined}>
          <div style={{ display: "grid", gap: 10 }}>
            <Field label="Code"><Input data-guide="finance.account.code" value={open.code ?? ""} onChange={(e) => setOpen({ ...open, code: e.target.value.toUpperCase() })} disabled={!controller} /></Field>
            <Field label="Name"><Input data-guide="finance.account.name" value={open.name ?? ""} onChange={(e) => setOpen({ ...open, name: e.target.value })} disabled={!controller} /></Field>
            <Field label="Name in Arabic"><Input data-guide="finance.account.name_ar" dir="rtl" value={open.name_ar ?? ""} onChange={(e) => setOpen({ ...open, name_ar: e.target.value })} disabled={!controller} /></Field>
            <Field label="Type">
              <Select data-guide="finance.account.type" value={open.type} onChange={(e) => setOpen({ ...open, type: e.target.value, subtype: SUBTYPES[e.target.value][0] })} disabled={!controller}>
                {Object.keys(SUBTYPES).map((t) => <option key={t} value={t}>{label(t)}</option>)}
              </Select>
            </Field>
            <Field label="Group">
              <Select data-guide="finance.account.subtype" value={open.subtype} onChange={(e) => setOpen({ ...open, subtype: e.target.value })} disabled={!controller}>
                {(SUBTYPES[open.type ?? "expense"] ?? []).map((t) => <option key={t} value={t}>{label(t)}</option>)}
              </Select>
            </Field>
            <Field label="Parent heading">
              <Select data-guide="finance.account.parent" value={open.parent_id ?? ""} onChange={(e) => setOpen({ ...open, parent_id: e.target.value || null })} disabled={!controller}>
                <option value="">None</option>
                {rows.filter((r) => r.is_heading && r.id !== open.id).map((r) => <option key={r.id} value={r.id}>{r.code} {r.name}</option>)}
              </Select>
            </Field>
            <label style={{ fontSize: 13, display: "flex", gap: 8 }}><input data-guide="finance.account.heading" type="checkbox" checked={!!open.is_heading} onChange={(e) => setOpen({ ...open, is_heading: e.target.checked })} disabled={!controller} />Heading (takes no postings)</label>
            <label style={{ fontSize: 13, display: "flex", gap: 8 }}><input data-guide="finance.account.active" type="checkbox" checked={open.active !== false} onChange={(e) => setOpen({ ...open, active: e.target.checked })} disabled={!controller} />Active</label>
            {open.id && <Link href={ROUTES.financeAccount(open.id)} style={{ color: c.accent, fontSize: 13 }}>Open the account</Link>}
            <ErrorLine text={error} />
          </div>
        </SidePanel>
      )}
    </>
  );
}

type Period = { id: string; year_id: string; name: string; start_date: string; end_date: string; status: string };
function Periods({ controller, admin }: { controller: boolean; admin: boolean }) {
  const list = useLoad<{ years: { id: string; name: string }[]; rows: Period[]; needsDatabaseUpdate?: boolean }>("/api/finance/periods");
  const [error, setError] = useState("");
  const [closing, setClosing] = useState<{ period: Period; items: CloseItem[] } | null>(null);
  if (list.data?.needsDatabaseUpdate) return <FinPending />;
  const act = async (p: Period, status: string) => {
    setError("");
    const r = await send(`/api/finance/periods/${p.id}`, "PATCH", { status });
    if (!r.ok) setError(r.error); else { setClosing(null); list.reload(); }
  };
  const check = async (p: Period) => {
    setError("");
    const r = await fetch(`/api/finance/periods/${p.id}`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) setError(j.error ?? "Could not check the month"); else setClosing({ period: p, items: j.items ?? [] });
  };
  const addYear = async () => { const r = await send("/api/finance/fiscal-years", "POST"); if (!r.ok) setError(r.error); else list.reload(); };
  return (
    <>
      <ErrorLine text={error || list.error} />
      {closing && (
        <div data-guide="finance.period.checklist" style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 12, marginBottom: 14, background: "var(--panel)" }}>
          <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8 }}>Close {closing.period.name}</div>
          {closing.items.map((i) => (
            <div key={i.key} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "5px 0", borderTop: "1px solid var(--line)" }}>
              <Link href={i.href} style={{ color: i.count && i.blocking ? "var(--err-ink)" : "inherit" }}>{i.label}</Link>
              <span style={{ fontWeight: 700, color: i.count === 0 ? "var(--greenink)" : i.blocking ? "var(--err-ink)" : "var(--ink)" }}>{i.count === 0 ? "✓" : i.count}</span>
            </div>
          ))}
          {closing.items.some((i) => i.blocking && i.count > 0) && <div style={{ fontSize: 12.5, color: "var(--err-ink)", margin: "6px 0" }}>Post or fix the waiting documents first.</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <Button size="sm" variant="primary" data-guide="finance.period.close_confirm" disabled={closing.items.some((i) => i.blocking && i.count > 0)} onClick={() => act(closing.period, "closed")}>Close the month</Button>
            <Button size="sm" data-guide="finance.period.close_cancel" onClick={() => setClosing(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {(list.data?.years ?? []).map((y) => (
        <div key={y.id} style={{ marginBottom: 16 }}>
          <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 6 }}>{y.name}</div>
          <DataList<Period> rows={(list.data?.rows ?? []).filter((p) => p.year_id === y.id)} rowKey={(r) => r.id} cols={[
            { label: "Period", cell: (r) => r.name },
            { label: "Status", cell: (r) => <StatusPill label={label(r.status)} tone={STATUS_TONE[r.status]} /> },
            { label: "", right: true, cell: (r) => !controller ? null
              : r.status === "open" ? <Button size="sm" data-guide="finance.period.close" onClick={() => check(r)}>Close</Button>
              : r.status === "closed" ? <span style={{ display: "inline-flex", gap: 6 }}><Button size="sm" data-guide="finance.period.reopen" onClick={() => act(r, "open")}>Reopen</Button><Button size="sm" data-guide="finance.period.lock" onClick={() => act(r, "locked")}>Lock</Button></span>
              : admin ? <Button size="sm" data-guide="finance.period.unlock" onClick={() => act(r, "closed")}>Unlock</Button> : null },
          ]} />
        </div>
      ))}
      {controller && <Button data-guide="finance.period.new_year" onClick={addYear}>Add next year</Button>}
    </>
  );
}

type CloseItem = { key: string; label: string; count: number; blocking: boolean; href: string };

export type { Json };
