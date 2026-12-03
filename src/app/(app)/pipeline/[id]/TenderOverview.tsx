"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import { ROUTES } from "@/lib/constants";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Select, Textarea } from "@/components/ui/Input";
import SettingsSection from "@/components/settings/SettingsSection";
import BondChip from "@/components/tender/BondChip";
import BondRelease from "@/components/tender/BondRelease";
import OutcomeSection from "@/components/tender/OutcomeSection";
import { amountText } from "@/lib/tender/amountText";
import TenderStatStrip from "@/components/tender/TenderStatStrip";
import { toneTokens } from "@/lib/ui/tone";
import { BOND_STATUS_LABEL, BOND_STEPS, guaranteeRecorded } from "@/lib/tender/bond";
import { TENDER_PORTALS, TENDER_PORTAL_LABEL } from "@/lib/tender/rules";
import { OPPORTUNITY_SOURCES, OPPORTUNITY_SOURCE_LABEL, TEAM_ROLES, TEAM_ROLE_LABEL, type TeamRole } from "@/lib/sales/opportunity";
import { TENDER_TIPS } from "@/lib/tender/tips";
import { changedKeys, markSaved, overviewBaseline, overviewPatches, rebaseForm, toLocalInput, type OverviewForm } from "@/lib/tender/overviewSave";
import type { ApprovalView } from "@/lib/tender/approval";
import type { OutcomeData } from "@/lib/tender/outcome";
import type { OverdueSummary } from "@/lib/tender/calls";
import type { TenderView } from "@/lib/tender/views";

type Member = { user_id: string; name: string | null; email: string | null };

const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");

const money = (amount: number | null, currency: string | null) =>
  amount == null ? "" : `${currency ?? ""} ${amountText(amount)}`.trim();

/**
 * The Overview of a tender deal (redesign step 1, docs/design/gcc-tender-deals.md section 21): what the client asked for, the
 * documents, the open work and the bid guarantee, one block each. The blocks are collapsible and remember how they were left; on a
 * phone the first and the open-work block start open, the documents and the guarantee closed. The bid decision and the bid end date
 * live in the header. The tab has one Save: a bar that shows while something is unsaved and sends only the changed fields, to
 * /api/opportunities/[id] (deal fields) and .../tender (tender fields). The guarantee state and Release act at once (.../tender/bond).
 */
