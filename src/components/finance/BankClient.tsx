"use client";

import { useEffect, useMemo, useState } from "react";
import Tabs from "@/components/ui/Tabs";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import { CheckOpt } from "@/components/ui/Opt";
import { Input, Select } from "@/components/ui/Input";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { FIN_TIPS } from "@/lib/finance/tips";
import { parseDelimited } from "@/lib/import/parse";
import type { ImportMap } from "@/lib/finance/bank/parse";
import { c } from "@/lib/theme";
import { DataList, ErrorLine, FinPending, Figure, Pager, day, money, send, today, useLoad } from "./kit";

const TABS = ["reconcile", "import", "rates"] as const;
type Book = { id: string; entry_date: string; amount: number; ref: string | null; source_ref: string | null; description: string | null };
type Line = { id: string; line_date: string; description: string | null; reference: string | null; amount: number; balance: number | null; status: string; suggestions: string[] };
type View = {
  account: { id: string; name: string; currency: string; import_map: ImportMap | null };
  lines: Line[]; book: Book[];
  statements: { id: string; file_name: string | null; from_date: string | null; to_date: string | null; lines_added: number; lines_skipped: number; created_at: string }[];
  figures: { statementBalance: number | null; bookBalance: number; openStatement: number; openBook: number; difference: number | null };
};
type Resp = { accounts: { id: string; name: string; currency: string }[]; view: View | null; needsDatabaseUpdate?: boolean };

/** Bank (design 10): import a statement, pair its lines with the books, and keep exchange rates. Matching never posts. */
export default function BankClient({ currency }: { currency: string }) {
  const [tab, setTab] = useUrlTab(TABS);
  const [acc, setAcc] = useState("");
  const [status, setStatus] = useState("open");
  const [notice, setNotice] = useState("");
  const r = useLoad<Resp>(tab === "rates" ? null : `/api/finance/bank-statements?status=${status}${acc ? `&bank_account_id=${acc}` : ""}`);
  const view = r.data?.view ?? null;
  if (r.data?.needsDatabaseUpdate) return <FinPending />;
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <Tabs value={tab} onChange={setTab} tabs={[
          { id: "reconcile", label: "Reconcile", info: FIN_TIPS.reconcile },
          { id: "import", label: "Import statement" },
          { id: "rates", label: "Exchange rates", info: FIN_TIPS.exchangeRate },
        ]} />
        {tab !== "rates" && (r.data?.accounts.length ?? 0) > 1 && (
          <Select aria-label="Bank account" data-guide="finance.bank.account" value={view?.account.id ?? ""} onChange={(e) => setAcc(e.target.value)} style={{ maxWidth: 240 }}>
            {r.data!.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        )}
      </div>
      <div style={{ marginTop: 14 }}>
        <ErrorLine text={r.error} />
        {tab !== "rates" && r.data && !view && <div style={{ fontSize: 13, color: c.muted, padding: 12 }}>Add a bank account in Settings &gt; Finance first.</div>}
        {tab === "reconcile" && notice && <div role="status" data-guide="finance.bank.imported" style={{ fontSize: 13, color: "var(--greenink)", margin: "0 0 10px" }}>{notice}</div>}
        {tab === "reconcile" && view && <Reconcile view={view} status={status} setStatus={setStatus} reload={() => { setNotice(""); r.reload(); }} />}
        {tab === "import" && view && <ImportStatement view={view} onDone={(msg) => { setNotice(msg); r.reload(); setTab("reconcile"); }} />}
        {tab === "rates" && <Rates base={currency} />}
      </div>
    </>
  );
}

