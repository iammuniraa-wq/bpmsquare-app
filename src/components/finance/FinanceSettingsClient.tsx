"use client";

import { useEffect, useState } from "react";
import Tabs from "@/components/ui/Tabs";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import SidePanel from "@/components/ui/SidePanel";
import { Input, Select } from "@/components/ui/Input";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { MATCH_KEYS } from "@/lib/finance/post/rules";
import { RULE_VOCABULARY } from "@/lib/finance/ruleInput";
import { ROLE_LABEL, ACCOUNT_ROLES } from "@/lib/finance/roles";
import { VAT_SCHEMES, VAT_SCHEME_IDS } from "@/lib/finance/vat/schemes";
import type { FinBooks } from "@/lib/finance/types";
import { c } from "@/lib/theme";
import { DataList, ErrorLine, FinPending, day, label, send, useLoad } from "./kit";
import BankAccountsCard from "./BankAccountsCard";
import TakeOnCard from "./TakeOnCard";

const TABS = ["books", "accounts", "rules", "vat", "people"] as const;
type Acc = { id: string; code: string; name: string; is_heading: boolean; active: boolean; control: string | null };

export default function FinanceSettingsClient({ extraBooks }: { extraBooks?: React.ReactNode }) {
  const [tab, setTab] = useUrlTab(TABS);
  const s = useLoad<{ books: FinBooks | null; members: { user_id: string; name: string | null; email: string | null }[]; needsDatabaseUpdate?: boolean }>("/api/finance/settings");
  const accs = useLoad<{ rows: Acc[] }>("/api/finance/accounts");
  if (s.data?.needsDatabaseUpdate) return <FinPending />;
  if (s.data && !s.data.books) return <div style={{ fontSize: 13 }}>The books are not set up yet. <a href={ROUTES.finance} style={{ color: c.accent }}>Start the books</a></div>;
  const books = s.data?.books;
  if (!books) return <ErrorLine text={s.error} />;
  const accounts = (accs.data?.rows ?? []).filter((a) => !a.is_heading);
  return (
    <>
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: "books", label: "Books" }, { id: "accounts", label: "Default accounts", info: FIN_TIPS.roles },
        { id: "rules", label: "Posting rules", info: FIN_TIPS.rules }, { id: "vat", label: "VAT" }, { id: "people", label: "People" },
      ]} />
      <div style={{ marginTop: 14 }}>
        {tab === "books" && <Books books={books} reload={s.reload} extra={<>{books.owner === "bpmsquare" && <><BankAccountsCard accounts={accounts} /><TakeOnCard currency={books.base_currency} /></>}{extraBooks}</>} />}
        {tab === "accounts" && <Roles accounts={accounts} />}
        {tab === "rules" && <Rules accounts={accounts} />}
        {tab === "vat" && <Vat books={books} reload={s.reload} />}
        {tab === "people" && <People books={books} members={s.data?.members ?? []} reload={s.reload} />}
      </div>
    </>
  );
}

function useSaver(reload: () => void) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (body: Record<string, unknown>) => {
    setBusy(true); setError("");
    const r = await send("/api/finance/settings", "PUT", body);
    setBusy(false);
    if (!r.ok) setError(r.error); else reload();
  };
  return { error, busy, save };
}

