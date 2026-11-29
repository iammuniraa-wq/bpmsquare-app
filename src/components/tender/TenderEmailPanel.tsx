"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import { Input, Textarea } from "@/components/ui/Input";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { EMAIL_DOCUMENTS, SEND_DOCUMENT_LABEL, isEmailAddress, type EmailDocument } from "@/lib/tender/bids/rules";
import { MESSAGE_LIMITS, type EmailPreview, type InteractionsData } from "@/lib/tender/interactions/rules";
import { TENDER_TIPS } from "@/lib/tender/tips";
import s from "./TenderEmailPanel.module.css";

// The ONE screen that writes to the client from a tender (a side panel, a bottom sheet on a phone): write the email, tick the tender's
// own files, see it as the client will see it, then send. Send is offered only on the preview. The preview is the server's, built by the
// code that sends, so the sender, the message, the file names and a redirect to a test inbox are what will really happen. The Bid tab
// opens it after a bid is submitted or revised; the Interactions tab opens it for the bid or for a new email.

export type EmailStart = "bid" | "new";
type StartData = Pick<InteractionsData, "suggested" | "subject" | "bid" | "messagesPending" | "mailReady">;

const DOC_GUIDE: Record<EmailDocument, string> = { priced_boq: "tender.bid.email_priced", answer_sheet: "tender.bid.email_answer" };
const EXPORT_KIND: Record<EmailDocument, string> = { priced_boq: "priced", answer_sheet: "answer" };
export const fileSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
/** The message drawn on white, as a mail client draws it, whatever the app's theme is. */
const mailDocument = (html: string) => `<!doctype html><meta charset="utf-8"><base target="_blank"><body style="margin:0;padding:14px;background:white">${html}</body>`;

export function ClipIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}

