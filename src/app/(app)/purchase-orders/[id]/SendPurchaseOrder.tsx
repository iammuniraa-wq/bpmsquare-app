"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import { Input, Textarea } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { PO_EMAIL_ACCEPT, PO_EMAIL_MAX_FILES, extraFilesProblem, fmtFileSize } from "@/lib/purchaseOrders/emailAttachments";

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
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState("");
  const picker = useRef<HTMLInputElement>(null);

  function addFiles(list: FileList | null) {
    const next = [...files, ...Array.from(list ?? [])];
    const problem = extraFilesProblem(next);
    setFileError(problem ?? "");
    if (!problem) setFiles(next);
    if (picker.current) picker.current.value = "";
  }

  async function send() {
    if (!email.trim()) { setError("Enter a recipient email address."); return; }
    setSending(true);
    setError("");
    const form = new FormData();
    form.set("email", email.trim());
    form.set("subject", subj);
    form.set("body", text);
    for (const f of files) form.append("files", f);
    const res = await fetch(`/api/purchase-orders/${poId}/email`, { method: "POST", body: form }).catch(() => null);
    setSending(false);
    const json = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) { setError(json.error ?? "Failed to send email"); return; }
    toast({ text: `Sent to ${json.sentTo}`, tone: "success" });
    setOpen(false);
    setFiles([]);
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
          <Field label="Attachments" info="The purchase order PDF is made fresh when you send. Add up to five more files, under 4 MB together." error={fileError} style={{ marginBottom: 0 }}>
            <div style={{ display: "grid", gap: 8 }}>
              <a href={`/api/purchase-orders/${poId}/pdf`} target="_blank" rel="noopener noreferrer" data-guide="po-email-attachment" style={chip}>
                <FileIcon />
                <span style={chipName}>{filename}</span>
                <span style={{ color: "var(--muted)", fontSize: 13 }}>View</span>
              </a>
              {files.map((f, i) => (
                <div key={`${f.name}-${i}`} style={chip}>
                  <FileIcon />
                  <span style={chipName}>{f.name}</span>
                  <span style={{ color: "var(--muted)", fontSize: 13 }}>{fmtFileSize(f.size)}</span>
                  <button type="button" aria-label={`Remove ${f.name}`} onClick={() => { setFiles(files.filter((_, j) => j !== i)); setFileError(""); }}
                    style={{ minWidth: 44, minHeight: 44, border: 0, background: "transparent", color: "var(--muted)", cursor: "pointer", fontSize: 18, lineHeight: 1 }}>×</button>
                </div>
              ))}
              <input ref={picker} type="file" multiple accept={PO_EMAIL_ACCEPT} hidden onChange={(e) => addFiles(e.target.files)} />
              {files.length < PO_EMAIL_MAX_FILES && (
                <div><Button variant="secondary" data-guide="po-email-attach" onClick={() => picker.current?.click()}>+ Attach files</Button></div>
              )}
            </div>
          </Field>
        </SidePanel>
      )}
    </>
  );
}

const chip: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, minHeight: 44, padding: "6px 10px 6px 12px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--surface-subtle)", color: "inherit", textDecoration: "none" };
const chipName: React.CSSProperties = { flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600 };

function FileIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 14h6M9 17h4" />
    </svg>
  );
}
