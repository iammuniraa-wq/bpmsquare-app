"use client";

import { useCallback, useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import { CARD_SURFACE } from "@/components/ui/Card";
import { Textarea } from "@/components/ui/Input";
import { filesChecked, hasTechnical, type SubmissionCheck, type SubmitIssue } from "@/lib/tender/technical/rules";
import type { TechnicalResult } from "@/lib/tender/technical/types";
import { BID_PENDING_LINE, BID_TIPS } from "@/lib/tender/technical/tips";
import { bidFetch } from "./api";
import type { BidStore } from "./useBidWorkspace";
import type { ReadyWorkspace } from "./Gate";
import { fileHref, personName, shortDate, type BidFocus } from "./view";
import { Chip, ErrorLine, IconDot, Segmented } from "./kit";
import s from "./technical.module.css";

// The envelopes above the bid content of a technical bid. The technical one is driven by GET /submission (the same rule every sending route
// enforces); the commercial one says what the tender already knows about its price. Nothing here sends anything.

/** What the page already knows about the commercial side. */
export type CommercialFacts = {
  hasBoq: boolean;
  lines: number;
  unpriced: number;
  /** null = bid decisions are not in use here. */
  approvedGo: boolean | null;
  guarantee: { recorded: boolean; submitted: boolean };
};

const RESULTS: { id: TechnicalResult; label: string }[] = [{ id: "pending", label: "Waiting" }, { id: "passed", label: "Passed" }, { id: "failed", label: "Failed" }];

function Row({ state, title, detail, children }: { state: "ok" | "bad" | "warn"; title: string; detail?: string; children?: React.ReactNode }) {
  return (
    <div className={`${s.row} ${s.keep}`} data-state={state}>
      <IconDot icon={state === "ok" ? "check" : state === "bad" ? "x" : "alert"} tone={state === "ok" ? "good" : state === "bad" ? "bad" : "warn"} />
      <div className={s.grow}><div className={s.title}>{title}</div>{detail && <div className={s.sub}>{detail}</div>}</div>
      {children}
    </div>
  );
}

function Envelope({ number, title, info, pill, second, children, guide }: { number: string; title: string; info: string; pill: React.ReactNode; second?: boolean; children: React.ReactNode; guide: string }) {
  return (
    <section className="bpm-card" data-guide={guide} style={{ ...CARD_SURFACE, borderTopWidth: 4, borderTopColor: second ? "var(--purple)" : "var(--blue)", padding: 16, minWidth: 0 }}>
      <div className={s.bar} style={{ alignItems: "flex-start", marginBottom: 6 }}>
        <div>
          <div className={s.label} style={{ color: second ? "var(--purpleink)" : "var(--blueink)" }}>{number}</div>
          <span style={{ display: "inline-flex", alignItems: "center" }}><h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{title}</h2><InfoTip label={title}>{info}</InfoTip></span>
        </div>
        {pill}
      </div>
      {children}
    </section>
  );
}

export default function SubmissionPanel({ opportunityId, store, pending = false, mayOverride, today, commercial, onGo, initialCheck = null }: {
  opportunityId: string;
  store: BidStore;
  pending?: boolean;
  /** A workspace admin or the deal owner; the server decides again. */
  mayOverride: boolean;
  today: string;
  commercial: CommercialFacts;
  onGo: (to: BidFocus) => void;
  /** Lets a server render show the envelopes. The page never passes it. */
  initialCheck?: SubmissionCheck | null;
}) {
  const w = store.data;
  const technical = !!w && !w.pending && hasTechnical(w.setup);
  const [check, setCheck] = useState<SubmissionCheck | null>(initialCheck);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [overriding, setOverriding] = useState(false);
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    const res = await bidFetch<SubmissionCheck>(opportunityId, "/submission");
    if (res.ok) setCheck(res.data);
    else setError(res.error);
  }, [opportunityId]);

  // The check is re-read whenever the technical bid itself was re-read.
  useEffect(() => { if (technical && !initialCheck) void load(); }, [technical, w, initialCheck, load]);

  if (pending || w?.pending) return <div className={s.tech} style={{ marginBottom: 14 }}><div role="alert" data-guide="tender.bid.pending" className={`${s.banner} ${s.warn}`}>{BID_PENDING_LINE}</div></div>;
  if (!w) return store.loadError ? <div className={s.tech} style={{ marginBottom: 14 }}><ErrorLine message={store.loadError} /></div> : null;
  if (!technical) return null;

  const workspace = w as ReadyWorkspace;
  const setup = workspace.setup;
  const both = setup.ask === "both";
  const answers = workspace.files.filter((f) => f.kind === "answer" && f.state !== "uploading");
  const checked = filesChecked(setup, workspace.files);

  async function post(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setError("");
    const res = await bidFetch(opportunityId, "/submission", "POST", body);
    if (!res.ok) setError(res.error);
    await store.reload();
    setBusy(false);
    return res.ok;
  }

  const fix = (issue: SubmitIssue) => {
    const go = (label: string, to: BidFocus) => <Button variant="secondary" size="sm" data-guide={`tender.bid.fix_${issue.code}`} aria-label={`${label}: ${issue.title}`} onClick={() => onGo(to)}>{label}</Button>;
    if (issue.code === "no_requirements") return go("Add", { tab: "technical", view: "requirements" });
    if (issue.code === "mandatory_open") return go("Show", { tab: "technical", view: "requirements", filter: "mandatory" });
    if (issue.code === "others_open") return go("Show", { tab: "technical", view: "requirements", filter: "all" });
    if (setup.size !== "complex") return null;
    if (issue.code === "unreadable_files") return go("See files", { tab: "breakdown", section: "documents" });
    if (issue.code === "suggestions_waiting") return go("Decide", { tab: "breakdown", section: "suggestions" });
    return null;
  };

  const issueRow = (issue: SubmitIssue, state: "bad" | "warn") => (
    <div key={issue.code} className={s.issue}>
      <Row state={state} title={issue.title} detail={issue.detail}>{fix(issue)}</Row>
      {issue.code === "files_unchecked" && (
        <div style={{ padding: "6px 0 10px 46px" }}>
          {answers.map((f) => <div key={f.id}><a className={s.link} href={fileHref(opportunityId, f.id)} target="_blank" rel="noopener noreferrer">{f.name}</a></div>)}
          {workspace.can_edit && (
            <div className={s.actions}>
              <Button variant="primary" loading={busy} data-guide="tender.bid.files_checked" onClick={() => void post({ op: "files_checked", value: true })}>I checked the files: no prices</Button>
              <InfoTip label="Files checked">{BID_TIPS.filesChecked}</InfoTip>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const blockers = check?.blockers ?? [];
  const warnings = check?.warnings ?? [];
  const pill = !check ? <Chip label="Checking" />
    : check.overridden ? <Chip tone="warn" label="Overridden" />
    : blockers.length ? <Chip tone="bad" label={`${blockers.length} ${blockers.length === 1 ? "blocker" : "blockers"}`} />
    : warnings.length ? <Chip tone="warn" label={`${warnings.length} to finish`} />
    : <Chip tone="good" label="Ready" />;

  const priced = !commercial.hasBoq || commercial.unpriced > 0;
  const guaranteeOpen = commercial.guarantee.recorded && !commercial.guarantee.submitted;
  const commercialOpen = [priced, commercial.approvedGo === false, guaranteeOpen].filter(Boolean).length;
  const open = (label: string, to: BidFocus, what: string) => <Button variant="secondary" size="sm" data-guide="tender.bid.commercial_open" aria-label={`${label}: ${what}`} onClick={() => onGo(to)}>{label}</Button>;

  return (
    <div className={s.tech} data-guide="tender.bid.envelopes" style={{ marginBottom: 14 }}>
      <ErrorLine message={error} />
      <div className={s.even}>
        <Envelope number={both ? "Envelope 1" : "Envelope"} title="Technical bid" info={BID_TIPS.envelopeTechnical} pill={pill} guide="tender.bid.envelope_technical">
          <div className={s.rows}>
            {blockers.map((i) => issueRow(i, "bad"))}
            {warnings.map((i) => issueRow(i, "warn"))}
            {check && !blockers.some((i) => i.code === "mandatory_open" || i.code === "no_requirements") && <Row state="ok" title="Every mandatory requirement is ready" />}
            {check && answers.length > 0 && checked && (
              <Row state="ok" title="Attached files checked for prices" detail={setup.files_checked_by ? `${personName(workspace.people, setup.files_checked_by)}${setup.files_checked_at ? `, ${shortDate(setup.files_checked_at, today)}` : ""}` : undefined}>
                {workspace.can_edit && <Button variant="quiet" size="sm" disabled={busy} data-guide="tender.bid.files_unchecked" onClick={() => void post({ op: "files_checked", value: false })}>Undo</Button>}
              </Row>
            )}
            {check && setup.size === "complex" && <Row state="ok" title="Internal review and risks are left out" detail="Nothing internal goes to the client" />}
          </div>

          {check?.overridden && (
            <div className={`${s.banner} ${s.warn}`} data-guide="tender.bid.overridden" style={{ marginTop: 10 }}>
              <span className={s.grow}>
                <strong>Sending is allowed anyway.</strong> {setup.override_reason}
                {setup.override_by ? ` (${personName(workspace.people, setup.override_by)}${setup.override_at ? `, ${shortDate(setup.override_at, today)}` : ""})` : ""}
              </span>
              {mayOverride && workspace.can_edit && <Button variant="secondary" size="sm" disabled={busy} data-guide="tender.bid.override_clear" onClick={() => void post({ op: "clear_override" })}>Remove override</Button>}
            </div>
          )}
          {check?.blocked && (
            <div role="alert" className={`${s.banner} ${s.warn}`} style={{ marginTop: 10 }}>
              Sending is blocked until the {blockers.length === 1 ? "blocker is" : `${blockers.length} blockers are`} cleared.
            </div>
          )}
          {check?.blocked && mayOverride && workspace.can_edit && (
            overriding ? (
              <div style={{ marginTop: 10 }}>
                <Field label="Why send anyway" info={BID_TIPS.override} guide="tender.bid.override_reason" required style={{ marginBottom: 8 }}><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                <div className={s.actions}>
                  <Button variant="danger" loading={busy} disabled={!reason.trim()} data-guide="tender.bid.override_save" onClick={() => void post({ op: "override", reason: reason.trim() }).then((ok) => { if (ok) { setOverriding(false); setReason(""); } })}>Allow sending</Button>
                  <Button variant="secondary" disabled={busy} onClick={() => setOverriding(false)}>Cancel</Button>
                </div>
              </div>
            ) : (
              <div className={s.actions} style={{ marginTop: 10 }}>
                <Button variant="secondary" data-guide="tender.bid.override" onClick={() => setOverriding(true)}>Send anyway</Button>
                <InfoTip label="Send anyway">{BID_TIPS.override}</InfoTip>
              </div>
            )
          )}

          <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 6 }}>
            <div className={s.label}>Technical result<InfoTip label="Technical result">{BID_TIPS.technicalResult}</InfoTip></div>
            {workspace.can_edit ? (
              <Segmented<TechnicalResult> label="Technical result" guide="tender.bid.technical_result" items={RESULTS} value={setup.technical_result} onChange={(result) => { if (result !== setup.technical_result && !busy) void post({ op: "technical_result", result }); }} />
            ) : (
              <span>{RESULTS.find((x) => x.id === setup.technical_result)?.label}</span>
            )}
          </div>
        </Envelope>

        {both && (
          <Envelope number="Envelope 2" title="Commercial bid" info={BID_TIPS.envelopeCommercial} second guide="tender.bid.envelope_commercial"
            pill={commercialOpen ? <Chip tone="warn" label={`${commercialOpen} to finish`} /> : <Chip tone="good" label="Ready" />}>
            <div className={s.rows}>
              {!commercial.hasBoq ? (
                <Row state="warn" title="No bill of quantities yet">{open("Open", { tab: "boq" }, "bill of quantities")}</Row>
              ) : commercial.unpriced > 0 ? (
                <Row state="warn" title={`${commercial.unpriced} of ${commercial.lines} BOQ lines have no price`}>{open("Show", { tab: "boq", unpriced: true }, "lines without a price")}</Row>
              ) : (
                <Row state="ok" title={`All ${commercial.lines} BOQ lines are priced`} />
              )}
              {commercial.approvedGo !== null && (commercial.approvedGo
                ? <Row state="ok" title="Go decision approved" />
                : <Row state="warn" title="No approved go decision">{open("Open", { tab: "overview" }, "bid decision")}</Row>)}
              {commercial.guarantee.recorded && (commercial.guarantee.submitted
                ? <Row state="ok" title="Bid guarantee submitted" />
                : <Row state="warn" title="Bid guarantee not submitted">{open("Open", { tab: "overview" }, "bid guarantee")}</Row>)}
            </div>
          </Envelope>
        )}
      </div>
    </div>
  );
}
