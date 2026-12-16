"use client";

import { useCallback, useEffect, useState } from "react";
import { useRichUi } from "@/lib/tenant-context";
import { ROUTES } from "@/lib/constants";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import { KIND_LABEL, type InteractionEntry, type InteractionsData } from "@/lib/tender/interactions/rules";
import TenderEmailPanel, { ClipIcon, type EmailStart } from "./TenderEmailPanel";
import { TENDER_TIPS } from "@/lib/tender/tips";
import s from "./InteractionsTab.module.css";

// The Interactions tab of a tender (KAMCO feedback slice 11): one timeline of the email exchanged with the client, and the email screen.
// Read-mostly: the client has no login to the app; replies reach the Inbox and are filed here by the Inbox. Mail text is drawn as text.

const SHOWN = 10;
const CLAMP_AT = 280;
const fmtStamp = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default function InteractionsTab({ opportunityId, canEdit, initial = null, onError, onNotice, onChanged }: {
  opportunityId: string;
  /** The caller may change the deal (the server decides anyway). */
  canEdit: boolean;
  /** Lets a server render (and its test) show the timeline without a request. The page never passes it. */
  initial?: InteractionsData | null;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onChanged?: () => void;
}) {
  const rich = useRichUi();
  const [data, setData] = useState<InteractionsData | null>(initial);
  const [loading, setLoading] = useState(initial === null);
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [composing, setComposing] = useState<EmailStart | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/opportunities/${opportunityId}/tender/interactions`, { cache: "no-store" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { onError(j.error ?? "Could not load the interactions"); return; }
      setData(j as InteractionsData);
    } catch {
      onError("Could not reach the server");
    } finally { setLoading(false); }
  }, [opportunityId, onError]);
  useEffect(() => { if (initial === null) void load(); }, [initial, load]);

  const entries = data?.entries ?? [];
  const rows = showAll ? entries : entries.slice(0, SHOWN);

  return (
    <div data-guide="tender.interactions" style={{ display: "flex", flexDirection: "column" }}>
      <div className={s.head}>
        {rich
          ? <span className={s.title}><InfoTip label="Emails">{TENDER_TIPS.interactions}</InfoTip></span>
          : <h2 className={`bpm-t-section ${s.title}`}>Interactions<InfoTip label="Interactions">{TENDER_TIPS.interactions}</InfoTip></h2>}
        <span className={s.spacer} />
        {canEdit && data && data.mailReady && data.bid && (
          <Button variant="primary" style={{ minHeight: 44 }} data-guide="tender.interactions.email_bid" onClick={() => setComposing("bid")}>Email the bid</Button>
        )}
        {canEdit && data && data.mailReady && (
          <Button variant={data.bid ? "secondary" : "primary"} style={{ minHeight: 44 }} data-guide="tender.interactions.compose" onClick={() => setComposing("new")}>New email</Button>
        )}
      </div>

      {data?.messagesPending && <div role="alert" data-guide="tender.interactions.pending" className={s.banner}>Sending from here needs a database update (migration 0241). Ask your administrator to apply it.</div>}
      {data && !data.messagesPending && !data.mailReady && canEdit && <div role="alert" data-guide="tender.interactions.no_mail" className={s.banner}>Email is not set up on this server.</div>}
      {loading && <div className={s.empty} role="status">Loading…</div>}
      {data && entries.length === 0 && <div className={s.empty} data-guide="tender.interactions.empty">Nothing has been exchanged with the client on this tender yet.{canEdit && data.mailReady ? (data.bid ? " Send the bid with Email the bid." : " Write the first email with New email.") : ""}</div>}

      {rows.length > 0 && (
        <div className={s.list} data-guide="tender.interactions.timeline">
          {rows.map((e) => <Entry key={e.key} e={e} expanded={!!open[e.key]} onToggle={() => setOpen((o) => ({ ...o, [e.key]: !o[e.key] }))} />)}
        </div>
      )}
      {!showAll && entries.length > SHOWN && (
        <div style={{ marginTop: 8 }}><Button variant="quiet" size="sm" style={{ minHeight: 44 }} data-guide="tender.interactions.show_all" onClick={() => setShowAll(true)}>Show all {entries.length}</Button></div>
      )}

      {composing && data && (
        <TenderEmailPanel
          opportunityId={opportunityId} start={composing} data={data} onClose={() => setComposing(null)}
          onSent={(message) => { setComposing(null); onError(""); onNotice(message); void load(); onChanged?.(); }}
        />
      )}
    </div>
  );
}

function Entry({ e, expanded, onToggle }: { e: InteractionEntry; expanded: boolean; onToggle: () => void }) {
  const long = (e.text?.length ?? 0) > CLAMP_AT || (e.text?.split("\n").length ?? 0) > 4;
  const who = e.direction === "in" ? (e.who ? `From ${e.who}` : "From the client") : e.who ? `${e.who}${e.to ? ` to ${e.to}` : ""}` : e.to ? `To ${e.to}` : "";
  return (
    <article className={s.item} data-direction={e.direction} data-kind={e.kind} data-guide="tender.interactions.entry">
      <div className={s.top}>
        <span className={s.chip} data-direction={e.direction}>{e.direction === "in" ? "Received" : "Sent"}</span>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{KIND_LABEL[e.kind]}</span>
        {e.version_no ? <span className={s.tag}>Bid version {e.version_no}</span> : null}
        {e.redirected && <span className={s.tag} data-tone="warn" data-guide="tender.interactions.redirected">Test inbox, not the client</span>}
        <time className={s.when} dateTime={e.at}>{fmtStamp(e.at)}</time>
      </div>
      {e.subject && <div className={s.subject}>{e.subject}</div>}
      {e.attachments && e.attachments.length > 0 && (
        <div className={s.files} data-guide="tender.interactions.attachments">
          {e.attachments.map((name) => <span key={name} className={s.file}><ClipIcon />{name}</span>)}
        </div>
      )}
      <div className={s.line}>{who}{e.direction === "in" && e.to ? ` to ${e.to}` : ""}</div>
      {e.text && <div className={`${s.text} ${long && !expanded ? s.clamped : ""}`}>{e.text}</div>}
      {!e.text && !e.inbox_id && (e.kind === "received" || e.kind === "reply" || e.kind === "source") && (
        <div className={s.line} data-guide="tender.interactions.kept">Text is kept in the Inbox<InfoTip label="Inbox mail">{TENDER_TIPS.interactionsInbox}</InfoTip></div>
      )}
      <div className={s.actions}>
        {long && <Button variant="quiet" size="sm" style={{ minHeight: 44 }} data-guide="tender.interactions.more" aria-expanded={expanded} onClick={onToggle}>{expanded ? "Show less" : "Show more"}</Button>}
        {e.inbox_id && <Button variant="secondary" size="sm" style={{ minHeight: 44 }} href={ROUTES.inboxMessage(e.inbox_id)} data-guide="tender.interactions.open_inbox">Open in the Inbox</Button>}
      </div>
    </article>
  );
}
