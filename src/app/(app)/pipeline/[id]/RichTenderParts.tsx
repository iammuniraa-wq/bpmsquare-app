"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import "@/styles/rich-account-record.css";
import "@/styles/rich-tender.css";
import { c } from "@/lib/theme";
import { ROUTES } from "@/lib/constants";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Select, Textarea } from "@/components/ui/Input";
import { HeaderSave } from "@/components/ui/HeaderActions";
import RichSection from "@/components/rich/RichSection";
import BondChip from "@/components/tender/BondChip";
import BondRelease from "@/components/tender/BondRelease";
import { amountText } from "@/lib/tender/amountText";
import { BOND_STATUS_LABEL, BOND_STEPS, guaranteeRecorded } from "@/lib/tender/bond";
import { TENDER_PORTALS, TENDER_PORTAL_LABEL } from "@/lib/tender/rules";
import { RICH_TENDER_COPY } from "@/lib/tender/richCopy";
import { OPPORTUNITY_SOURCES, OPPORTUNITY_SOURCE_LABEL, TEAM_ROLES, TEAM_ROLE_LABEL, type TeamRole } from "@/lib/sales/opportunity";
import { TENDER_TIPS } from "@/lib/tender/tips";
import type { Checklist } from "@/lib/tender/steps";
import type { TenderView } from "@/lib/tender/views";

type Member = { user_id: string; name: string | null; email: string | null };

const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");

/** A timestamptz as the value of a datetime-local input, in the browser's own zone. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function send(url: string, method: string, body: Record<string, unknown>): Promise<string | null> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  return res.ok ? null : (j.error ?? "Could not save");
}

/**
 * "1 of 2 checks": the stage's checklist behind one small chip under the header (it replaces the stepper's third level of progress).
 * Opens a short list; closes on Escape or on a press outside.
 */
export function RichTenderChecks({ checklist }: { checklist: Checklist }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", key); };
  }, [open]);
  if (checklist.length === 0) return null;
  const done = checklist.filter((x) => x.done).length;
  return (
    <span ref={box} className="rich-tender-checks" data-guide="tender.checks">
      <button type="button" className="rich-tender-checks__chip" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((v) => !v)}>
        {done} of {checklist.length} checks
      </button>
      {open && (
        <ul className="rich-tender-checks__list" role="list">
          {checklist.map((x) => (
            <li key={x.label} data-done={x.done ? "true" : "false"}><span aria-hidden="true">{x.done ? "✓" : "○"}</span> {x.label}</li>
          ))}
        </ul>
      )}
    </span>
  );
}

/**
 * The Details tab of a Rich tender: Status (the facts the header also carries, with the stage change), Tender, Deal and Dates, one
 * collapsible section each. ONE Save, top right in the header (HeaderSave); it writes the tender fields, then the deal fields, the same
 * two calls the old Overview made. The bid guarantee is not here: it has its own card on the Bid tab.
 */
