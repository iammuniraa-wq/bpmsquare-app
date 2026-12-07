"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import type { EnquirySummary } from "@/lib/inbox/aiSummary";
import { INBOX_TIPS } from "@/lib/inbox/tips";
import Fold from "./Fold";
import s from "./inbox.module.css";

type State = { kind: "idle" } | { kind: "busy" } | { kind: "error"; text: string };

/**
 * The AI summary of an enquiry: labels and values only, the explanation (it is AI and can be wrong) behind the "i".
 * It is made once per email (the server caches it and bills it once): on open when nobody has asked for it yet, or on
 * the button when that failed. Every value is drawn as a React text child, so nothing the model returned is markup.
 */
export default function EnquirySummaryCard({ emailId, summary, canEdit }: { emailId: string; summary: EnquirySummary | null; canEdit: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<State>(summary || !canEdit ? { kind: "idle" } : { kind: "busy" });
  const started = useRef(false);

  async function run(retry = true) {
    setState({ kind: "busy" });
    try {
      const res = await fetch(`/api/inbox/emails/${emailId}/summary`, { method: "POST" });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 409 && retry) { setTimeout(() => router.refresh(), 4000); setState({ kind: "busy" }); return; }
      if (!res.ok) { setState({ kind: "error", text: json.error ?? "The summary could not be made." }); return; }
      setState({ kind: "idle" });
      router.refresh();
    } catch {
      setState({ kind: "error", text: "Could not reach the server. Try again." });
    }
  }

  useEffect(() => {
    if (started.current || summary || !canEdit) return;
    started.current = true;
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const title = <>AI summary <InfoTip label="AI summary">{INBOX_TIPS.aiSummary}</InfoTip></>;
  return (
    <Fold id="ai-summary" title={title} guide="inbox.ai_summary">
      {state.kind === "busy" && !summary && <div className={s.stubNote} role="status">Summarising…</div>}
      {state.kind === "error" && (
        <>
          <div role="alert" className={`${s.notice} ${s.noticeErr}`}>{state.text}</div>
          {canEdit && <Button variant="secondary" onClick={() => run(false)}>Try again</Button>}
        </>
      )}
      {!summary && state.kind === "idle" && canEdit && <Button variant="secondary" onClick={() => run(false)}>Summarise with AI</Button>}
      {summary && <SummaryRows summary={summary} />}
    </Fold>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className={s.kv}><span className={s.label}>{label}</span><span className={s.value}>{children}</span></div>;
}

function SummaryRows({ summary: x }: { summary: EnquirySummary }) {
  const who = [x.customer_name, x.company_name].filter(Boolean).join(" · ");
  return (
    <>
      {x.asked.length > 0 && (
        <Row label="Asked for">
          {x.asked.map((a, i) => <div key={i}>{[a.item, [a.quantity, a.unit].filter(Boolean).join(" ")].filter(Boolean).join(" · ")}</div>)}
        </Row>
      )}
      {x.project_name && <Row label="Project">{x.project_name}</Row>}
      {x.location && <Row label="Location">{x.location}</Row>}
      {who && <Row label="Customer">{who}</Row>}
      {x.dates.length > 0 && <Row label="Dates">{x.dates.map((d, i) => <div key={i}>{`${d.label}: ${d.date}`}</div>)}</Row>}
      {x.attachments.length > 0 && <Row label="Files">{x.attachments.map((a, i) => <div key={i}>{`${a.name} · ${a.seems_to_be}`}</div>)}</Row>}
      {x.missing.length > 0 && <Row label="To ask the customer">{x.missing.map((m, i) => <div key={i}>{m}</div>)}</Row>}
      {x.po.is_po && <Row label="Purchase order">{[x.po.po_number, x.po.po_date, x.po.po_value].filter(Boolean).join(" · ") || "Yes"}</Row>}
    </>
  );
}