function Books({ books, reload, extra }: { books: FinBooks; reload: () => void; extra?: React.ReactNode }) {
  const { error, busy, save } = useSaver(reload);
  const [confirm, setConfirm] = useState(false);
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Card title="Books">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, fontSize: 13.5 }}>
          <Field label="Currency"><div style={{ paddingTop: 8 }}>{books.base_currency} <a href={ROUTES.settingsEntities} style={{ color: c.accent, fontSize: 12.5 }}>Company</a></div></Field>
          <Field label="Go-live date" info={FIN_TIPS.goLive}><div style={{ paddingTop: 8 }}>{day(books.go_live_date)}</div></Field>
          <Field label="Year starts" info={FIN_TIPS.fyStart}><div style={{ paddingTop: 8 }}>Month {books.fy_start_month}</div></Field>
          <Field label="Status">
            <Select data-guide="finance.settings.status" value={books.status} disabled={busy} onChange={(e) => save({ status: e.target.value })}>
              <option value="active">Active</option><option value="paused">Paused</option>
            </Select>
          </Field>
          <Field label="Who keeps the books" info={FIN_TIPS.owner}>
            <Select data-guide="finance.settings.owner" value={books.owner} disabled={busy} onChange={(e) => (e.target.value === "bpmsquare" ? setConfirm(true) : save({ owner: "erp" }))}>
              <option value="bpmsquare">BPMSquare</option><option value="erp">The ERP</option>
            </Select>
          </Field>
        </div>
        {confirm && (
          <div role="alert" style={{ marginTop: 10, fontSize: 13 }}>
            Two systems will keep books for this workspace. Use this only if the ERP does not post these documents.
            <div style={{ display: "flex", gap: 8, marginTop: 6 }}><Button size="sm" variant="primary" onClick={() => { setConfirm(false); save({ owner: "bpmsquare", confirm_two_books: true }); }}>Keep the books here as well</Button><Button size="sm" onClick={() => setConfirm(false)}>Cancel</Button></div>
          </div>
        )}
        <ErrorLine text={error} />
      </Card>
      {extra}
    </div>
  );
}

function Roles({ accounts }: { accounts: Acc[] }) {
  const roles = useLoad<{ rows: { role: string; label: string; account_id: string | null }[] }>("/api/finance/account-roles");
  const [error, setError] = useState("");
  const set = async (role: string, account_id: string) => { setError(""); const r = await send("/api/finance/account-roles", "PUT", { role, account_id }); if (!r.ok) setError(r.error); else roles.reload(); };
  return (
    <>
      <ErrorLine text={error || roles.error} />
      <DataList rows={roles.data?.rows ?? []} rowKey={(r) => r.role} cols={[
        { label: "Role", cell: (r) => r.label },
        { label: "Account", cell: (r) => (
          <Select data-guide={`finance.role.${r.role}`} aria-label={r.label} value={r.account_id ?? ""} onChange={(e) => e.target.value && set(r.role, e.target.value)} style={{ minWidth: 220 }}>
            <option value="">Not set</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </Select>
        ) },
      ]} />
    </>
  );
}

