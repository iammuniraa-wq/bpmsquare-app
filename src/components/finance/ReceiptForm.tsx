"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import { Input, Select } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { c } from "@/lib/theme";
import PartyPicker from "./PartyPicker";
import { ErrorLine, day, money, send, today, useLoad } from "./kit";

type Item = { id: string; doc_type: string; doc_id: string | null; doc_ref: string; due_date: string; open_amount: number };
type Bank = { id: string; name: string; active: boolean; is_default: boolean };
const METHODS = [["bank_transfer", "Bank transfer"], ["cheque", "Cheque"], ["cash", "Cash"], ["card", "Card"], ["other", "Other"]] as const;

/** Record receipt (design 8.2): customer, money, then the customer's open items with a tick and an amount each. With
 *  `out`, the same form pays a supplier (design 9.6): the supplier's posted bills are the items and `invoiceId` is a bill. */
export default function ReceiptForm({ currency, partyId, partyName, invoiceId, out = false }: { currency: string; partyId: string | null; partyName: string | null; invoiceId: string | null; out?: boolean }) {
  const router = useRouter();
  const [party, setParty] = useState<{ id: string | null; name: string | null }>({ id: partyId, name: partyName });
  const [date, setDate] = useState(today());
  const [bank, setBank] = useState("");
  const [amount, setAmount] = useState("");
  const [charges, setCharges] = useState("");
  const [method, setMethod] = useState("bank_transfer");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const banks = useLoad<{ rows: Bank[] }>("/api/finance/bank-accounts");
  const items = useLoad<{ rows: Item[] }>(party.id ? `/api/finance/open-items?party_id=${party.id}${out ? "&control=ap" : ""}` : null);
  // A supplier's bills are credits (negative); the form works with what is owed as a positive number either way.
  const owed = useMemo(() => (items.data?.rows ?? []).map((i) => (out ? { ...i, open_amount: -Number(i.open_amount) } : i)).filter((i) => Number(i.open_amount) > 0), [items.data, out]);

  useEffect(() => {
    const b = (banks.data?.rows ?? []).filter((x) => x.active);
    if (!bank && b.length) setBank((b.find((x) => x.is_default) ?? b[0]).id);
  }, [banks.data, bank]);
  useEffect(() => {
    if (!invoiceId) return;
    const it = owed.find((i) => i.doc_id === invoiceId);
    if (it) { setAlloc((a) => (Object.keys(a).length ? a : { [it.id]: String(it.open_amount) })); setAmount((v) => v || String(it.open_amount)); }
  }, [owed, invoiceId]);

  const allocated = Object.values(alloc).reduce((s, v) => s + (Number(v) || 0), 0);
  const total = Number(amount) || 0;
  const onAccount = Math.max(0, total - allocated);

  function oldestFirst() {
    let left = total;
    const next: Record<string, string> = {};
    for (const i of owed) {
      if (left <= 0) break;
      const take = Math.min(left, Number(i.open_amount));
      next[i.id] = String(Math.round(take * 1000) / 1000);
      left -= take;
    }
    setAlloc(next);
  }

  async function save() {
    setBusy(true); setErr("");
    const r = await send("/api/finance/payments", "POST", {
      direction: out ? "out" : "in", party_id: party.id, payment_date: date, bank_account_id: bank || null, amount: total, charges: Number(charges) || 0, method, reference, note,
      allocations: Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([item_id, v]) => ({ item_id, amount: Number(v) })),
      source_type: invoiceId ? (out ? "supplier_bill" : "invoice") : "direct", source_id: invoiceId,
    });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    router.push(ROUTES.financePayment(String(r.data.id)));
  }

  return (
    <div style={{ display: "grid", gap: 14, maxWidth: 820 }}>
      <Card padding={16}>
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          <Field label={out ? "Supplier" : "Customer"}><PartyPicker type={out ? "supplier" : "account"} value={party.id} name={party.name} onChange={(id, name) => { setParty({ id, name }); setAlloc({}); }} guide="finance.receipt.customer" /></Field>
          <Field label="Date"><Input data-guide="finance.receipt.date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Amount"><Input data-guide="finance.receipt.amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Bank account" info={FIN_TIPS.bankAccount}>
            <Select data-guide="finance.receipt.bank" value={bank} onChange={(e) => setBank(e.target.value)}>
              {(banks.data?.rows ?? []).filter((b) => b.active).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
          <Field label="Method">
            <Select data-guide="finance.receipt.method" value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Field>
          <Field label="Reference"><Input data-guide="finance.receipt.reference" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
          <Field label="Bank charges"><Input data-guide="finance.receipt.charges" inputMode="decimal" value={charges} onChange={(e) => setCharges(e.target.value)} /></Field>
          <Field label="Note"><Input data-guide="finance.receipt.note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      </Card>

      {party.id && (
        <Card padding={16}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
            <b style={{ fontSize: 14 }}>Open items</b>
            <Button size="sm" onClick={oldestFirst} disabled={!total || owed.length === 0} data-guide="finance.receipt.oldest">Allocate oldest first</Button>
          </div>
          <ErrorLine text={items.error} />
          {owed.length === 0 && !items.loading && <div style={{ fontSize: 13, color: c.muted }}>{out ? "No open bills. The whole amount stays on account." : "Nothing owed. The whole amount stays on account."}</div>}
          {owed.map((i) => (
            <label key={i.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 13, minHeight: 44 }}>
              <input type="checkbox" data-guide="finance.receipt.item" checked={i.id in alloc} onChange={(e) => setAlloc((a) => {
                const n = { ...a };
                if (e.target.checked) n[i.id] = String(Math.min(Number(i.open_amount), Math.max(0, total - allocated)) || i.open_amount); else delete n[i.id];
                return n;
              })} />
              <span style={{ flex: 1 }}><b>{i.doc_ref}</b> <span style={{ color: c.hint }}>due {day(i.due_date)} · open {money(i.open_amount, currency)}</span></span>
              {i.id in alloc && <Input aria-label={`Amount for ${i.doc_ref}`} inputMode="decimal" value={alloc[i.id]} onChange={(e) => setAlloc((a) => ({ ...a, [i.id]: e.target.value }))} style={{ maxWidth: 130 }} />}
            </label>
          ))}
          <div style={{ display: "flex", gap: 16, marginTop: 10, fontSize: 13, color: c.muted, flexWrap: "wrap" }}>
            <span>Allocated <b style={{ color: allocated > total ? "var(--red)" : c.ink }}>{money(allocated, currency)}</b></span>
            <span>On account <b>{money(onAccount, currency)}</b></span>
          </div>
        </Card>
      )}

      <ErrorLine text={err || (allocated > total ? (out ? "More is allocated than is paid" : "More is allocated than was received") : "")} />
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Button variant="primary" onClick={save} disabled={busy || !party.id || !(total > 0) || allocated > total} data-guide="finance.receipt.save">{out ? "Pay supplier" : "Record receipt"}</Button>
      </div>
    </div>
  );
}
