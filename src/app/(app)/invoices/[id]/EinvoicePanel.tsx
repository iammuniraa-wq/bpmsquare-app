"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import { Input, Select } from "@/components/ui/Input";
import { EINVOICE_TIPS } from "@/lib/einvoicing/tips";
import { fixTarget, lineAnchor } from "@/lib/einvoicing/fixLinks";
import { DOC_CHIP, VAT_CATEGORY_LABEL, ZATCA_WORD } from "@/lib/einvoicing/labels";
import { ROUTES } from "@/lib/constants";
import type { EinvoiceDocType, ReadinessIssue, VatCategory } from "@/lib/einvoicing/rules";
import { ZATCA_TIPS } from "@/lib/einvoicing/zatca/tips";
import type { InvoiceZatcaStatus } from "@/lib/einvoicing/zatca/server";

// The credit / debit note object has no screen of its own yet, so its create buttons stay hidden; true brings them back.
export const NOTE_BUTTONS_ENABLED = false;

export type PanelLine = {
  id: string;
  label: string;
  description: string;
  vat_category: VatCategory | null;
  vat_rate: number | null;
  vat_exemption_reason: string | null;
  vat_exemption_code?: string | null;
};

export type PanelGroup = { label: string; rate: string; taxable: string; vat: string };

export type EinvoicePanelProps = {
  invoiceId: string;
  basePath: string;
  /** The invoice is a draft: its type, lines and VAT can still be changed. */
  editable: boolean;
  docType: EinvoiceDocType;
  /** A note, or an invoice that already has its number: the type cannot be switched. */
  typeLocked: boolean;
  ready: boolean;
  issues: ReadinessIssue[];
  accountHref: string | null;
  seq: number | null;
  original: { ref: string; href: string } | null;
  creditNotes: { id: string; ref: string }[];
  canCreditNote: boolean;
  /** ZATCA direct: a debit note (type 383) for an issued invoice. */
  canDebitNote?: boolean;
  /** Where the invoice stands with ZATCA; null when the workspace does not submit directly. */
  zatca?: InvoiceZatcaStatus | null;
  /** Sent to ZATCA: corrected only by a credit or debit note. */
  locked?: boolean;
  /** VATEX codes a Z, E or O line picks from (ZATCA direct only). */
  vatexOptions?: { code: string; category: VatCategory; label: string }[];
  lines: PanelLine[];
  groups: PanelGroup[];
  totals: { subtotal: string; discount: string | null; taxable: string; vat: string; grand: string };
};

async function send(url: string, method: string, body: unknown): Promise<string | null> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!res) return "Network error";
  if (res.ok) return null;
  return ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Could not save";
}

const fmtWhen = (s: string) => new Date(s).toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Fact({ label, info, children }: { label: string; info?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="einv-fact">
      <span className="bpm-label-row einv-fact-label">
        <span>{label}</span>
        {info && <InfoTip label={label}>{info}</InfoTip>}
      </span>
      <span className="einv-fact-value">{children}</span>
    </div>
  );
}

const linkStyle: React.CSSProperties = { color: c.accent, fontSize: 13, fontWeight: 600, textDecoration: "none", minHeight: 44, display: "inline-flex", alignItems: "center" };

/**
 * The invoice's ZATCA tab (flag einvoicing_ksa): one status block (where it stands, type, counter, actions, linked
 * documents), what to fix with a link to each fix, the VAT of every line and VAT by rate. Labels, values and actions only;
 * every explanation is behind an "i". The tables read as stacked rows in a narrow column (globals.css, einv-*).
 */