export function RichTenderDetails({ opportunityId, deal, tender, accounts, members, contacts, currentUserId, canEdit, status, onError, onNotice }: {
  opportunityId: string;
  deal: { title: string; description: string; contact_id: string; owner_id: string; source: string; team: { user_id: string; role: string }[]; created_at: string; closed_at: string | null };
  tender: TenderView;
  accounts: { id: string; name: string }[];
  members: Member[];
  contacts: { id: string; name: string }[];
  currentUserId: string;
  canEdit: boolean;
  /** The facts row the plain page draws (amount, stage, bid decision, bid end date, guarantee). */
  status: React.ReactNode;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const initial = () => ({
    tender_no: tender.tender_no ?? "", issuer_name: tender.issuer_name ?? "", issuer_account_id: tender.issuer_account_id ?? "",
    portal: tender.portal ?? "", closing_at: "",
    title: deal.title, description: deal.description, contact_id: deal.contact_id, owner_id: deal.owner_id, source: deal.source, team: deal.team,
    addenda_count: tender.addenda_count ?? 0,
  });
  const [form, setForm] = useState(initial);
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial()));
  // The browser's own zone is only known after mount; the baseline moves with it so the page does not start "unsaved".
  useEffect(() => {
    const at = toLocalInput(tender.closing_at);
    setForm((f) => ({ ...f, closing_at: at }));
    setBaseline((b) => JSON.stringify({ ...JSON.parse(b), closing_at: at }));
  }, [tender.closing_at]);
  const dirty = JSON.stringify(form) !== baseline;
  const set = (k: keyof ReturnType<typeof initial>) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const memberLabel = (m: Member) => m.name ?? m.email ?? m.user_id.slice(0, 8);
  const issuerAccount = accounts.find((a) => a.id === form.issuer_account_id) ?? null;
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState("");

  function save() {
    startTransition(async () => {
      onError(""); onNotice(""); setFailure(""); setSaved(false);
      const t = await send(`/api/opportunities/${opportunityId}/tender`, "PATCH", {
        tender_no: form.tender_no || null, issuer_name: form.issuer_name || null, issuer_account_id: form.issuer_account_id || null, portal: form.portal || null,
        closing_at: form.closing_at ? new Date(form.closing_at).toISOString() : null, addenda_count: form.addenda_count,
      });
      if (t) { setFailure(t); onError(t); return; }
      const d = await send(`/api/opportunities/${opportunityId}`, "PATCH", {
        title: form.title, description: form.description, contact_id: form.contact_id || null, owner_id: form.owner_id || null, source: form.source, team: form.team,
      });
      if (d) { setFailure(d); onError(d); return; }
      setBaseline(JSON.stringify(form)); setSaved(true);
      onNotice("Saved");
      router.refresh();
    });
  }

  const asked = [tender.tender_no, tender.issuer_name, tender.portal ? TENDER_PORTAL_LABEL[tender.portal] : null].filter(Boolean).join(" · ") || "Nothing filled in yet";

  return (
    <div data-guide="tender.details" className="rich-tender-stack">
      {canEdit && <HeaderSave dirty={dirty} saving={pending} saved={saved} error={failure} onSave={save} />}

      <RichSection id="tender.status" title="Status" hint="Stage, value, bid decision, bid end date" defaultOpen>
        {status}
      </RichSection>

      <RichSection id="tender.tender" title={RICH_TENDER_COPY.tenderSection} hint={asked} defaultOpen>
        <div className="fg2">
          <Field label="Tender number" info={TENDER_TIPS.tenderNo} guide="tender.field.tender_no"><Input value={form.tender_no} onChange={set("tender_no")} maxLength={60} disabled={!canEdit} /></Field>
          <Field label="Issuer" info={TENDER_TIPS.issuer} guide="tender.field.issuer"><Input value={form.issuer_name} onChange={set("issuer_name")} maxLength={200} disabled={!canEdit} /></Field>
          <Field label="Issuer account" guide="tender.field.issuer_account">
            <Select value={form.issuer_account_id} onChange={set("issuer_account_id")} disabled={!canEdit}>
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
            <Select value={form.portal} onChange={set("portal")} disabled={!canEdit}>
              <option value="">— Not set —</option>
              {TENDER_PORTALS.map((p) => <option key={p} value={p}>{TENDER_PORTAL_LABEL[p]}</option>)}
            </Select>
          </Field>
          <Field label="Bid end date" info={TENDER_TIPS.closing} guide="tender.field.closing"><Input type="datetime-local" value={form.closing_at} onChange={set("closing_at")} disabled={!canEdit} /></Field>
          <Field label="Change requests" info={TENDER_TIPS.addenda} guide="tender.field.addenda">
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Button type="button" variant="secondary" iconOnly aria-label="One fewer change request" disabled={!canEdit || form.addenda_count <= 0} onClick={() => setForm((f) => ({ ...f, addenda_count: Math.max(0, f.addenda_count - 1) }))} style={{ minWidth: 44, minHeight: 44 }}>−</Button>
              <span style={{ minWidth: 28, textAlign: "center", fontWeight: 700, fontVariantNumeric: "tabular-nums" }} aria-live="polite">{form.addenda_count}</span>
              <Button type="button" variant="secondary" iconOnly aria-label="One more change request" disabled={!canEdit} onClick={() => setForm((f) => ({ ...f, addenda_count: f.addenda_count + 1 }))} style={{ minWidth: 44, minHeight: 44 }}>+</Button>
            </div>
          </Field>
        </div>
      </RichSection>

      <RichSection id="tender.deal" title={RICH_TENDER_COPY.dealSection} hint={`${deal.title}`}>
        <div className="fg2">
          <Field label="Title" guide="tender.field.title" style={{ gridColumn: "1 / -1" }}><Input value={form.title} onChange={set("title")} maxLength={200} disabled={!canEdit} /></Field>
          <Field label="Contact" guide="tender.field.contact">
            <Select value={form.contact_id} onChange={set("contact_id")} disabled={!canEdit}>
              <option value="">— None —</option>{contacts.map((ct) => <option key={ct.id} value={ct.id}>{ct.name}</option>)}
            </Select>
          </Field>
          <Field label="Owner" guide="tender.field.owner">
            <Select value={form.owner_id} onChange={set("owner_id")} disabled={!canEdit}>
              <option value="">— Unassigned —</option>{members.map((m) => <option key={m.user_id} value={m.user_id}>{memberLabel(m)}</option>)}
            </Select>
          </Field>
          <Field label="Source" info={TENDER_TIPS.source} guide="tender.field.source">
            <Select value={form.source} onChange={set("source")} disabled={!canEdit}>
              {OPPORTUNITY_SOURCES.map((s) => <option key={s} value={s}>{OPPORTUNITY_SOURCE_LABEL[s]}</option>)}
            </Select>
          </Field>
          <Field label="Description" guide="tender.field.description" style={{ gridColumn: "1 / -1" }}><Textarea style={{ minHeight: 70 }} value={form.description} onChange={set("description")} disabled={!canEdit} /></Field>
        </div>
        <div data-guide="tender.team" style={{ marginTop: 12 }}>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: c.muted, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 5 }}>Team</div>
          {form.team.map((t, i) => (
            <div key={i} style={{ display: "flex", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
              <Select style={{ flex: "1 1 180px", width: "auto" }} aria-label="Team member" value={t.user_id} disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, team: f.team.map((x, j) => (j === i ? { ...x, user_id: e.target.value } : x)) }))}>
                {members.map((m) => <option key={m.user_id} value={m.user_id}>{memberLabel(m)}</option>)}
              </Select>
              <Select style={{ flex: "0 1 180px", width: "auto" }} aria-label="Team role" value={t.role} disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, team: f.team.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) }))}>
                {TEAM_ROLES.map((r) => <option key={r} value={r}>{TEAM_ROLE_LABEL[r as TeamRole]}</option>)}
              </Select>
              {canEdit && <Button variant="quiet" iconOnly aria-label="Remove team member" style={{ minWidth: 44, minHeight: 44 }} onClick={() => setForm((f) => ({ ...f, team: f.team.filter((_, j) => j !== i) }))}>×</Button>}
            </div>
          ))}
          {canEdit && <Button variant="quiet" size="sm" style={{ minHeight: 44 }} onClick={() => setForm((f) => ({ ...f, team: [...f.team, { user_id: members.find((m) => !f.team.some((t) => t.user_id === m.user_id))?.user_id ?? currentUserId, role: "sales" }] }))}>+ Add someone</Button>}
        </div>
      </RichSection>

      <RichSection id="tender.dates" title={RICH_TENDER_COPY.datesSection} hint={`Created ${fmtDate(deal.created_at)}`}>
        <dl className="rich-sec__kv">
          <div><dt>Created</dt><dd>{fmtDate(deal.created_at)}</dd></div>
          <div><dt>Closed</dt><dd>{deal.closed_at ? fmtDate(deal.closed_at) : "—"}</dd></div>
        </dl>
      </RichSection>
    </div>
  );
}

