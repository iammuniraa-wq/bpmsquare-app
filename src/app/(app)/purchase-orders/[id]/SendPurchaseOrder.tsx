"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import { Input, Textarea } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";

export default function SendPurchaseOrder({ poId, defaultRecipient, subject, body, filename }: {
  poId: string; defaultRecipient: string; subject: string; body: string; filename: string;
}) {
  const router = useRouter();
  const { toast } = useFeel();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(defaultRecipient);
  const [subj, setSubj] = useState(subject);
  const [text, setText] = useState(body);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    if (!email.trim()) { setError("Enter a recipient email address."); return; }
    setSending(true);
    setError("");
    const res = await fetch(`/api/purchase-orders/${poId}/email`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.trim(), subject: subj, body: text }),
    }).catch(() => null);
    setSending(false);
    const json = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) { setError(json.error ?? "Failed to send email"); return; }
    toast({ text: `Sent to ${json.sentTo}`, tone: "success" });
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>Send by email</Button>
      {open && (
        <SidePanel title="Email purchase order" onClose={() => setOpen(false)}
          footer={<Button variant="primary" loading={sending} onClick={send}>Send email</Button>}>
          <Field label="To" error={error}><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Subject"><Input value={subj} onChange={(e) => setSubj(e.target.value)} /></Field>
          <Field label="Message">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} />
          </Field>
          <Field label="Attachment" info="The PDF is made fresh when you send, so it carries the latest lines, terms and approvals." style={{ marginBottom: 0 }}>
            <a
              href={`/api/purchase-orders/${poId}/pdf`} target="_blank" rel="noopener noreferrer" data-guide="po-email-attachment"
              style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44, padding: "8px 12px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--surface-subtle)", color: "inherit", textDecoration: "none" }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 14h6M9 17h4" />
              </svg>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600 }}>{filename}</span>
              <span style={{ color: "var(--muted)", fontSize: 13 }}>View</span>
            </a>
          </Field>
        </SidePanel>
      )}
    </>
  );
}
