"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import { Input, Textarea } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";

export default function SendPurchaseOrder({ poId, defaultRecipient, subject, body }: {
  poId: string; defaultRecipient: string; subject: string; body: string;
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
          <Field label="Message" info="The purchase order PDF is attached." style={{ marginBottom: 0 }}>
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} />
          </Field>
        </SidePanel>
      )}
    </>
  );
}