export default function EinvoicePanel(p: EinvoicePanelProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [creditOpen, setCreditOpen] = useState(false);
  const [noteKind, setNoteKind] = useState<"credit_note" | "debit_note">("credit_note");

  async function run(fn: () => Promise<string | null>) {
    setBusy(true); setError("");
    const err = await fn();
    setBusy(false);
    if (err) setError(err); else router.refresh();
  }

  const patchLine = (lineId: string, body: Record<string, unknown>) =>
    run(() => send(`/api/invoices/${p.invoiceId}/lines/${lineId}`, "PATCH", body));
  const setType = (t: string) => run(() => send(`/api/invoices/${p.invoiceId}`, "PATCH", { einvoice_doc_type: t }));
  const applyDefault = () => run(() => send(`/api/invoices/${p.invoiceId}/einvoice`, "POST", { action: "apply_default_vat" }));
  async function createCredit() {
    setBusy(true); setError("");
    const res = await fetch(`/api/invoices/${p.invoiceId}/credit-note`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason, kind: noteKind }),
    }).catch(() => null);
    const json = res ? ((await res.json().catch(() => ({}))) as { id?: string; error?: string }) : {};
    setBusy(false);
    if (res?.ok && json.id) router.push(ROUTES.invoice(json.id));
    else setError(json.error ?? "Could not create the note");
  }
  async function zatcaSend() {
    setBusy(true); setError("");
    const res = await fetch(`/api/invoices/${p.invoiceId}/einvoice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "zatca_send" }) }).catch(() => null);
    const json = res ? ((await res.json().catch(() => ({}))) as { error?: string; issues?: ReadinessIssue[] }) : {};
    setBusy(false);
    if (res?.ok) router.refresh();
    else setError([json.error ?? "ZATCA did not answer. Try again.", ...(json.issues ?? []).map((i) => i.message)].join(" "));
  }

  const z = p.zatca ?? null;
  const n = p.issues.length;
  const missingCategory = p.lines.some((l) => !l.vat_category);
  // An editable cell puts its label above the control when the table stacks; a read-only one keeps label and value on one line.
  const ctl = p.editable ? " einv-ctl" : "";
  const accepted = z?.status === "cleared" || z?.status === "reported";
  const zWord = z?.status ? ZATCA_WORD[z.status] : { text: "Not sent to ZATCA", tone: "blue" as const };
  const zLabel = accepted && z!.warnings.length ? "Accepted with warnings" : zWord.text;
  const zTone = accepted && z!.warnings.length ? "amber" : zWord.tone;
  const isTest = !!z?.environment && z.environment !== "production";
  const counter = z?.icv ?? p.seq;
  const canResend = z?.status === "rejected" || z?.status === "prepared" || z?.status === "failed";
  const canCredit = NOTE_BUTTONS_ENABLED && p.canCreditNote;
  const canDebit = NOTE_BUTTONS_ENABLED && !!p.canDebitNote;
  const hasActions = canResend || !!z?.status || canCredit || canDebit;
  const linked = [
    ...(p.original ? [{ key: "orig", href: p.original.href, text: `Corrects ${p.original.ref}` }] : []),
    ...p.creditNotes.map((cn) => ({ key: cn.id, href: ROUTES.invoice(cn.id), text: `Credit note ${cn.ref}` })),
  ];

  return (
    <div className="einv-tab bpm-tap" data-guide="invoice.einvoice.panel">
      {/* Status: where the invoice stands, what it is, and what can be done with it. */}
      <Card title="Saudi e-invoice" info={EINVOICE_TIPS.panel}>
        {error && <div role="alert" style={{ color: "var(--err-ink)", fontSize: 13, marginBottom: 12 }}>{error}</div>}
        <div className="einv-facts">
          {z && (
            <Fact label="ZATCA" info={ZATCA_TIPS.status}>
              <span data-guide="invoice.einvoice.zatca"><StatusPill label={zLabel} tone={zTone} /></span>
            </Fact>
          )}
          {!z?.status && (
            <Fact label="Readiness">
              <StatusPill label={p.ready ? "Ready" : `Not ready · ${n}`} tone={p.ready ? "green" : "amber"} />
            </Fact>
          )}
          <Fact label="Type" info={EINVOICE_TIPS.docType}>
            {p.editable && !p.typeLocked && !p.locked ? (
              <Select aria-label="E-invoice type" value={p.docType} disabled={busy} onChange={(e) => setType(e.target.value)} style={{ width: "auto", minHeight: 44 }} data-guide="invoice.einvoice.type">
                <option value="standard">Standard</option>
                <option value="simplified">Simplified</option>
              </Select>
            ) : DOC_CHIP[p.docType]}
          </Fact>
          {accepted && z!.acceptedAt && <Fact label="Accepted">{fmtWhen(z!.acceptedAt)}</Fact>}
          {isTest && <Fact label="Environment" info={ZATCA_TIPS.environment}>Test</Fact>}
          {counter != null && <Fact label="ZATCA counter" info={EINVOICE_TIPS.identity}><span style={{ fontVariantNumeric: "tabular-nums" }}>{counter}</span></Fact>}
        </div>

        {z?.status === "rejected" && z.reasons.length > 0 && (
          <div className="einv-block">
            <span className="bpm-t-label">Rejection reasons</span>
            <ul style={{ margin: "6px 0 0", paddingInlineStart: 18, fontSize: 13, color: c.ink, display: "grid", gap: 4 }}>
              {z.reasons.map((r, i) => <li key={i} title={r.original}>{r.text}</li>)}
            </ul>
          </div>
        )}

        {linked.length > 0 && (
          <div className="einv-block einv-linked">
            <span className="bpm-t-label">Linked documents</span>
            <span style={{ display: "flex", gap: 14, flexWrap: "wrap", minWidth: 0 }}>
              {linked.map((l) => <Link key={l.key} href={l.href} style={{ ...linkStyle, fontFamily: "monospace" }}>{l.text}</Link>)}
            </span>
          </div>
        )}

        {hasActions && (
          <div className="einv-block einv-actions">
            {!creditOpen ? (
              <>
                {canResend && <Button variant="primary" loading={busy} onClick={zatcaSend} data-guide="invoice.einvoice.zatca_send">Send again to ZATCA</Button>}
                {z?.status && <Button variant="secondary" href={`/api/invoices/${p.invoiceId}/einvoice/xml`} data-guide="invoice.einvoice.xml">Download XML</Button>}
                {canCredit && <Button variant="secondary" onClick={() => { setNoteKind("credit_note"); setCreditOpen(true); }} data-guide="invoice.einvoice.credit_note">Create credit note</Button>}
                {canDebit && <Button variant="secondary" onClick={() => { setNoteKind("debit_note"); setCreditOpen(true); }} data-guide="invoice.einvoice.debit_note">Create debit note</Button>}
                {(canCredit || canDebit) && <InfoTip label="Credit note">{EINVOICE_TIPS.creditNote}</InfoTip>}
              </>
            ) : (
              <>
                <Input aria-label={noteKind === "debit_note" ? "Reason for the debit note" : "Reason for the credit note"} placeholder="Reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: "1 1 220px", minHeight: 44 }} />
                <Button variant="primary" loading={busy} disabled={reason.trim() === ""} onClick={createCredit}>Create</Button>
                <Button variant="quiet" onClick={() => { setCreditOpen(false); setReason(""); }}>Cancel</Button>
              </>
            )}
          </div>
        )}
      </Card>

      {/* What to fix: each item in plain words, with a link to the one place that fixes it. */}
      {n > 0 && (
        <Card title="What to fix" tone="warn">
          <ul className="einv-fix" data-guide="invoice.einvoice.missing">
            {p.issues.map((i, idx) => {
              const fix = fixTarget(i, { basePath: p.basePath, accountHref: p.accountHref });
              return (
                <li key={`${i.field}-${idx}`} id={`einv-issue-${idx}`}>
                  <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{i.message}</span>
                  {fix && (fix.href.startsWith("#")
                    ? <a href={fix.href} style={linkStyle}>{fix.label}</a>
                    : <Link href={fix.href} style={linkStyle}>{fix.label}</Link>)}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* Line VAT: for preparing the invoice; once it is sent, VAT by rate says the same. */}
      {!p.locked && (
        <Card
          title="Line VAT"
          info={EINVOICE_TIPS.vatCategory}
          action={p.editable && missingCategory
            ? <Button size="sm" variant="secondary" loading={busy} onClick={applyDefault} data-guide="invoice.einvoice.apply_default_vat">Set standard VAT on all lines</Button>
            : undefined}
        >
          <div className="einv-table einv-lines" role="table" aria-label="Line VAT">
            <div className="einv-tr einv-head" role="row">
              <span className="einv-th" role="columnheader">Line</span>
              <span className="einv-th" role="columnheader">Description</span>
              <span className="einv-th" role="columnheader">VAT category</span>
              <span className="einv-th einv-num" role="columnheader">Rate</span>
              <span className="einv-th" role="columnheader">Exemption</span>
            </div>
            {p.lines.map((l) => {
              const exempt = !!l.vat_category && l.vat_category !== "S";
              const codes = exempt ? (p.vatexOptions ?? []).filter((o) => o.category === l.vat_category) : [];
              return (
                <div key={l.id} id={lineAnchor(l.id)} className="einv-tr" role="row">
                  <span className="einv-td einv-lineno" role="cell">{l.label}</span>
                  <span className="einv-td einv-desc" role="cell">{l.description}</span>
                  <span className={`einv-td${ctl}`} role="cell" data-label="VAT category">
                    {p.editable ? (
                      <Select
                        aria-label={`VAT category, line ${l.label}`} value={l.vat_category ?? ""} disabled={busy}
                        onChange={(e) => patchLine(l.id, { vat_category: e.target.value || null })}
                        style={{ width: "100%", minHeight: 44 }}
                      >
                        <option value="">Not set</option>
                        {(["S", "Z", "E", "O"] as const).map((k) => <option key={k} value={k}>{VAT_CATEGORY_LABEL[k].en}</option>)}
                      </Select>
                    ) : (l.vat_category ? VAT_CATEGORY_LABEL[l.vat_category].en : "Not set")}
                  </span>
                  <span className={`einv-td einv-num${ctl}`} role="cell" data-label="Rate">
                    {p.editable && l.vat_category === "S" ? (
                      <Input
                        key={`${l.id}-${l.vat_rate}`} aria-label={`VAT rate %, line ${l.label}`} type="number" inputMode="decimal" min={0} max={100} step="0.01"
                        defaultValue={l.vat_rate ?? ""} disabled={busy} style={{ width: "100%", maxWidth: 96, minHeight: 44, textAlign: "right" }}
                        onBlur={(e) => { if (e.target.value !== String(l.vat_rate ?? "")) patchLine(l.id, { vat_rate: e.target.value }); }}
                      />
                    ) : (l.vat_category ? `${l.vat_rate ?? 0}%` : "—")}
                  </span>
                  <span className={`einv-td${ctl}${exempt ? "" : " einv-na"}`} role="cell" data-label="Exemption">
                    {p.editable && exempt ? (
                      <span style={{ display: "grid", gap: 6, minWidth: 0 }}>
                        {codes.length > 0 && (
                          <Select
                            aria-label={`Exemption code, line ${l.label}`} value={l.vat_exemption_code ?? ""} disabled={busy}
                            onChange={(e) => patchLine(l.id, { vat_exemption_code: e.target.value || null })}
                            style={{ width: "100%", minHeight: 44, minWidth: 0 }} data-guide="invoice.einvoice.vatex"
                          >
                            <option value="">Exemption code…</option>
                            {codes.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
                          </Select>
                        )}
                        <Input
                          key={`${l.id}-${l.vat_exemption_reason}`} aria-label={`Reason, line ${l.label}`} placeholder="Reason" maxLength={300}
                          defaultValue={l.vat_exemption_reason ?? ""} disabled={busy} style={{ width: "100%", minHeight: 44 }}
                          onBlur={(e) => { if (e.target.value !== (l.vat_exemption_reason ?? "")) patchLine(l.id, { vat_exemption_reason: e.target.value }); }}
                        />
                      </span>
                    ) : ([l.vat_exemption_code, l.vat_exemption_reason].filter(Boolean).join(" · ") || "—")}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* VAT by rate */}
      <Card title="VAT by rate" info={EINVOICE_TIPS.byRate}>
        <div className="einv-table einv-rates" role="table" aria-label="VAT by rate">
          <div className="einv-tr einv-head" role="row">
            <span className="einv-th" role="columnheader">Category</span>
            <span className="einv-th einv-num" role="columnheader">Rate</span>
            <span className="einv-th einv-num" role="columnheader">Taxable</span>
            <span className="einv-th einv-num" role="columnheader">VAT</span>
          </div>
          {p.groups.map((g, i) => (
            <div key={i} className="einv-tr" role="row">
              <span className="einv-td einv-desc" role="cell">{g.label}</span>
              <span className="einv-td einv-num" role="cell" data-label="Rate">{g.rate || "—"}</span>
              <span className="einv-td einv-num" role="cell" data-label="Taxable">{g.taxable}</span>
              <span className="einv-td einv-num" role="cell" data-label="VAT">{g.vat}</span>
            </div>
          ))}
          <div className="einv-tr einv-total" role="row">
            <span className="einv-td einv-desc" role="cell">Total</span>
            <span className="einv-td einv-num einv-skip" role="cell" />
            <span className="einv-td einv-num" role="cell" data-label="Taxable">{p.totals.taxable}</span>
            <span className="einv-td einv-num" role="cell" data-label="VAT">{p.totals.vat}</span>
          </div>
          <div className="einv-tr einv-grand" role="row">
            <span className="einv-td" role="cell">Total incl. VAT</span>
            <span className="einv-td einv-num" role="cell">{p.totals.grand}</span>
          </div>
        </div>
      </Card>
    </div>
  );
}
