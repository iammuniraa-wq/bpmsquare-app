"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import { FIN_TIPS } from "@/lib/finance/tips";
import { journalTotals } from "@/lib/finance/journals";
import { decimalsOf } from "@/lib/finance/money";
import { c } from "@/lib/theme";
import PartyPicker from "./PartyPicker";
import { ErrorLine, STATUS_TONE, label, money, send, today, useLoad } from "./kit";

type Acc = { id: string; code: string; name: string; control: string | null; is_heading: boolean; active: boolean };
type Line = { key: string; account_id: string; debit: string; credit: string; description: string; cost_centre_id: string; party_id: string | null; party_name: string | null; due_date: string };
type Journal = {
  id: string; ref: string; status: string; type_id: string | null; journal_date: string; description: string | null; entity_id: string | null; auto_reverse_date: string | null;
  created_by: string | null; last_edited_by?: string | null; submitted_by?: string | null; entry_id: string | null; reject_reason: string | null; lines: { account_id: string; debit: number; credit: number; description: string | null; cost_centre_id: string | null; party_type: string | null; party_id: string | null; due_date: string | null }[];
};

let seq = 0;
const blank = (): Line => ({ key: `l${seq++}`, account_id: "", debit: "", credit: "", description: "", cost_centre_id: "", party_id: null, party_name: null, due_date: "" });