function Reconcile({ view, status, setStatus, reload }: { view: View; status: string; setStatus: (s: string) => void; reload: () => void }) {
  const cur = view.account.currency;
  const f = view.figures;
  const book = useMemo(() => new Map(view.book.map((b) => [b.id, b])), [view.book]);
  const [pick, setPick] = useState<Line | null>(null);
  const [err, setErr] = useState("");
  async function act(line: Line, action: string, ids?: string[]) {
    setErr("");
    const res = await send(`/api/finance/bank-statements/lines/${line.id}/${action}`, "POST", ids ? { entry_line_ids: ids } : {});
    if (!res.ok) setErr(res.error); else { setPick(null); reload(); }
  }
  return (
    <>
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 14 }}>
        <Figure label="Statement balance" value={f.statementBalance === null ? "—" : money(f.statementBalance, cur)} />
        <Figure label="Book balance" value={money(f.bookBalance, cur)} />
        <Figure label="Difference" value={f.difference === null ? "—" : money(f.difference, cur)} tone={f.difference ? "bad" : f.difference === 0 ? "good" : undefined} />
        <Figure label="To match" value={`${f.openStatement} · ${f.openBook} in books`} />
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        <Select aria-label="Show" data-guide="finance.bank.status" value={status} onChange={(e) => setStatus(e.target.value)} style={{ maxWidth: 180 }}>
          <option value="open">To match</option><option value="matched">Matched</option><option value="ignored">Set aside</option>
        </Select>
      </div>
      <ErrorLine text={err} />
      <DataList rows={view.lines} rowKey={(l) => l.id} empty={status !== "open" ? "None." : view.statements.length ? "Everything is matched." : "Nothing to match. Import a statement to start."} cols={[
        { label: "Date", cell: (l) => day(l.line_date) },
        { label: "Statement text", cell: (l) => <>{l.description ?? "—"}{l.reference && <span style={{ color: c.hint }}> · {l.reference}</span>}</> },
        { label: "Amount", right: true, cell: (l) => <span style={{ color: l.amount < 0 ? "var(--err-ink)" : undefined }}>{money(l.amount, cur)}</span> },
        { label: "", cell: (l) => status === "open" ? (
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {l.suggestions.slice(0, 2).map((id) => book.get(id) && (
              <Button key={id} size="sm" variant="primary" onClick={() => act(l, "match", [id])} data-guide="finance.bank.suggest">Match {book.get(id)!.source_ref ?? book.get(id)!.ref}</Button>
            ))}
            <Button size="sm" onClick={() => setPick(l)} data-guide="finance.bank.choose">Choose</Button>
            <Button size="sm" variant="quiet" onClick={() => act(l, "ignore")} data-guide="finance.bank.ignore">Set aside</Button>
          </div>
        ) : status === "matched" ? <Button size="sm" variant="quiet" onClick={() => act(l, "unmatch")} data-guide="finance.bank.unmatch">Undo</Button>
          : <Button size="sm" variant="quiet" onClick={() => act(l, "restore")} data-guide="finance.bank.restore">Restore</Button> },
      ]} />
      {pick && <ChooseBook line={pick} book={view.book} currency={cur} onClose={() => setPick(null)} onMatch={(ids) => act(pick, "match", ids)} />}
    </>
  );
}

function ChooseBook({ line, book, currency, onClose, onMatch }: { line: Line; book: Book[]; currency: string; onClose: () => void; onMatch: (ids: string[]) => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const sign = Math.sign(line.amount);
  const rows = book.filter((b) => Math.sign(b.amount) === sign && (!q || `${b.ref ?? ""} ${b.source_ref ?? ""} ${b.description ?? ""}`.toLowerCase().includes(q.toLowerCase()))).slice(0, 100);
  const sum = book.filter((b) => sel.has(b.id)).reduce((s, b) => s + b.amount, 0);
  const equal = Math.abs(sum - line.amount) < 0.0005;
  return (
    <SidePanel title="Choose book lines" subtitle={`${day(line.line_date)} · ${money(line.amount, currency)}`} onClose={onClose}
      footer={<Button variant="primary" disabled={!equal} onClick={() => onMatch([...sel])} data-guide="finance.bank.match">{equal ? "Match" : `Selected ${money(sum, currency)}`}</Button>}>
      <Input aria-label="Search book lines" data-guide="finance.bank.search" placeholder="Search number or text" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />
      {rows.length === 0 && <div style={{ fontSize: 13, color: c.muted }}>No unmatched book line with this sign.</div>}
      {rows.map((b) => (
        <CheckOpt key={b.id} checked={sel.has(b.id)} onChange={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(b.id); else n.delete(b.id); return n; })}
          label={`${day(b.entry_date)} · ${b.source_ref ?? b.ref ?? ""} · ${money(b.amount, currency)}${b.description ? ` · ${b.description}` : ""}`} />
      ))}
    </SidePanel>
  );
}