const money = (amount: number | null, currency: string | null) => (amount == null ? "" : `${currency ?? ""} ${amountText(amount)}`.trim());

/**
 * The bid guarantee as a card of the Bid tab (it moved here from the old Overview): state, amount, currency, valid until, Save, Release.
 * It keeps its own Save because it is a separate action (the state and the release write on their own).
 */
export function RichBidGuarantee({ opportunityId, tender, canEdit, nowIso, timezone, onError, onNotice }: {
  opportunityId: string;
  tender: TenderView;
  canEdit: boolean;
  nowIso: string;
  timezone: string;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({
    bid_bond_amount: tender.bid_bond_amount != null ? String(tender.bid_bond_amount) : "", bid_bond_currency: tender.bid_bond_currency ?? "", bid_bond_expiry: tender.bid_bond_expiry ?? "",
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const released = tender.bond_status === "released";
  const recorded = guaranteeRecorded({ bid_bond_amount: tender.bid_bond_amount, bid_bond_expiry: tender.bid_bond_expiry, bond_status: tender.bond_status });
  const shownState = tender.bond_status === "held" ? "issued" : tender.bond_status;
  const canRelease = !released && (tender.bid_bond_amount != null || !!tender.bid_bond_expiry);
  const summary = released ? "Released" : recorded
    ? [BOND_STATUS_LABEL[tender.bond_status], tender.bid_bond_amount != null ? money(tender.bid_bond_amount, tender.bid_bond_currency) : null, tender.bid_bond_expiry ? `valid to ${fmtDate(tender.bid_bond_expiry)}` : null].filter(Boolean).join(" · ")
    : "None recorded";

  function run(url: string, method: string, body: Record<string, unknown>, ok: string) {
    startTransition(async () => {
      onError(""); onNotice("");
      const err = await send(url, method, body);
      if (err) { onError(err); return; }
      onNotice(ok);
      router.refresh();
    });
  }
  const tenderUrl = `/api/opportunities/${opportunityId}/tender`;

  return (
    <RichSection id="tender.guarantee" title={RICH_TENDER_COPY.bidGuarantee} info={TENDER_TIPS.bond} hint={summary}>
      <div data-guide="tender.guarantee">
        <div className="fg2">
          <Field label="State" info={TENDER_TIPS.bondState} guide="tender.field.bond_state">
            {released || !canEdit ? (
              <div style={{ minHeight: 44, display: "flex", alignItems: "center", fontWeight: 600 }}>{BOND_STATUS_LABEL[tender.bond_status]}</div>
            ) : (
              <Select value={shownState} disabled={pending} aria-label="Bid guarantee state"
                onChange={(e) => run(`${tenderUrl}/bond`, "POST", { action: "set_status", status: e.target.value }, `Bid guarantee: ${BOND_STATUS_LABEL[e.target.value as keyof typeof BOND_STATUS_LABEL]}`)}>
                {BOND_STEPS.map((s) => <option key={s} value={s}>{BOND_STATUS_LABEL[s]}</option>)}
              </Select>
            )}
          </Field>
          <Field label="Amount" guide="tender.field.bond_amount"><Input type="number" min="0" step="0.01" inputMode="decimal" value={form.bid_bond_amount} onChange={set("bid_bond_amount")} disabled={!canEdit} /></Field>
          <Field label="Currency" guide="tender.field.bond_currency"><Input value={form.bid_bond_currency} onChange={set("bid_bond_currency")} maxLength={3} placeholder="SAR" style={{ textTransform: "uppercase" }} disabled={!canEdit} /></Field>
          <Field label="Valid until" guide="tender.field.bond_expiry"><Input type="date" value={form.bid_bond_expiry} onChange={set("bid_bond_expiry")} disabled={!canEdit} /></Field>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
          {canEdit && (
            <Button variant="secondary" loading={pending} data-guide="tender.bond.save" style={{ minHeight: 44 }}
              onClick={() => run(tenderUrl, "PATCH", { bid_bond_amount: form.bid_bond_amount === "" ? null : form.bid_bond_amount, bid_bond_currency: form.bid_bond_currency || null, bid_bond_expiry: form.bid_bond_expiry || null }, "Bid guarantee saved")}>
              Save guarantee
            </Button>
          )}
          {canRelease && canEdit && <BondRelease loading={pending} onConfirm={() => run(`${tenderUrl}/bond`, "POST", { action: "release" }, "Bid guarantee released")} />}
          <BondChip amount={tender.bid_bond_amount} expiry={tender.bid_bond_expiry} status={tender.bond_status} nowIso={nowIso} timezone={timezone} />
          {released && tender.bond_released_at && (
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{[tender.bond_released_by_name, fmtDate(tender.bond_released_at)].filter(Boolean).join(" · ")}</span>
          )}
        </div>
      </div>
    </RichSection>
  );
}

/** The one-line label for an InfoTip next to a value whose source is worth knowing (the header's Value). */
export function RichSourceTip({ label, children }: { label: string; children: React.ReactNode }) {
  return <InfoTip label={label}>{children}</InfoTip>;
}