export default function JournalForm({ id, currency, controller, me, entities }: { id?: string; currency: string; controller: boolean; me: string; entities: { id: string; name: string }[] }) {
  const router = useRouter();
  const doc = useLoad<{ row: Journal }>(id ? `/api/finance/journals/${id}` : null);
  const accs = useLoad<{ rows: Acc[] }>("/api/finance/accounts");
  const ccs = useLoad<{ rows: { id: string; code: string; name: string; active: boolean }[] }>("/api/finance/cost-centres");
  const types = useLoad<{ rows: { id: string; object: string; name: string; active: boolean }[] }>("/api/finance/document-types");
  const [head, setHead] = useState({ type_id: "", journal_date: today(), description: "", entity_id: "", auto_reverse_date: "" });
  const [lines, setLines] = useState<Line[]>([blank(), blank()]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [paste, setPaste] = useState<string | null>(null);
  const row = doc.data?.row;
  const editable = !row || row.status === "draft" || row.status === "rejected";
  const accounts = (accs.data?.rows ?? []).filter((a) => !a.is_heading);
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const decimals = decimalsOf(currency);

  useEffect(() => {
    if (!row) return;
    setHead({ type_id: row.type_id ?? "", journal_date: row.journal_date, description: row.description ?? "", entity_id: row.entity_id ?? "", auto_reverse_date: row.auto_reverse_date ?? "" });
    setLines(row.lines.map((l) => ({ key: `l${seq++}`, account_id: l.account_id, debit: l.debit ? String(l.debit) : "", credit: l.credit ? String(l.credit) : "", description: l.description ?? "", cost_centre_id: l.cost_centre_id ?? "", party_id: l.party_id, party_name: null, due_date: l.due_date ?? "" })));
  }, [row]);

  const totals = journalTotals(lines.map((l) => ({ debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })).filter((l) => l.debit || l.credit), decimals);
  const body = () => ({
    ...head, type_id: head.type_id || null, entity_id: head.entity_id || null, auto_reverse_date: head.auto_reverse_date || null,
    lines: lines.map((l) => {
      const ctl = byId.get(l.account_id)?.control;
      const party_type = ctl === "ar" ? "account" : ctl === "ap" ? "supplier" : null;
      return { account_id: l.account_id, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, description: l.description || null, cost_centre_id: l.cost_centre_id || null, party_type, party_id: party_type ? l.party_id : null, due_date: l.due_date || null };
    }),
  });

  const save = async (): Promise<string | null> => {
    const r = id ? await send(`/api/finance/journals/${id}`, "PATCH", body()) : await send("/api/finance/journals", "POST", body());
    if (!r.ok) { setError(r.error); return null; }
    return id ?? String(r.data.id);
  };
  const run = async (what: string, fn: () => Promise<void>) => { setBusy(what); setError(""); try { await fn(); } finally { setBusy(""); } };
  const onSave = () => run("save", async () => { const j = await save(); if (j && !id) router.replace(ROUTES.financeJournal(j)); else doc.reload(); });
  const act = (action: string, extra: Record<string, unknown> = {}) => run(action, async () => {
    let j = id ?? null;
    if (action === "submit" && editable) { j = await save(); if (!j) return; }
    const r = await send(`/api/finance/journals/${j}/${action}`, "POST", extra);
    if (!r.ok) return setError(r.error);
    if (action === "copy") return router.push(ROUTES.financeJournal(String(r.data.id)));
    if (!id && j) return router.replace(ROUTES.financeJournal(j));
    doc.reload();
  });
  const remove = () => run("delete", async () => { const r = await send(`/api/finance/journals/${id}`, "DELETE"); if (!r.ok) return setError(r.error); router.push(ROUTES.financeLedger); });

  const applyPaste = () => {
    const out: Line[] = [];
    for (const raw of (paste ?? "").split(/\r?\n/)) {
      const [code, debit, credit, description] = raw.split("\t");
      if (!code?.trim()) continue;
      const a = accounts.find((x) => x.code === code.trim().toUpperCase());
      out.push({ ...blank(), account_id: a?.id ?? "", debit: (debit ?? "").replace(/,/g, "").trim(), credit: (credit ?? "").replace(/,/g, "").trim(), description: (description ?? "").trim() });
    }
    if (out.length) setLines(out);
    setPaste(null);
  };

  const set = (k: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const journalTypes = (types.data?.rows ?? []).filter((t) => t.object === "journal" && t.active);
  const mine = !!me && [row?.created_by, row?.last_edited_by, row?.submitted_by].includes(me);

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Card>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
          {row && <StatusPill label={label(row.status)} tone={STATUS_TONE[row.status]} />}
          <Balance label="Debit" value={money(totals.debit, currency)} />
          <Balance label="Credit" value={money(totals.credit, currency)} />
          <Balance label="Difference" value={money(totals.difference, currency)} bad={totals.difference !== 0} />
          <span style={{ flex: 1 }} />
          {row?.entry_id && <Link href={ROUTES.financeEntry(row.entry_id)} style={{ color: c.accent, fontSize: 13 }} data-guide="finance.journal.entry">Open the entry</Link>}
        </div>
        <div aria-hidden style={{ height: 6, borderRadius: 3, background: "var(--line)", marginTop: 10, overflow: "hidden" }}>
          <div style={{ height: "100%", width: totals.debit + totals.credit > 0 ? `${(Math.min(totals.debit, totals.credit) / Math.max(totals.debit, totals.credit)) * 100}%` : "0%", background: totals.balanced ? "var(--greenink)" : "var(--amberink)" }} />
        </div>
        {row?.reject_reason && row.status === "rejected" && <div role="alert" style={{ color: "var(--err-ink)", fontSize: 13, marginTop: 8 }}>Rejected: {row.reject_reason}</div>}
      </Card>

      <Card title="Journal" info={FIN_TIPS.journal}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          <Field label="Type"><Select data-guide="finance.journal.type" value={head.type_id} disabled={!editable} onChange={(e) => setHead({ ...head, type_id: e.target.value })}><option value="">General journal</option>{journalTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
          <Field label="Date"><Input data-guide="finance.journal.date" type="date" value={head.journal_date} disabled={!editable} onChange={(e) => setHead({ ...head, journal_date: e.target.value })} /></Field>
          <Field label="Reverse on"><Input data-guide="finance.journal.auto_reverse" type="date" value={head.auto_reverse_date} disabled={!editable} onChange={(e) => setHead({ ...head, auto_reverse_date: e.target.value })} /></Field>
          {entities.length > 0 && <Field label="Legal entity"><Select data-guide="finance.journal.entity" value={head.entity_id} disabled={!editable} onChange={(e) => setHead({ ...head, entity_id: e.target.value })}><option value="">None</option>{entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>}
        </div>
        <Field label="Description" style={{ marginTop: 10 }}><Input data-guide="finance.journal.description" value={head.description} maxLength={300} disabled={!editable} onChange={(e) => setHead({ ...head, description: e.target.value })} /></Field>
      </Card>

      <Card title="Lines" info={FIN_TIPS.balance} action={editable ? <Button size="sm" data-guide="finance.journal.paste" onClick={() => setPaste("")}>Paste from Excel</Button> : undefined}>
        {paste !== null && (
          <div style={{ marginBottom: 10 }}>
            <Textarea data-guide="finance.journal.paste_text" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Account code, debit, credit, description (tab separated)" />
            <div style={{ display: "flex", gap: 8, marginTop: 6 }}><Button size="sm" variant="primary" onClick={applyPaste}>Use these lines</Button><Button size="sm" onClick={() => setPaste(null)}>Cancel</Button></div>
          </div>
        )}
        <div style={{ display: "grid", gap: 8 }}>
          {lines.map((l, i) => {
            const ctl = byId.get(l.account_id)?.control;
            return (
              <div key={l.key} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 8, paddingBottom: 8, borderBottom: "1px solid var(--line)" }}>
                <Select data-guide={`finance.journal.line.${i}.account`} aria-label="Account" value={l.account_id} disabled={!editable} onChange={(e) => set(l.key, { account_id: e.target.value, party_id: null, party_name: null })} style={{ gridColumn: "span 2" }}>
                  <option value="">Account</option>
                  {accounts.filter((a) => a.active || a.id === l.account_id).map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                </Select>
                <Input data-guide={`finance.journal.line.${i}.debit`} aria-label="Debit" inputMode="decimal" placeholder="Debit" value={l.debit} disabled={!editable} onChange={(e) => set(l.key, { debit: e.target.value, credit: e.target.value ? "" : l.credit })} />
                <Input data-guide={`finance.journal.line.${i}.credit`} aria-label="Credit" inputMode="decimal" placeholder="Credit" value={l.credit} disabled={!editable} onChange={(e) => set(l.key, { credit: e.target.value, debit: e.target.value ? "" : l.debit })} />
                <Select data-guide={`finance.journal.line.${i}.cost_centre`} aria-label="Cost centre" value={l.cost_centre_id} disabled={!editable} onChange={(e) => set(l.key, { cost_centre_id: e.target.value })}>
                  <option value="">Cost centre</option>
                  {(ccs.data?.rows ?? []).filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}
                </Select>
                {(ctl === "ar" || ctl === "ap") && (
                  editable ? <PartyPicker guide={`finance.journal.line.${i}.party`} type={ctl === "ar" ? "account" : "supplier"} value={l.party_id} name={l.party_name} onChange={(pid, pname) => set(l.key, { party_id: pid, party_name: pname })} />
                  : <span style={{ fontSize: 13, color: c.muted, paddingTop: 8 }}>{ctl === "ar" ? "Customer" : "Supplier"} set</span>
                )}
                <Input data-guide={`finance.journal.line.${i}.description`} aria-label="Line description" placeholder="Description" value={l.description} disabled={!editable} onChange={(e) => set(l.key, { description: e.target.value })} style={{ gridColumn: "span 2" }} />
                {editable && <Button size="sm" variant="quiet" aria-label="Remove line" data-guide={`finance.journal.line.${i}.remove`} onClick={() => setLines((ls) => (ls.length > 2 ? ls.filter((x) => x.key !== l.key) : ls))}>Remove</Button>}
              </div>
            );
          })}
        </div>
        {editable && <div style={{ marginTop: 8 }}><Button size="sm" data-guide="finance.journal.add_line" onClick={() => setLines((ls) => [...ls, blank()])}>Add line</Button></div>}
      </Card>

      <ErrorLine text={error || doc.error} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {editable && <Button data-guide="finance.journal.save" loading={busy === "save"} onClick={onSave}>Save draft</Button>}
        {editable && <Button variant="primary" data-guide="finance.journal.submit" loading={busy === "submit"} disabled={!totals.balanced} onClick={() => act("submit")}>Submit</Button>}
        {row?.status === "submitted" && controller && <Button variant="primary" data-guide="finance.journal.approve" loading={busy === "approve"} onClick={() => act("approve")} title={mine ? "You made, changed or submitted this journal" : undefined}>Approve and post</Button>}
        {(row?.status === "submitted" && controller) || row?.status === "posted" ? (
          <>
            <Input data-guide="finance.journal.note" placeholder={row?.status === "posted" ? "Why it is reversed" : "Why it is rejected"} value={note} onChange={(e) => setNote(e.target.value)} style={{ maxWidth: 260 }} />
            {row?.status === "submitted" && <Button data-guide="finance.journal.reject" loading={busy === "reject"} onClick={() => act("reject", { reason: note })}>Reject</Button>}
            {row?.status === "posted" && controller && <Button variant="danger" data-guide="finance.journal.reverse" loading={busy === "reverse"} onClick={() => act("reverse", { note, date: today() })}>Reverse</Button>}
          </>
        ) : null}
        {row && <Button data-guide="finance.journal.copy" loading={busy === "copy"} onClick={() => act("copy")}>Copy</Button>}
        {row && editable && <Button variant="quiet" data-guide="finance.journal.delete" loading={busy === "delete"} onClick={remove}>Delete draft</Button>}
      </div>
    </div>
  );
}

const Balance = ({ label: l, value, bad }: { label: string; value: string; bad?: boolean }) => (
  <div><div style={{ fontSize: 11.5, color: c.hint }}>{l}</div><div style={{ fontSize: 17, fontWeight: 800, color: bad ? "var(--err-ink)" : "var(--ink)" }}>{value}</div></div>
);