const GUESS: Record<keyof Omit<ImportMap, "dateFormat">, RegExp> = {
  date: /date|value date|posting/i, description: /desc|narr|details|particular|remark/i, reference: /ref|cheque|check/i,
  amount: /^amount$|^amt$/i, debit: /debit|withdraw|out/i, credit: /credit|deposit|in$/i, balance: /balance/i,
};

function ImportStatement({ view, onDone }: { view: View; onDone: (message: string) => void }) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [map, setMap] = useState<ImportMap>(view.account.import_map ?? { date: "", dateFormat: "dmy" });
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const headers = useMemo(() => (text ? (parseDelimited(text.slice(0, 20000))[0] ?? []).map((h) => h.trim()).filter(Boolean) : []), [text]);
  useEffect(() => {
    if (!headers.length || (map.date && headers.includes(map.date))) return;
    const g: ImportMap = { date: "", dateFormat: map.dateFormat };
    for (const k of Object.keys(GUESS) as (keyof typeof GUESS)[]) { const h = headers.find((x) => GUESS[k].test(x)); if (h) g[k] = h; }
    if (g.amount) { g.debit = undefined; g.credit = undefined; }
    setMap(g);
  }, [headers]); // eslint-disable-line react-hooks/exhaustive-deps
  async function load(file: File | undefined) {
    if (!file) return;
    if (file.size > 5_000_000) { setErr("The file is too large (5 MB at most)"); return; }
    setErr(""); setName(file.name); setText(await file.text());
  }
  async function go() {
    setBusy(true); setErr("");
    const res = await send("/api/finance/bank-statements", "POST", { bank_account_id: view.account.id, file_name: name, text, map, remember });
    setBusy(false);
    if (!res.ok) {
      const rows = Array.isArray(res.data.errors) ? (res.data.errors as { row: number; reason: string }[]).slice(0, 3).map((e) => `row ${e.row}: ${e.reason}`).join("; ") : "";
      setErr(rows ? `${res.error}. ${rows}` : res.error);
      return;
    }
    onDone(`${res.data.added} lines added${Number(res.data.skipped) ? `, ${res.data.skipped} already imported` : ""}.`);
  }
  const col = (k: keyof Omit<ImportMap, "dateFormat">, l: string, required = false) => (
    <Field label={l} required={required}>
      <Select data-guide={`finance.bank.map.${k}`} value={map[k] ?? ""} onChange={(e) => setMap({ ...map, [k]: e.target.value || undefined })}>
        <option value="">{required ? "Choose" : "None"}</option>
        {headers.map((h) => <option key={h} value={h}>{h}</option>)}
      </Select>
    </Field>
  );
  return (
    <div style={{ display: "grid", gap: 14, maxWidth: 720 }}>
      <Card title={`Statement for ${view.account.name}`}>
        <input type="file" accept=".csv,.txt,text/csv" aria-label="Statement file" data-guide="finance.bank.file" onChange={(e) => load(e.target.files?.[0])} />
        {headers.length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10, marginTop: 12 }}>
            {col("date", "Date", true)}
            <Field label="Date order">
              <Select data-guide="finance.bank.map.format" value={map.dateFormat} onChange={(e) => setMap({ ...map, dateFormat: e.target.value as ImportMap["dateFormat"] })}>
                <option value="dmy">Day/month/year</option><option value="mdy">Month/day/year</option><option value="ymd">Year-month-day</option>
              </Select>
            </Field>
            {col("description", "Text")}
            {col("reference", "Reference")}
            {col("amount", "Amount (+ in, − out)")}
            {!map.amount && col("debit", "Money out")}
            {!map.amount && col("credit", "Money in")}
            {col("balance", "Running balance")}
          </div>
        )}
        {headers.length > 0 && <div style={{ marginTop: 10 }}><CheckOpt label="Remember these columns for this account" checked={remember} onChange={setRemember} /></div>}
        <ErrorLine text={err} />
        <div style={{ marginTop: 12 }}><Button variant="primary" loading={busy} disabled={!text || !map.date || (!map.amount && !map.debit && !map.credit)} onClick={go} data-guide="finance.bank.import">Import</Button></div>
      </Card>
      {view.statements.length > 0 && (
        <Card title="Imported" padding={0}>
          <DataList rows={view.statements} rowKey={(s) => s.id} cols={[
            { label: "File", cell: (s) => s.file_name ?? "—" },
            { label: "Dates", cell: (s) => (s.from_date ? `${day(s.from_date)} to ${day(s.to_date ?? s.from_date)}` : "—") },
            { label: "Lines", right: true, cell: (s) => `${s.lines_added}${s.lines_skipped ? ` (+${s.lines_skipped} skipped)` : ""}` },
            { label: "On", cell: (s) => day(s.created_at.slice(0, 10)) },
          ]} />
        </Card>
      )}
    </div>
  );
}