type Rule = { id?: string; event: string; amount_key: string; side: string; role: string | null; account_id: string | null; match: Record<string, string>; seq: number; active: boolean; note: string | null };
function Rules({ accounts }: { accounts: Acc[] }) {
  const rules = useLoad<{ rows: Rule[] }>("/api/finance/posting-rules");
  const [open, setOpen] = useState<Rule | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const name = (id: string | null) => accounts.find((a) => a.id === id);
  const save = async () => {
    if (!open) return;
    setError("");
    const r = open.id ? await send(`/api/finance/posting-rules/${open.id}`, "PATCH", open) : await send("/api/finance/posting-rules", "POST", open);
    if (!r.ok) return setError(r.error);
    setOpen(null); rules.reload();
  };
  const remove = async () => { if (!open?.id) return; const r = await send(`/api/finance/posting-rules/${open.id}`, "DELETE"); if (!r.ok) return setError(r.error); setOpen(null); rules.reload(); };
  const events = Object.keys(RULE_VOCABULARY);
  return (
    <>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}><Button variant="primary" data-guide="finance.rules.new" onClick={() => { setMore(false); setOpen({ event: events[0], amount_key: RULE_VOCABULARY[events[0]][0], side: "credit", role: null, account_id: null, match: {}, seq: 0, active: true, note: null }); }}>New rule</Button></div>
      <ErrorLine text={rules.error} />
      <DataList rows={rules.data?.rows ?? []} rowKey={(r) => r.id!} onOpen={(r) => { setMore(Object.keys(r.match ?? {}).length > 0); setOpen(r); }} cols={[
        { label: "Event", cell: (r) => r.event },
        { label: "Amount", cell: (r) => label(r.amount_key) },
        { label: "Side", cell: (r) => label(r.side) },
        { label: "Goes to", cell: (r) => (r.account_id ? `${name(r.account_id)?.code ?? ""} ${name(r.account_id)?.name ?? ""}` : ROLE_LABEL[r.role as keyof typeof ROLE_LABEL] ?? r.role) },
        { label: "Conditions", cell: (r) => Object.entries(r.match ?? {}).map(([k, v]) => `${label(k)} = ${v}`).join(", ") },
        { label: "Active", cell: (r) => (r.active ? "Yes" : "No") },
      ]} />
      {open && (
        <SidePanel title={open.id ? "Posting rule" : "New posting rule"} onClose={() => setOpen(null)} footer={<div style={{ display: "flex", gap: 8 }}><Button variant="primary" data-guide="finance.rule.save" onClick={save}>Save</Button>{open.id && <Button variant="quiet" data-guide="finance.rule.delete" onClick={remove}>Delete</Button>}</div>}>
          <div style={{ display: "grid", gap: 10 }}>
            <Field label="Event"><Select data-guide="finance.rule.event" value={open.event} onChange={(e) => setOpen({ ...open, event: e.target.value, amount_key: RULE_VOCABULARY[e.target.value][0] })}>{events.map((ev) => <option key={ev} value={ev}>{ev}</option>)}</Select></Field>
            <Field label="Amount"><Select data-guide="finance.rule.amount" value={open.amount_key} onChange={(e) => setOpen({ ...open, amount_key: e.target.value })}>{RULE_VOCABULARY[open.event].map((k) => <option key={k} value={k}>{label(k)}</option>)}</Select></Field>
            <Field label="Side"><Select data-guide="finance.rule.side" value={open.side} onChange={(e) => setOpen({ ...open, side: e.target.value })}><option value="debit">Debit</option><option value="credit">Credit</option></Select></Field>
            <Field label="Default account"><Select data-guide="finance.rule.role" value={open.role ?? ""} onChange={(e) => setOpen({ ...open, role: e.target.value || null })}><option value="">None</option>{ACCOUNT_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</Select></Field>
            <Field label="Or a fixed account"><Select data-guide="finance.rule.account" value={open.account_id ?? ""} onChange={(e) => setOpen({ ...open, account_id: e.target.value || null })}><option value="">None</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</Select></Field>
            <label style={{ fontSize: 13, display: "flex", gap: 8 }}><input data-guide="finance.rule.active" type="checkbox" checked={open.active} onChange={(e) => setOpen({ ...open, active: e.target.checked })} />Active</label>
            <Button size="sm" variant="quiet" data-guide="finance.rule.more" onClick={() => setMore(!more)}>{more ? "Fewer options" : "More"}</Button>
            {more && MATCH_KEYS.map((k) => (
              <Field key={k} label={label(k)}><Input data-guide={`finance.rule.match.${k}`} value={open.match?.[k] ?? ""} onChange={(e) => setOpen({ ...open, match: { ...open.match, [k]: e.target.value } })} /></Field>
            ))}
            {more && <Field label="Order"><Input data-guide="finance.rule.seq" type="number" value={open.seq} onChange={(e) => setOpen({ ...open, seq: Number(e.target.value) })} /></Field>}
            <ErrorLine text={error} />
          </div>
        </SidePanel>
      )}
    </>
  );
}