export default function TenderEmailPanel({ opportunityId, start, data = null, onClose, onSent }: {
  opportunityId: string;
  start: EmailStart;
  /** What the Interactions tab already read; absent, the panel reads it itself. */
  data?: StartData | null;
  onClose: () => void;
  onSent: (message: string) => void;
}) {
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState("");
  const [suggested, setSuggested] = useState<string[]>([]);
  const [changedSince, setChangedSince] = useState(false);
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [documents, setDocuments] = useState<readonly EmailDocument[]>(start === "bid" ? ["priced_boq"] : []);
  const [preview, setPreview] = useState<EmailPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Writing and previewing share one scrolling panel: each step starts at its top, where the sender, the recipient and a redirect warning are.
  const topRef = useRef<HTMLDivElement>(null);
  const toTop = useCallback(() => { topRef.current?.scrollIntoView({ block: "start" }); }, []);
  useEffect(() => { toTop(); }, [preview, toTop]);

  const fill = useCallback((d: StartData) => {
    setSuggested(d.suggested);
    setTo((v) => v || (d.suggested[0] ?? ""));
    const bid = start === "bid" ? d.bid ?? null : null;
    setSubject(bid ? bid.subject : d.subject);
    setBody(bid ? bid.body : "");
    setChangedSince(!!bid?.changed_since);
    setBlocked(d.messagesPending ? "Sending from here needs a database update (migration 0241). Ask your administrator to apply it." : d.mailReady ? "" : "Email is not set up on this server.");
    setReady(true);
  }, [start]);

  // Read once, when the panel opens: a later reload of the page must never overwrite what the person has typed.
  const [given] = useState(data);
  useEffect(() => {
    if (given) { fill(given); return; }
    let live = true;
    void (async () => {
      try {
        const res = await fetch(`/api/opportunities/${opportunityId}/tender/interactions`, { cache: "no-store" });
        const j = await res.json().catch(() => ({}));
        if (!live) return;
        if (!res.ok) { setError(j.error ?? "Could not prepare the email"); return; }
        fill(j as InteractionsData);
      } catch { if (live) setError("Could not reach the server"); }
    })();
    return () => { live = false; };
  }, [opportunityId, given, fill]);

  async function call(isPreview: boolean) {
    setError("");
    if (!isEmailAddress(to)) { setError("Enter a valid email address"); return null; }
    if (!subject.trim()) { setError("Write a subject"); return null; }
    if (!body.trim()) { setError("Write the message"); return null; }
    setBusy(true);
    try {
      const res = await fetch(`/api/opportunities/${opportunityId}/tender/interactions`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to: to.trim(), subject, body, documents, ...(isPreview ? { preview: true } : {}) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? (isPreview ? "Could not show the preview" : "Could not send the email")); return null; }
      return j;
    } catch {
      setError(isPreview ? "Could not reach the server" : "Could not reach the server. Check Interactions before you send again.");
      return null;
    } finally { setBusy(false); }
  }

  async function showPreview() {
    const j = await call(true);
    if (j?.preview) setPreview(j.preview as EmailPreview);
  }

  async function send() {
    const j = await call(false);
    if (!j) return;
    const intended = Array.isArray(j.intended) ? j.intended.join(", ") : to.trim();
    onSent(j.redirected ? `Email sent to the workspace test inbox (addressed to ${intended}).` : `Email sent to ${intended}.`);
  }

  const wide: React.CSSProperties = { flex: "1 1 160px", minHeight: 44 };
  const title = start === "bid" ? "Email the bid to the client" : "New email";

  return (
    <SidePanel
      title={preview ? "Preview" : title} label={title} onClose={onClose}
      subtitle={<span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>{preview ? "Nothing is sent until you press Send" : "To the client"}<InfoTip label={title}>{start === "bid" ? TENDER_TIPS.sendByEmail : TENDER_TIPS.interactionsCompose}</InfoTip></span>}
      footer={
        <div data-guide="tender.bid.email_footer" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {preview ? (
            <>
              <Button variant="primary" loading={busy} data-guide={start === "bid" ? "tender.bid.email_send" : "tender.interactions.send"} style={wide} onClick={() => void send()}>Send email</Button>
              <Button variant="secondary" disabled={busy} data-guide="tender.bid.email_back" style={wide} onClick={() => { setError(""); setPreview(null); }}>Back to edit</Button>
            </>
          ) : (
            <>
              <Button variant="primary" loading={busy} disabled={!ready || !!blocked} data-guide="tender.bid.email_preview" style={wide} onClick={() => void showPreview()}>Preview email</Button>
              <Button variant="secondary" disabled={busy} data-guide={start === "bid" ? "tender.bid.email_cancel" : "tender.interactions.cancel"} style={wide} onClick={onClose}>{start === "bid" ? "Not now" : "Cancel"}</Button>
            </>
          )}
        </div>
      }
    >
      <div ref={topRef} className={s.stack} data-guide="tender.bid.email_form">
        {error && <div role="alert" className={s.error}>{error}</div>}
        {blocked && <div role="alert" className={s.warn}>{blocked}</div>}
        {!ready && !error && <div role="status" className={s.quiet}>Preparing the email…</div>}

        {ready && !preview && (
          <>
            {changedSince && <div role="status" data-guide="tender.bid.email_changed" className={s.warn}>The prices changed after this bid version was submitted. The attached files have the prices as they are now.</div>}
            <Field label="To" required guide={start === "bid" ? "tender.bid.email_to" : "tender.interactions.to"}>
              <Input type="email" inputMode="email" autoComplete="off" list="tender-email-to" value={to} onChange={(e) => setTo(e.target.value)} maxLength={MESSAGE_LIMITS.toMax} style={{ minHeight: 44 }} />
            </Field>
            {suggested.length > 0 && <datalist id="tender-email-to">{suggested.map((a) => <option key={a} value={a} />)}</datalist>}
            <Field label="Subject" required guide="tender.interactions.subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={MESSAGE_LIMITS.subjectMax} style={{ minHeight: 44 }} /></Field>
            <Field label="Message" required guide="tender.interactions.body"><Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={MESSAGE_LIMITS.bodyMax} style={{ minHeight: 240 }} /></Field>
            <fieldset data-guide="tender.bid.email_documents" disabled={busy} className={s.fieldset}>
              <legend className={s.legend}>Attach</legend>
              {EMAIL_DOCUMENTS.map((d) => (
                <div key={d} className={s.docRow}>
                  <label data-guide={DOC_GUIDE[d]} className={s.docLabel}>
                    <input type="checkbox" checked={documents.includes(d)} onChange={(e) => setDocuments(EMAIL_DOCUMENTS.filter((x) => (x === d ? e.target.checked : documents.includes(x))))} style={{ width: 20, height: 20 }} />
                    {SEND_DOCUMENT_LABEL[d]}
                  </label>
                  <a className={s.open} href={`/api/opportunities/${opportunityId}/boq/export?kind=${EXPORT_KIND[d]}`} aria-label={`Download ${SEND_DOCUMENT_LABEL[d]} to check it`}>Download to check</a>
                </div>
              ))}
            </fieldset>
          </>
        )}

        {preview && (
          <>
            {preview.redirected_to && <div role="status" data-guide="tender.bid.email_redirect" className={s.warn}>This workspace sends to its test inbox, <b>{preview.redirected_to}</b>. The client will not receive it. Below is the email as the client would see it.</div>}
            {preview.warnings.map((w) => <div key={w} role="status" className={s.warn}>{w}</div>)}
            <div className={s.mail} data-guide="tender.bid.email_shown">
              <dl className={s.head}>
                <dt>From</dt><dd>{preview.from}</dd>
                <dt>To</dt><dd>{preview.to}</dd>
                <dt>Subject</dt><dd className={s.subject}>{preview.subject}</dd>
              </dl>
              <div className={s.files} data-guide="tender.bid.email_attached">
                {preview.attachments.length === 0 && <span className={s.quiet}>No attachments</span>}
                {preview.attachments.map((a) => <span key={a.name} className={s.file}><ClipIcon />{a.name}<span className={s.quiet}>{fileSize(a.bytes)}</span></span>)}
              </div>
              <iframe className={s.frame} title="Email message" sandbox="" srcDoc={mailDocument(preview.html)} onLoad={toTop} />
            </div>
          </>
        )}
      </div>
    </SidePanel>
  );
}
