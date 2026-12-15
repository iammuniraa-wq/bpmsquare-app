"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import SidePanel from "@/components/ui/SidePanel";
import { useFeel } from "@/components/FeelProvider";
import { PO_FILE_EXT, poLine, type CustomerPo } from "@/lib/sales/customerPo";
import s from "@/components/inbox/inbox.module.css";

/**
 * The "PO" line of a deal or of a quote that belongs to one, and the "Customer PO received" action. The PO is recorded
 * on the deal (the server marks the deal awarded through its existing won flow); a quote only passes its own id so the
 * PO also shows on it. Labels and values only: what the action does is behind the "i".
 */
export default function CustomerPoClient({ opportunityId, quoteId, pos, currency, canEdit, dealOpen, layout = "card", acceptQuoteLabel }: {
  opportunityId: string; quoteId?: string; pos: CustomerPo[]; currency: string | null; canEdit: boolean; dealOpen: boolean;
  /** "header": one button in the record header (the PO number once recorded) that opens the PO and the form; no card. */
  layout?: "card" | "header";
  /** On a quote's header: the button label, and recording the PO also marks that quote accepted (the deal is already awarded by the PO). */
  acceptQuoteLabel?: string;
}) {
  const router = useRouter();
  const { toast } = useFeel();
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [value, setValue] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function openFile(id: string) {
    try {
      const res = await fetch(`/api/customer-pos/${id}/file`);
      const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !json.url) { toast({ text: json.error ?? "That file could not be opened.", tone: "error" }); return; }
      window.location.assign(json.url);
    } catch {
      toast({ text: "Could not reach the server. Try again.", tone: "error" });
    }
  }

  async function save() {
    setError("");
    if (!number.trim()) { setError("Enter the PO number."); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.set("po_number", number.trim());
      if (date) form.set("po_date", date);
      if (value.trim()) form.set("po_value", value.trim());
      if (quoteId) form.set("standard_quote_id", quoteId);
      if (file) form.set("file", file);
      const res = await fetch(`/api/opportunities/${opportunityId}/po`, { method: "POST", body: form });
      const json = (await res.json().catch(() => ({}))) as { error?: string; award?: string };
      if (!res.ok) { setError(json.error ?? "Could not record the PO."); return; }
      if (quoteId && acceptQuoteLabel) {
        const acc = await fetch(`/api/standard-quotes/${quoteId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "accepted" }) }).catch(() => null);
        if (!acc || !acc.ok) toast({ text: "PO recorded, but the quote could not be marked accepted.", tone: "error" });
      }
      toast({ text: json.award === "closed" ? "PO recorded. The deal is awarded." : "PO recorded.", tone: "success" });
      setOpen(false); setNumber(""); setValue(""); setFile(null);
      router.refresh();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const [latest, ...older] = pos;
  const poLines = latest ? (
    <div className={s.kv}>
      <span className={s.label}>PO</span>
      <span className={s.value}>{poLine({ ...latest, currency: latest.currency ?? currency })}</span>
      {latest.has_file && <button type="button" className={s.chip} onClick={() => openFile(latest.id)}>{`Open ${latest.file_name ?? "the PO file"}`}</button>}
      {older.length > 0 && <span className={s.stubNote}>{`${older.length} earlier PO${older.length === 1 ? "" : "s"}: ${older.map((p) => p.po_number).join(", ")}`}</span>}
    </div>
  ) : null;
  const form = (
    <>
      {error && <div role="alert" className={`${s.notice} ${s.noticeErr}`}>{error}</div>}
      <Field label="PO number" required><Input value={number} maxLength={80} onChange={(e) => setNumber(e.target.value)} /></Field>
      <Field label="PO date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="PO value"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
      <Field label="PO file" hint={`${PO_FILE_EXT.slice(0, 4).join(", ")} and more · max 15 MB`}>
        <input type="file" accept={PO_FILE_EXT.map((e) => `.${e}`).join(",")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </Field>
    </>
  );

  if (layout === "header") {
    if (!latest && !canEdit) return null;
    return (
      <>
        <Button variant="secondary" data-guide="deal.customer_po_add" style={{ minHeight: 44 }} onClick={() => setOpen(true)}>
          {latest ? `PO ${latest.po_number}` : acceptQuoteLabel ?? "Customer PO received"}
        </Button>
        {open && (
          <SidePanel
            title={latest ? "Customer PO" : acceptQuoteLabel ?? "Customer PO received"}
            onClose={() => setOpen(false)}
            footer={canEdit ? <Button variant="primary" loading={busy} onClick={save}>Record PO</Button> : undefined}
          >
            {poLines && <div data-guide="deal.customer_po">{poLines}</div>}
            {canEdit && (latest ? <div className={s.stubNote}>Record another PO</div> : null)}
            {canEdit && form}
          </SidePanel>
        )}
      </>
    );
  }

  return (
    <div className={s.stack} data-guide="deal.customer_po">
      {latest ? (
        <div className={s.kv}>
          <span className={s.label}>PO</span>
          <span className={s.value}>{poLine({ ...latest, currency: latest.currency ?? currency })}</span>
          {latest.has_file && <button type="button" className={s.chip} onClick={() => openFile(latest.id)}>{`Open ${latest.file_name ?? "the PO file"}`}</button>}
          {older.length > 0 && <span className={s.stubNote}>{`${older.length} earlier PO${older.length === 1 ? "" : "s"}: ${older.map((p) => p.po_number).join(", ")}`}</span>}
        </div>
      ) : (
        <span className={s.stubNote}>No PO recorded yet.</span>
      )}
      {canEdit && <div><Button variant={latest || !dealOpen ? "secondary" : "primary"} data-guide="deal.customer_po_add" onClick={() => setOpen(true)}>Customer PO received</Button></div>}
      {open && (
        <SidePanel
          title="Customer PO received"
          onClose={() => setOpen(false)}
          footer={<><Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Record PO</Button></>}
        >
          {error && <div role="alert" className={`${s.notice} ${s.noticeErr}`}>{error}</div>}
          <Field label="PO number" required><Input value={number} maxLength={80} onChange={(e) => setNumber(e.target.value)} /></Field>
          <Field label="PO date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="PO value"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
          <Field label="PO file" hint={`${PO_FILE_EXT.slice(0, 4).join(", ")} and more · max 15 MB`}>
            <input type="file" accept={PO_FILE_EXT.map((e) => `.${e}`).join(",")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        </SidePanel>
      )}
    </div>
  );
}
