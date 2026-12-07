"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Select } from "@/components/ui/Input";
import SidePanel from "@/components/ui/SidePanel";
import { useFeel } from "@/components/FeelProvider";
import type { EnquiryPo } from "@/lib/inbox/aiSummary";
import { INBOX_TIPS } from "@/lib/inbox/tips";
import type { InboxAttachment } from "@/lib/inbox/types";
import { PO_FILE_EXT, isoDateOrNull, numberFromText } from "@/lib/sales/customerPo";
import s from "./inbox.module.css";

type Deal = { id: string; ref: string | null; title: string; stage: string };

const acceptable = (a: InboxAttachment) => (PO_FILE_EXT as readonly string[]).includes((a.ext ?? a.file_name.split(".").pop() ?? "").toLowerCase());

/**
 * "Attach as customer PO": this email is the customer's purchase order for one of the sender's open deals. The PO
 * number, date and value start from what the AI summary found (the person checks them); saving records the PO on the
 * deal, marks the deal awarded and keeps the chosen file there.
 */
export default function AttachCustomerPo({ emailId, deals, files, found, emphasise, disabled }: {
  emailId: string; deals: Deal[]; files: InboxAttachment[]; found: EnquiryPo | null; emphasise: boolean; disabled: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeel();
  const [open, setOpen] = useState(false);
  const usable = files.filter(acceptable);
  const [dealId, setDealId] = useState(deals[0]?.id ?? "");
  const [number, setNumber] = useState(found?.po_number ?? "");
  const [date, setDate] = useState(isoDateOrNull(found?.po_date) ?? "");
  const [value, setValue] = useState(String(numberFromText(found?.po_value) ?? ""));
  const [fileId, setFileId] = useState(usable.find((f) => f.ext === "pdf")?.id ?? usable[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (deals.length === 0) return null;

  // The summary can arrive after this mounted, so what it found is filled in when the panel opens (never over what was typed).
  function openPanel() {
    setNumber((v) => v || found?.po_number || "");
    setDate((v) => v || isoDateOrNull(found?.po_date) || "");
    setValue((v) => v || String(numberFromText(found?.po_value) ?? ""));
    setOpen(true);
  }

  async function save() {
    setError("");
    if (!dealId) { setError("Choose the deal."); return; }
    if (!number.trim()) { setError("Enter the PO number."); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/inbox/emails/${emailId}/po`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ opportunity_id: dealId, po_number: number.trim(), po_date: date || null, po_value: value || null, attachment_id: fileId || null }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; href?: string; award?: string };
      if (!res.ok) { setError(json.error ?? "Could not record the PO."); return; }
      toast({ text: json.award === "closed" ? "PO recorded. The deal is awarded." : "PO recorded on the deal.", tone: "success" });
      setOpen(false);
      router.push(json.href ?? "/pipeline");
      router.refresh();
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant={emphasise ? "primary" : "secondary"} disabled={disabled} data-guide="inbox.attach_po" onClick={openPanel}>Attach as customer PO</Button>
      {open && (
        <SidePanel
          title="Attach as customer PO"
          onClose={() => setOpen(false)}
          footer={<><Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Record PO</Button></>}
        >
          <div className="bpm-label-row"><span className={s.stubNote}>Marks the deal awarded.</span><InfoTip label="Customer PO">{INBOX_TIPS.attachPo}</InfoTip></div>
          {error && <div role="alert" className={`${s.notice} ${s.noticeErr}`}>{error}</div>}
          <Field label="Deal" required>
            <Select value={dealId} onChange={(e) => setDealId(e.target.value)}>
              {deals.map((d) => <option key={d.id} value={d.id}>{`${d.ref ? `${d.ref} · ` : ""}${d.title}`}</option>)}
            </Select>
          </Field>
          <Field label="PO number" required><Input value={number} maxLength={80} onChange={(e) => setNumber(e.target.value)} /></Field>
          <Field label="PO date"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="PO value"><Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
          <Field label="PO file">
            <Select value={fileId} onChange={(e) => setFileId(e.target.value)}>
              <option value="">No file</option>
              {usable.map((f) => <option key={f.id} value={f.id}>{f.file_name}</option>)}
            </Select>
          </Field>
        </SidePanel>
      )}
    </>
  );
}