export default function TenderOverview({
  opportunityId, deal, tender, approval, accounts, members, contacts, currentUserId, nowIso, timezone, finished, sourceEmail,
  outcome, overdue, unpricedLines, noBoq = false, canEdit, fmt, onError, onNotice, onOpenHistory,
}: {
  opportunityId: string;
  deal: { ref: string | null; title: string; description: string; contact_id: string; owner_id: string; source: string; team: { user_id: string; role: string }[]; created_at: string; closed_at: string | null };
  tender: TenderView;
  /** null while migration 0221 is pending. */
  approval: ApprovalView | null;
  accounts: { id: string; name: string }[];
  members: Member[];
  contacts: { id: string; name: string }[];
  currentUserId: string;
  nowIso: string;
  timezone: string;
  /** The bid is in or the tender is closed: the bid end date is a date, not a countdown. */
  finished: boolean;
  /** The source email and its files, drawn by the server (renders nothing when the deal did not come from an email). */
  sourceEmail?: React.ReactNode;
  outcome?: OutcomeData | null;
  overdue?: OverdueSummary | null;
  onOpenHistory?: () => void;
  /** Saved lines still without a price (the lines are already on the page, so this costs no query). */
  unpricedLines: number;
  /** A technical-only bid has no bill of quantities, so Open work says nothing about prices. */
  noBoq?: boolean;
  /** The caller may change the deal (edit access to the Pipeline); the server decides anyway. */
  canEdit: boolean;
  fmt?: (n: number) => string;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [saveError, setSaveError] = useState("");
  // The browser's own zone is only known after mount; reading it during render would make the server and client pages differ.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const serverKey = JSON.stringify(overviewBaseline(deal, tender, mounted ? toLocalInput(tender.closing_at) : ""));
  const serverBase = useMemo(() => JSON.parse(serverKey) as OverviewForm, [serverKey]);
  // `base` is what the server holds; `form` is what the inputs show. A field is unsaved while the two differ.
  const [{ form, base }, setEdit] = useState({ form: serverBase, base: serverBase });
  const setForm = (next: (f: OverviewForm) => OverviewForm) => setEdit((s) => ({ ...s, form: next(s.form) }));
  // A refresh of the page (this Save, the guarantee state, Release, the outcome) must not wipe what is being typed.
  useEffect(() => { setEdit((s) => ({ form: rebaseForm(s.form, s.base, serverBase), base: serverBase })); }, [serverBase]);
  const dirty = changedKeys(form, base).length > 0;

  const set = (k: keyof OverviewForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  /** null when the request went through, the server's message otherwise. */
  async function request(url: string, method: string, body: Record<string, unknown>): Promise<string | null> {
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) return null;
      const j = await res.json().catch(() => ({}));
      return j.error ?? "Could not save";
    } catch { return "Could not save"; }
  }

  async function send(url: string, method: string, body: Record<string, unknown>): Promise<boolean> {
    const problem = await request(url, method, body);
    if (problem) onError(problem);
    return problem === null;
  }

  function saveAll() {
    const sent = form;
    const { tender: tenderPatch, deal: dealPatch } = overviewPatches(sent, base);
    startTransition(async () => {
      onError(""); onNotice(""); setSaveError("");
      let problem: string | null = null;
      let saved = false;
      for (const [patch, url] of [[tenderPatch, `/api/opportunities/${opportunityId}/tender`], [dealPatch, `/api/opportunities/${opportunityId}`]] as const) {
        if (!patch) continue;
        problem = await request(url, "PATCH", patch.body);
        if (problem) break;
        saved = true;
        setEdit((s) => ({ ...s, base: markSaved(s.base, sent, patch.keys) }));
      }
      // The error shows in the bar itself (the page's banner is out of sight from down here); what failed stays unsaved.
      if (problem) setSaveError(problem); else onNotice("Saved");
      if (saved) router.refresh();
    });
  }

  function discard() {
    setSaveError("");
    setEdit((s) => ({ ...s, form: s.base }));
  }

  function setState(status: string) {
    startTransition(async () => {
      onError(""); onNotice("");
      if (!(await send(`/api/opportunities/${opportunityId}/tender/bond`, "POST", { action: "set_status", status }))) return;
      onNotice(`Bid guarantee: ${BOND_STATUS_LABEL[status as keyof typeof BOND_STATUS_LABEL]}`);
      router.refresh();
    });
  }

  function releaseGuarantee() {
    startTransition(async () => {
      onError(""); onNotice("");
      if (!(await send(`/api/opportunities/${opportunityId}/tender/bond`, "POST", { action: "release" }))) return;
      onNotice("Bid guarantee released");
      router.refresh();
    });
  }

  const released = tender.bond_status === "released";
  const recorded = guaranteeRecorded({ bid_bond_amount: tender.bid_bond_amount, bid_bond_expiry: tender.bid_bond_expiry, bond_status: tender.bond_status });
  const shownState = tender.bond_status === "held" ? "issued" : tender.bond_status;
  const canRelease = !released && (tender.bid_bond_amount != null || !!tender.bid_bond_expiry);
  const guaranteeSummary = released ? "Released" : recorded
    ? [BOND_STATUS_LABEL[tender.bond_status], tender.bid_bond_amount != null ? money(tender.bid_bond_amount, tender.bid_bond_currency) : null, tender.bid_bond_expiry ? `valid to ${fmtDate(tender.bid_bond_expiry)}` : null].filter(Boolean).join(" · ")
    : "No guarantee recorded";

  const overdueSteps = overdue?.count ?? 0;
  const openTotal = overdueSteps + unpricedLines;
  const asked = [tender.tender_no, tender.issuer_name, tender.portal ? TENDER_PORTAL_LABEL[tender.portal] : null].filter(Boolean).join(" · ") || "Nothing filled in yet";
  const issuerAccount = accounts.find((a) => a.id === form.issuer_account_id) ?? null;
  const memberLabel = (m: Member) => m.name ?? m.email ?? m.user_id.slice(0, 8);

  // A button that needs a look takes the tone's tint; a quiet one stays plain. Tone tokens only.
  const needs = (n: number, tone: "warn" | "bad" = "warn"): React.CSSProperties => {
    if (n <= 0) return { minHeight: 44 };
    const t = toneTokens(tone);
    return { minHeight: 44, background: t.bg, color: t.ink, borderColor: t.edge };
  };

  return (
    <div data-guide="tender.tab" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <TenderStatStrip
        closingAt={tender.closing_at} nowIso={nowIso} timezone={timezone} finished={finished} decision={tender.decision}
        approvalPending={approval?.pending?.decision ?? null}
        bond={{ amount: tender.bid_bond_amount, expiry: tender.bid_bond_expiry, status: tender.bond_status }}
        openQuestions={null} overdueSteps={overdueSteps}
      />

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 440px), 1fr))", gap: 12, alignItems: "start" }}>
        <SettingsSection id="tender.asked" title="What the client asked for" summary={asked} defaultOpen defaultOpenNarrow>
          <div className="fg2">
            <Field label="Title" guide="tender.field.title" style={{ gridColumn: "1 / -1" }}><Input value={form.title} onChange={set("title")} maxLength={200} /></Field>
            <Field label="Our tender ID" guide="tender.field.our_id"><div style={{ minHeight: 44, display: "flex", alignItems: "center", fontWeight: 600 }}>{deal.ref || "—"}</div></Field>
            <Field label="Client tender number" info={TENDER_TIPS.tenderNo} guide="tender.field.tender_no"><Input value={form.tender_no} onChange={set("tender_no")} maxLength={60} /></Field>
            <Field label="Issuer" info={TENDER_TIPS.issuer} guide="tender.field.issuer"><Input value={form.issuer_name} onChange={set("issuer_name")} maxLength={200} /></Field>
            <Field label="Issuer account" guide="tender.field.issuer_account">
              <Select value={form.issuer_account_id} onChange={set("issuer_account_id")}>
                <option value="">— None —</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
              {issuerAccount && (
                <Link href={ROUTES.account(issuerAccount.id)} data-guide="tender.field.issuer_account_link" style={{ display: "inline-flex", alignItems: "center", minHeight: 44, color: c.accent, fontSize: 13, fontWeight: 600, textDecoration: "none" }}>
                  Open {issuerAccount.name}
                </Link>
              )}
            </Field>
            <Field label="Portal" info={TENDER_TIPS.portal} guide="tender.field.portal">
              <Select value={form.portal} onChange={set("portal")}>
                <option value="">— Not set —</option>
                {TENDER_PORTALS.map((p) => <option key={p} value={p}>{TENDER_PORTAL_LABEL[p]}</option>)}
              </Select>
            </Field>
            <Field label="Bid end date" info={TENDER_TIPS.closing} guide="tender.field.closing"><Input type="datetime-local" value={form.closing_at} onChange={set("closing_at")} /></Field>
            <Field label="Contact" guide="tender.field.contact">
              <Select value={form.contact_id} onChange={set("contact_id")}>
                <option value="">— None —</option>{contacts.map((ct) => <option key={ct.id} value={ct.id}>{ct.name}</option>)}
              </Select>
            </Field>
            <Field label="Owner" guide="tender.field.owner">
              <Select value={form.owner_id} onChange={set("owner_id")}>
                <option value="">— Unassigned —</option>{members.map((m) => <option key={m.user_id} value={m.user_id}>{memberLabel(m)}</option>)}
              </Select>
            </Field>
            <Field label="Source" info={TENDER_TIPS.source} guide="tender.field.source">
              <Select value={form.source} onChange={set("source")}>
                {OPPORTUNITY_SOURCES.map((s) => <option key={s} value={s}>{OPPORTUNITY_SOURCE_LABEL[s]}</option>)}
              </Select>
            </Field>
            <Field label="Description" guide="tender.field.description" style={{ gridColumn: "1 / -1" }}><Textarea style={{ minHeight: 70 }} value={form.description} onChange={set("description")} /></Field>
          </div>
          <div data-guide="tender.team">
            <div style={{ fontSize: 11.5, fontWeight: 600, color: c.muted, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 5 }}>Team</div>
            {form.team.map((t, i) => (
              <div key={i} style={{ display: "flex", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                <Select style={{ flex: "1 1 180px", width: "auto" }} aria-label="Team member" value={t.user_id} onChange={(e) => setForm((f) => ({ ...f, team: f.team.map((x, j) => (j === i ? { ...x, user_id: e.target.value } : x)) }))}>
                  {members.map((m) => <option key={m.user_id} value={m.user_id}>{memberLabel(m)}</option>)}
                </Select>
                <Select style={{ flex: "0 1 180px", width: "auto" }} aria-label="Team role" value={t.role} onChange={(e) => setForm((f) => ({ ...f, team: f.team.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) }))}>
                  {TEAM_ROLES.map((r) => <option key={r} value={r}>{TEAM_ROLE_LABEL[r as TeamRole]}</option>)}
                </Select>
                <Button variant="quiet" iconOnly aria-label="Remove team member" style={{ minWidth: 44, minHeight: 44 }} onClick={() => setForm((f) => ({ ...f, team: f.team.filter((_, j) => j !== i) }))}>×</Button>
              </div>
            ))}
            <Button variant="quiet" size="sm" style={{ minHeight: 44 }} onClick={() => setForm((f) => ({ ...f, team: [...f.team, { user_id: members.find((m) => !f.team.some((t) => t.user_id === m.user_id))?.user_id ?? currentUserId, role: "sales" }] }))}>+ Add someone</Button>
          </div>
          <div style={{ fontSize: 11, color: c.hint }}>Created {fmtDate(deal.created_at)}{deal.closed_at ? ` · closed ${fmtDate(deal.closed_at)}` : ""}</div>
        </SettingsSection>

        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          <SettingsSection id="tender.documents" title="Documents" info={TENDER_TIPS.documents} summary={`${form.addenda_count} change request${form.addenda_count === 1 ? "" : "s"}`} defaultOpen defaultOpenNarrow={false}>
            <div data-guide="tender.documents" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {sourceEmail}
              <Field label="Change requests" info={TENDER_TIPS.addenda} guide="tender.field.addenda">
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <Button type="button" variant="secondary" iconOnly aria-label="One fewer change request" disabled={form.addenda_count <= 0} onClick={() => setForm((f) => ({ ...f, addenda_count: Math.max(0, f.addenda_count - 1) }))} style={{ minWidth: 44, minHeight: 44 }}>−</Button>
                  <span style={{ minWidth: 28, textAlign: "center", fontWeight: 700, fontVariantNumeric: "tabular-nums" }} aria-live="polite">{form.addenda_count}</span>
                  <Button type="button" variant="secondary" iconOnly aria-label="One more change request" onClick={() => setForm((f) => ({ ...f, addenda_count: f.addenda_count + 1 }))} style={{ minWidth: 44, minHeight: 44 }}>+</Button>
                </div>
              </Field>
            </div>
          </SettingsSection>

          <SettingsSection id="tender.open_work" title="Open work" info={TENDER_TIPS.openWork} summary={openTotal === 0 ? "Nothing open" : `${openTotal} open`} defaultOpen defaultOpenNarrow>
            <div data-guide="tender.open_work" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              {overdue && overdueSteps > 0 && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Button size="sm" variant="secondary" data-guide="tender.overdue_steps" title={overdue.first ?? undefined} style={needs(overdueSteps, "bad")} onClick={onOpenHistory}>
                    {overdueSteps} overdue next step{overdueSteps === 1 ? "" : "s"}
                  </Button>
                  <InfoTip label="Overdue next steps">{TENDER_TIPS.callOverdue}</InfoTip>
                </span>
              )}
              {!noBoq && (
                <span data-guide="tender.unpriced" style={{ border: "1px solid var(--line)", ...needs(unpricedLines), display: "inline-flex", alignItems: "center", padding: "0 12px", borderRadius: 8, fontSize: 13, fontWeight: 600 }}>
                  {unpricedLines} line{unpricedLines === 1 ? "" : "s"} without a price
                </span>
              )}
              {openTotal === 0 && <span style={{ fontSize: 12.5, color: c.hint }}>Nothing is waiting for you.</span>}
            </div>
          </SettingsSection>

          <SettingsSection id="tender.guarantee" title="Bid guarantee" info={TENDER_TIPS.bond} summary={guaranteeSummary} defaultOpen defaultOpenNarrow={false}>
            <div className="fg2">
              <Field label="State" info={TENDER_TIPS.bondState} guide="tender.field.bond_state">
                {released || !canEdit ? (
                  <div style={{ minHeight: 44, display: "flex", alignItems: "center", fontWeight: 600 }}>{BOND_STATUS_LABEL[tender.bond_status]}</div>
                ) : (
                  <Select value={shownState} disabled={pending} aria-label="Bid guarantee state" onChange={(e) => setState(e.target.value)}>
                    {BOND_STEPS.map((s) => <option key={s} value={s}>{BOND_STATUS_LABEL[s]}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Amount" guide="tender.field.bond_amount"><Input type="number" min="0" step="0.01" inputMode="decimal" value={form.bid_bond_amount} onChange={set("bid_bond_amount")} /></Field>
              <Field label="Currency" guide="tender.field.bond_currency"><Input value={form.bid_bond_currency} onChange={set("bid_bond_currency")} maxLength={3} placeholder="SAR" style={{ textTransform: "uppercase" }} /></Field>
              <Field label="Valid until" guide="tender.field.bond_expiry"><Input type="date" value={form.bid_bond_expiry} onChange={set("bid_bond_expiry")} /></Field>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              {canRelease && canEdit && <BondRelease loading={pending} onConfirm={releaseGuarantee} />}
              <BondChip amount={tender.bid_bond_amount} expiry={tender.bid_bond_expiry} status={tender.bond_status} nowIso={nowIso} timezone={timezone} />
              {released && tender.bond_released_at && (
                <span style={{ fontSize: 12, color: "var(--muted)" }}>{[tender.bond_released_by_name, fmtDate(tender.bond_released_at)].filter(Boolean).join(" · ")}</span>
              )}
            </div>
          </SettingsSection>
        </div>
      </div>

      {outcome && <OutcomeSection opportunityId={opportunityId} data={outcome} fmt={fmt ?? ((n) => String(n))} onError={onError} onNotice={onNotice} onChanged={() => router.refresh()} />}

      {/* The tab's one Save: the shared sticky form footer, shown only while something is unsaved. Its buttons sit on the left and the
          right end stays empty, because the assistant's launcher floats over the bottom right corner of the screen. */}
      {canEdit && dirty && (
        <div className="bpm-form-footer tender-savebar" role="region" aria-label="Unsaved changes" data-guide="tender.savebar" style={{ marginTop: 0, justifyContent: "flex-start", paddingRight: 84 }}>
          <Button variant="primary" loading={pending} data-guide="tender.save" style={{ minHeight: 44 }} onClick={saveAll}>Save</Button>
          <Button variant="quiet" disabled={pending} data-guide="tender.discard" style={{ minHeight: 44 }} onClick={discard}>Discard</Button>
          {saveError && <span role="alert" className="bpm-save-error">{saveError}</span>}
        </div>
      )}
    </div>
  );
}
