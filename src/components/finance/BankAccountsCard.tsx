"use client";

import { useState } from "react";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import SidePanel from "@/components/ui/SidePanel";
import { Input, Select } from "@/components/ui/Input";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import { DataList, ErrorLine, label, money, send, useLoad } from "./kit";

type Bank = { id: string; name: string; kind: "bank" | "cash"; account_id: string; currency: string; bank_name: string | null; iban: string | null; active: boolean; is_default: boolean; account_code: string; account_name: string; balance: number };
type Acc = { id: string; code: string; name: string; is_heading: boolean; active: boolean; control: string | null };

/** Settings > Finance > Books: the bank and cash accounts money comes in and goes out through. One table, a row opens a panel. */
export default function BankAccountsCard({ accounts }: { accounts: Acc[] }) {
  const list = useLoad<{ rows: Bank[] }>("/api/finance/bank-accounts");
  const [open, setOpen] = useState<Bank | "new" | null>(null);
  const used = new Set((list.data?.rows ?? []).map((b) => b.account_id));
  return (
    <Card title="Bank and cash accounts" info={FIN_TIPS.bankAccount} action={<Button size="sm" onClick={() => setOpen("new")} data-guide="finance.settings.bank.add">Add</Button>}>
      <ErrorLine text={list.error} />
      <DataList rows={list.data?.rows ?? []} rowKey={(b) => b.id} onOpen={setOpen} cols={[
        { label: "Name", cell: (b) => <>{b.name}{b.is_default && <span style={{ color: c.hint }}> · default</span>}{!b.active && <span style={{ color: c.hint }}> · off</span>}</> },
        { label: "Kind", cell: (b) => label(b.kind) },
        { label: "Ledger account", cell: (b) => `${b.account_code} ${b.account_name}` },
        { label: "Balance", right: true, cell: (b) => money(b.balance, b.currency) },
      ]} />
      {open && <BankPanel bank={open === "new" ? null : open} accounts={accounts.filter((a) => a.control === "bank" && a.active && (open !== "new" && a.id === open.account_id || !used.has(a.id)))} onClose={(saved) => { setOpen(null); if (saved) list.reload(); }} />}
    </Card>
  );
}

function BankPanel({ bank, accounts, onClose }: { bank: Bank | null; accounts: Acc[]; onClose: (saved: boolean) => void }) {
  const [f, setF] = useState({ name: bank?.name ?? "", kind: bank?.kind ?? "bank", account_id: bank?.account_id ?? "", bank_name: bank?.bank_name ?? "", iban: bank?.iban ?? "", active: bank?.active ?? true, is_default: bank?.is_default ?? false });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setErr("");
    const r = bank ? await send(`/api/finance/bank-accounts/${bank.id}`, "PATCH", f) : await send("/api/finance/bank-accounts", "POST", f);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    onClose(true);
  }
  return (
    <SidePanel title={bank?.name ?? "New bank account"} onClose={() => onClose(false)} footer={<Button variant="primary" loading={busy} onClick={save} data-guide="finance.settings.bank.save">Save</Button>}>
      <div style={{ display: "grid", gap: 12 }}>
        <Field label="Name"><Input data-guide="finance.settings.bank.name" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Kind">
          <Select data-guide="finance.settings.bank.kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as "bank" | "cash" })}><option value="bank">Bank</option><option value="cash">Cash</option></Select>
        </Field>
        <Field label="Ledger account">
          <Select data-guide="finance.settings.bank.account" value={f.account_id} disabled={!!bank} onChange={(e) => setF({ ...f, account_id: e.target.value })}>
            <option value="">Choose…</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
          </Select>
        </Field>
        {f.kind === "bank" && <Field label="Bank"><Input data-guide="finance.settings.bank.bank_name" maxLength={80} value={f.bank_name} onChange={(e) => setF({ ...f, bank_name: e.target.value })} /></Field>}
        {f.kind === "bank" && <Field label="IBAN"><Input data-guide="finance.settings.bank.iban" maxLength={34} value={f.iban} onChange={(e) => setF({ ...f, iban: e.target.value })} /></Field>}
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, minHeight: 44 }}><input type="checkbox" data-guide="finance.settings.bank.default" checked={f.is_default} onChange={(e) => setF({ ...f, is_default: e.target.checked })} /> Default for receipts</label>
        {bank && <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, minHeight: 44 }}><input type="checkbox" data-guide="finance.settings.bank.active" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>}
        <ErrorLine text={err} />
      </div>
    </SidePanel>
  );
}
