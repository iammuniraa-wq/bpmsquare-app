"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { MATCH_LABEL, type LineMatch } from "@/lib/finance/match";
import { c } from "@/lib/theme";
import PartyPicker from "./PartyPicker";
import { ErrorLine, money, send, today, useLoad } from "./kit";

type Acc = { id: string; code: string; name: string; control: string | null; is_heading: boolean; active: boolean; type: string };
type Line = { key: string; purchase_order_line_id: string | null; description: string; qty: string; rate: string; vat_category: string; expense_account_id: string; match?: LineMatch };
type Prefill = { order: { id: string; ref: string }; supplier: { id: string; name: string } | null; lines: { purchase_order_line_id: string; description: string; qty: number; rate: number; vat_category: string }[] };
type Loaded = {
  bill: { id: string; ref: string; supplier_id: string; supplier_ref: string | null; bill_date: string; due_date: string | null; vat_treatment: string; note: string | null; purchase_order_id: string | null; kind: string };
  lines: { purchase_order_line_id: string | null; description: string; qty: number; rate: number; vat_category: string; expense_account_id: string | null; match: LineMatch }[];
  supplier: { id: string; name: string } | null; order: { id: string; ref: string } | null;
};

let seq = 0;
const blank = (): Line => ({ key: `b${seq++}`, purchase_order_line_id: null, description: "", qty: "1", rate: "", vat_category: "S", expense_account_id: "" });

/** A supplier bill draft (design 9.2): supplier and their number, then lines. From an order the lines start at what was
 *  received and not yet billed; the match is worked out again when the draft is saved and when it is posted. */