function Vat({ books, reload }: { books: FinBooks; reload: () => void }) {
  const { error, busy, save } = useSaver(reload);
  return (
    <Card title="VAT" info={FIN_TIPS.vatReturn}>
      <Field label="VAT scheme">
        <Select data-guide="finance.settings.vat_scheme" value={books.vat_scheme} disabled={busy} onChange={(e) => save({ vat_scheme: e.target.value })} style={{ maxWidth: 320 }}>
          {VAT_SCHEME_IDS.map((v) => <option key={v} value={v}>{VAT_SCHEMES[v].label}</option>)}
        </Select>
      </Field>
      <a href={`${ROUTES.financeReports}?tab=vat-return`} style={{ color: c.accent, fontSize: 13, display: "inline-block", marginTop: 10 }}>Open the VAT return</a>
      <ErrorLine text={error} />
    </Card>
  );
}

function People({ books, members, reload }: { books: FinBooks; members: { user_id: string; name: string | null; email: string | null }[]; reload: () => void }) {
  const { error, busy, save } = useSaver(reload);
  const st = books.settings;
  const [terms, setTerms] = useState(String(st.default_terms_days));
  const [qty, setQty] = useState(String(st.match.qty_pct));
  const [price, setPrice] = useState(String(st.match.price_pct));
  const [dun, setDun] = useState(st.dunning_days.join(", "));
  useEffect(() => { setTerms(String(st.default_terms_days)); setQty(String(st.match.qty_pct)); setPrice(String(st.match.price_pct)); setDun(st.dunning_days.join(", ")); }, [st]);
  const toggle = (id: string, on: boolean) => save({ settings: { controller_user_ids: on ? [...st.controller_user_ids, id] : st.controller_user_ids.filter((x) => x !== id) } });
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Card title="Finance controllers" info={FIN_TIPS.controllers}>
        {members.map((m) => (
          <label key={m.user_id} style={{ display: "flex", gap: 8, fontSize: 13, minHeight: 36, alignItems: "center" }}>
            <input data-guide={`finance.settings.controller.${m.user_id}`} type="checkbox" disabled={busy} checked={st.controller_user_ids.includes(m.user_id)} onChange={(e) => toggle(m.user_id, e.target.checked)} />
            {m.name ?? m.email ?? m.user_id}
          </label>
        ))}
      </Card>
      <Card title="Approval">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
          <Field label="Manual journals" info={FIN_TIPS.approval}>
            <Select data-guide="finance.settings.journal_approval" value={st.journal_approval} disabled={busy} onChange={(e) => save({ settings: { journal_approval: e.target.value } })}><option value="always">Always approved</option><option value="none">No approval</option></Select>
          </Field>
          <label style={{ display: "flex", gap: 8, fontSize: 13, alignItems: "center", paddingTop: 20 }}>
            <input data-guide="finance.settings.own_approval" type="checkbox" disabled={busy} checked={st.allow_own_approval} onChange={(e) => save({ settings: { allow_own_approval: e.target.checked } })} />
            Allow own approval
          </label>
        </div>
      </Card>
      <Card title="Defaults">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
          <Field label="Payment terms (days)" info={FIN_TIPS.terms}><Input data-guide="finance.settings.terms" inputMode="numeric" value={terms} onChange={(e) => setTerms(e.target.value)} onBlur={() => save({ settings: { default_terms_days: Number(terms) } })} /></Field>
          <Field label="Quantity tolerance %" info={FIN_TIPS.match}><Input data-guide="finance.settings.qty_pct" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} onBlur={() => save({ settings: { match: { qty_pct: Number(qty), price_pct: st.match.price_pct } } })} /></Field>
          <Field label="Price tolerance %" info={FIN_TIPS.match}><Input data-guide="finance.settings.price_pct" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} onBlur={() => save({ settings: { match: { qty_pct: st.match.qty_pct, price_pct: Number(price) } } })} /></Field>
          <Field label="Reminder days" info={FIN_TIPS.reminders}><Input data-guide="finance.settings.dunning" value={dun} onChange={(e) => setDun(e.target.value)} onBlur={() => save({ settings: { dunning_days: dun.split(",").map((x) => Number(x.trim())) } })} /></Field>
        </div>
      </Card>
      <ErrorLine text={error} />
    </div>
  );
}