type Rate = { id: string; currency: string; rate_date: string; rate: number };
function Rates({ base }: { base: string }) {
  const [page, setPage] = useState(1);
  const r = useLoad<{ rows: Rate[]; total: number; size: number; controller: boolean; needsDatabaseUpdate?: boolean }>(`/api/finance/exchange-rates?page=${page}`);
  const [form, setForm] = useState({ currency: "", rate_date: today(), rate: "" });
  const [err, setErr] = useState("");
  if (r.data?.needsDatabaseUpdate) return <FinPending />;
  async function add() {
    setErr("");
    const res = await send("/api/finance/exchange-rates", "POST", form);
    if (!res.ok) setErr(res.error); else { setForm({ ...form, rate: "" }); r.reload(); }
  }
  async function remove(id: string) {
    const res = await send(`/api/finance/exchange-rates/${id}`, "DELETE");
    if (!res.ok) setErr(res.error); else r.reload();
  }
  return (
    <>
      {r.data?.controller && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 12 }}>
          <Field label="Currency"><Input data-guide="finance.rates.currency" value={form.currency} maxLength={3} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} style={{ width: 90 }} /></Field>
          <Field label="Date"><Input data-guide="finance.rates.date" type="date" value={form.rate_date} onChange={(e) => setForm({ ...form, rate_date: e.target.value })} /></Field>
          <Field label={`${base} for 1`} info={FIN_TIPS.exchangeRate}><Input data-guide="finance.rates.rate" inputMode="decimal" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} style={{ width: 130 }} /></Field>
          <Button variant="primary" disabled={!form.currency || !form.rate} onClick={add} data-guide="finance.rates.add">Add</Button>
        </div>
      )}
      <ErrorLine text={r.error || err} />
      <DataList rows={r.data?.rows ?? []} rowKey={(x) => x.id} empty="No rates yet." cols={[
        { label: "Currency", cell: (x) => x.currency },
        { label: "Date", cell: (x) => day(x.rate_date) },
        { label: `${base} for 1`, right: true, cell: (x) => Number(x.rate).toString() },
        ...(r.data?.controller ? [{ label: "", cell: (x: Rate) => <Button size="sm" variant="quiet" onClick={() => remove(x.id)} data-guide="finance.rates.remove">Remove</Button> }] : []),
      ]} />
      <Pager page={page} size={r.data?.size ?? 50} total={r.data?.total ?? 0} onPage={setPage} />
    </>
  );
}