export default function BillForm({ id, poId, currency, vatOn }: { id?: string; poId?: string | null; currency: string; vatOn: boolean }) {
  const router = useRouter();
  const existing = useLoad<Loaded>(id ? `/api/finance/supplier-bills/${id}` : null);
  const prefill = useLoad<Prefill>(!id && poId ? `/api/finance/supplier-bills?prefill_po=${poId}` : null);
  const accs = useLoad<{ rows: Acc[] }>("/api/finance/accounts");
  const [supplier, setSupplier] = useState<{ id: string | null; name: string | null }>({ id: null, name: null });
  const [head, setHead] = useState({ supplier_ref: "", bill_date: today(), due_date: "", vat_treatment: "domestic", note: "" });
  const [lines, setLines] = useState<Line[]>([blank()]);
  const [order, setOrder] = useState<{ id: string; ref: string } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const expense = (accs.data?.rows ?? []).filter((a) => !a.is_heading && a.active && !a.control && ["expense", "asset"].includes(a.type));

  useEffect(() => {
    const p = prefill.data;
    if (!p) return;
    setOrder(p.order);
    if (p.supplier) setSupplier({ id: p.supplier.id, name: p.supplier.name });
    if (p.lines.length) setLines(p.lines.map((l) => ({ key: `b${seq++}`, purchase_order_line_id: l.purchase_order_line_id, description: l.description, qty: String(l.qty), rate: String(l.rate), vat_category: l.vat_category, expense_account_id: "" })));
  }, [prefill.data]);
  useEffect(() => {
    const d = existing.data;
    if (!d) return;
    setOrder(d.order);
    setSupplier({ id: d.bill.supplier_id, name: d.supplier?.name ?? null });
    setHead({ supplier_ref: d.bill.supplier_ref ?? "", bill_date: d.bill.bill_date, due_date: d.bill.due_date ?? "", vat_treatment: d.bill.vat_treatment, note: d.bill.note ?? "" });
    setLines(d.lines.map((l) => ({ key: `b${seq++}`, purchase_order_line_id: l.purchase_order_line_id, description: l.description, qty: String(l.qty), rate: String(l.rate), vat_category: l.vat_category, expense_account_id: l.expense_account_id ?? "", match: l.match })));
  }, [existing.data]);

  const set = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const net = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0);

  async function save() {
    setBusy(true); setErr("");
    const body = {
      supplier_id: supplier.id, purchase_order_id: order?.id ?? null, ...head, due_date: head.due_date || null, supplier_ref: head.supplier_ref || null, note: head.note || null,
      lines: lines.filter((l) => l.description.trim()).map((l) => ({
        purchase_order_line_id: l.purchase_order_line_id, description: l.description, qty: Number(l.qty) || 0, rate: Number(l.rate) || 0,
        vat_category: l.vat_category, expense_account_id: l.expense_account_id || null,
      })),
    };
    const r = id ? await send(`/api/finance/supplier-bills/${id}`, "PATCH", body) : await send("/api/finance/supplier-bills", "POST", body);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    router.push(ROUTES.supplierBill(id ?? String(r.data.id)));
    router.refresh();
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Card padding={16}>
        <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
          <Field label="Supplier">
            {order || id ? <div style={{ fontSize: 14, padding: "8px 0" }}>{supplier.name ?? "—"}</div>
              : <PartyPicker type="supplier" value={supplier.id} name={supplier.name} onChange={(sid, name) => setSupplier({ id: sid, name })} guide="finance.bill.supplier" />}
          </Field>
          <Field label="Supplier invoice number" info={FIN_TIPS.supplierRef}><Input data-guide="finance.bill.supplier_ref" maxLength={80} value={head.supplier_ref} onChange={(e) => setHead({ ...head, supplier_ref: e.target.value })} /></Field>
          <Field label="Bill date"><Input data-guide="finance.bill.date" type="date" value={head.bill_date} onChange={(e) => setHead({ ...head, bill_date: e.target.value })} /></Field>
          <Field label="Due date" info={FIN_TIPS.terms}><Input data-guide="finance.bill.due" type="date" value={head.due_date} onChange={(e) => setHead({ ...head, due_date: e.target.value })} /></Field>
          {vatOn && (
            <Field label="VAT" info={FIN_TIPS.vatTreatment}>
              <Select data-guide="finance.bill.vat" value={head.vat_treatment} onChange={(e) => setHead({ ...head, vat_treatment: e.target.value })}>
                <option value="domestic">Charged by the supplier</option>
                <option value="reverse_charge">Reverse charge</option>
                <option value="import_customs">Paid at customs</option>
              </Select>
            </Field>
          )}
          {order && <Field label="Purchase order"><div style={{ fontSize: 14, padding: "8px 0" }}>{order.ref}</div></Field>}
        </div>
      </Card>

      <Card title="Lines" info={FIN_TIPS.billLines} padding={16}>
        <div style={{ display: "grid", gap: 10 }}>
          {lines.map((l, i) => (
            <div key={l.key} style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", paddingBottom: 10, borderBottom: "1px solid var(--line)" }}>
              <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, alignItems: "center" }}>
                <Input aria-label={`Line ${i + 1} text`} data-guide="finance.bill.line.description" placeholder="What was bought" value={l.description} onChange={(e) => set(l.key, { description: e.target.value })} style={{ flex: 1 }} />
                {l.purchase_order_line_id && <span style={{ fontSize: 12, color: l.match && !["ok", "none"].includes(l.match) ? "var(--red)" : c.hint, whiteSpace: "nowrap" }}>{l.match ? MATCH_LABEL[l.match] : "From order"}</span>}
                <Button size="sm" variant="quiet" aria-label={`Remove line ${i + 1}`} data-guide="finance.bill.line.remove" onClick={() => setLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : ls))}>×</Button>
              </div>
              <Input aria-label="Quantity" data-guide="finance.bill.line.qty" inputMode="decimal" value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} />
              <Input aria-label="Rate" data-guide="finance.bill.line.rate" inputMode="decimal" placeholder="Rate" value={l.rate} onChange={(e) => set(l.key, { rate: e.target.value })} />
              {vatOn && (
                <Select aria-label="VAT category" data-guide="finance.bill.line.vat" value={l.vat_category} onChange={(e) => set(l.key, { vat_category: e.target.value })}>
                  <option value="S">Standard</option><option value="Z">Zero</option><option value="E">Exempt</option><option value="O">Out of scope</option>
                </Select>
              )}
              <Select aria-label="Expense account" data-guide="finance.bill.line.account" value={l.expense_account_id} onChange={(e) => set(l.key, { expense_account_id: e.target.value })}>
                <option value="">{l.purchase_order_line_id ? "Default purchase account" : "Expense account…"}</option>
                {expense.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </Select>
            </div>
          ))}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Button size="sm" onClick={() => setLines((ls) => [...ls, blank()])} data-guide="finance.bill.line.add">Add line</Button>
            <span style={{ fontSize: 13, color: c.muted }}>Net <b style={{ color: c.ink }}>{money(net, currency)}</b></span>
          </div>
        </div>
      </Card>

      <ErrorLine text={err || prefill.error || existing.error} />
      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
        <Button variant="primary" onClick={save} disabled={busy || !supplier.id} data-guide="finance.bill.save">{id ? "Save draft" : "Create draft"}</Button>
      </div>
    </div>
  );
}
