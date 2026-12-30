"use client";

import { useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import Tabs from "@/components/ui/Tabs";
import { Select } from "@/components/ui/Input";
import { CheckOpt } from "@/components/ui/Opt";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { useFeel } from "@/components/FeelProvider";
import { ROUTES } from "@/lib/constants";
import { ZATCA_TIPS } from "@/lib/einvoicing/zatca/tips";
import type { UnitView } from "@/lib/einvoicing/zatca/units";
import s from "./middleware.module.css";
import { MiddlewareProvider, type MiddlewareCtx } from "./context";
import type { MiddlewareConnector } from "./connectors";
import MonitorTab from "./MonitorTab";
import Panel from "./Panel";
import { Notice, Segmented, useFlash, useLoad } from "./ui";

// The ZATCA chip of the Integration middleware page (design 8): Units (connect, renew, disconnect), Queue (waiting,
// rejected, failed documents) and Monitor (every call, the page's own Monitor filtered to ZATCA). Admin only, like the page.

type Seller = { key: string; name: string; issues: { field: string; message: string }[]; sandboxProblem?: string | null };
type UnitsAnswer = { units: UnitView[]; sellers: Seller[]; needsDatabaseUpdate?: boolean };
type StepLine = { step: string; ok: boolean; text: string };
type OnboardAnswer = { ok: boolean; needsOtp: boolean; lines: StepLine[]; error: string | null; errors: { code?: string | null; message: string }[]; unit: UnitView | null };

const TABS = ["units", "queue", "monitor"] as const;
const TAB_LABEL: Record<(typeof TABS)[number], string> = { units: "Units", queue: "Queue", monitor: "Monitor" };
const ENV_LABEL: Record<string, string> = { sandbox: "Sandbox", simulation: "Simulation", production: "Production" };
const OTP_RE = /^\d{6}$/;

class Problem extends Error {
  constructor(message: string, readonly body: Record<string, unknown> = {}) { super(message); }
}

async function call<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const r = await fetch(url, {
    method: init?.method ?? "GET", headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined, cache: "no-store",
  });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok && !("lines" in body)) throw new Problem(typeof body.error === "string" ? body.error : "Something went wrong. Try again.", body);
  return body as T;
}

const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" }) : "-");
const fmtTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "-");

function chipClass(chip: UnitView["chip"]) {
  if (chip === "Live" || chip === "Testing") return s.statusOk;
  if (chip === "Not connected") return "";
  return s.statusBad;
}

export function useZatcaUnits(enabled: boolean) {
  return useLoad(async () => (enabled ? call<UnitsAnswer>("/api/einvoicing/units") : ({ units: [], sellers: [] } as UnitsAnswer)), [enabled]);
}

export default function ZatcaView({ connector, units }: { connector: MiddlewareConnector; units: ReturnType<typeof useZatcaUnits> }) {
  const [tab, setTab] = useUrlTab(TABS);
  const monitorCtx = { connector, reloadAll: async () => { await units.reload(); }, goTab: () => setTab("queue") } as unknown as MiddlewareCtx;

  return (
    <>
      {units.data?.needsDatabaseUpdate && <Notice tone="info">ZATCA needs a database update (0295_zatca_direct.sql) before it can be set up.</Notice>}
      <div className={s.row} style={{ gap: 6 }}>
        <span className={`${s.small} ${s.muted}`}>Clearance and reporting of Saudi e-invoices</span>
        <InfoTip label="ZATCA">{ZATCA_TIPS.page}</InfoTip>
      </div>
      <Tabs label="ZATCA" tabs={TABS.map((id) => ({ id, label: TAB_LABEL[id] }))} value={tab} onChange={setTab} />
      <div role="tabpanel" aria-label={TAB_LABEL[tab as (typeof TABS)[number]]} className={s.stack}>
        {tab === "units" && <UnitsTab units={units} />}
        {tab === "queue" && <QueueTab />}
        {tab === "monitor" && <MiddlewareProvider value={monitorCtx}><MonitorTab /></MiddlewareProvider>}
      </div>
    </>
  );
}

// ── Units ───────────────────────────────────────────────────────────────────

function UnitsTab({ units }: { units: ReturnType<typeof useZatcaUnits> }) {
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  if (units.error) return <Notice tone="err" action={<Button size="sm" onClick={() => void units.reload()}>Try again</Button>}>{(units.error as Error).message}</Notice>;
  if (!units.data) return <div className={`${s.small} ${s.muted}`} role="status">Loading…</div>;
  const sellers = units.data.sellers;
  const name = (key: string) => sellers.find((x) => x.key === key)?.name ?? "Removed entity";
  const current = units.data.units.filter((u) => u.is_current || u.step !== "done");
  const history = units.data.units.filter((u) => !current.includes(u));
  const selected = open && open !== "new" ? units.data.units.find((u) => u.id === open) ?? null : null;

  return (
    <div className={s.stack}>
      {current.length === 0 ? (
        <EmptyState
          title="Connect a seller to ZATCA"
          text={sellers.length === 0 ? "Add a company entity with its VAT number first." : "Start on Sandbox; it changes nothing at ZATCA."}
          action={sellers.length === 0
            ? <Button href={ROUTES.settingsEntities}>Open Entities</Button>
            : <Button variant="primary" data-guide="zatca.connect" onClick={() => setOpen("new")}>Connect a seller</Button>}
        />
      ) : (
        <>
          <div className={s.rowBetween}>
            <span className="bpm-t-section">Units</span>
            <Button size="sm" data-guide="zatca.connect" onClick={() => setOpen("new")}>Connect a seller</Button>
          </div>
          {current.map((u) => <UnitCard key={u.id} unit={u} seller={name(u.seller_key)} onOpen={() => setOpen(u.id)} />)}
        </>
      )}
      {history.length > 0 && (
        <>
          <button type="button" className={s.linkBtn} aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? "Hide earlier units" : `Show earlier units (${history.length})`}
          </button>
          {showHistory && history.map((u) => <UnitCard key={u.id} unit={u} seller={name(u.seller_key)} onOpen={() => setOpen(u.id)} />)}
        </>
      )}
      {open === "new" && <ConnectPanel sellers={sellers} onClose={() => setOpen(null)} onCreated={async (id) => { await units.reload(); setOpen(id); }} />}
      {selected && <UnitPanel unit={selected} seller={sellers.find((x) => x.key === selected.seller_key) ?? null} onClose={() => setOpen(null)} onChanged={units.reload} onMoved={async (id) => { await units.reload(); setOpen(id); }} />}
    </div>
  );
}

function UnitCard({ unit, seller, onOpen }: { unit: UnitView; seller: string; onOpen: () => void }) {
  return (
    <button type="button" className={s.cardRow} onClick={onOpen} data-guide="zatca.unit">
      <div className={s.rowBetween}>
        <strong style={{ overflowWrap: "anywhere" }}>{seller}</strong>
        <span className={`${s.statusChip} ${chipClass(unit.chip)}`}>{unit.chip}</span>
      </div>
      <div className={`${s.small} ${s.muted} ${s.row}`}>
        <span>{ENV_LABEL[unit.environment]}</span>
        <span>· Certificate until {fmtDate(unit.cert_not_after)}</span>
        <span>· Last accepted {fmtTime(unit.last_ok_at)}</span>
      </div>
    </button>
  );
}

function ConnectPanel({ sellers, onClose, onCreated }: { sellers: Seller[]; onClose: () => void; onCreated: (id: string) => Promise<void> }) {
  const [seller, setSeller] = useState(sellers[0]?.key ?? "");
  const [env, setEnv] = useState<"sandbox" | "simulation" | "production">("sandbox");
  const [b2b, setB2b] = useState(true);
  const [b2c, setB2c] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = sellers.find((x) => x.key === seller);
  const types = b2b && b2c ? "1100" : b2b ? "1000" : "0100";
  const sandboxBlock = env === "sandbox" ? picked?.sandboxProblem ?? null : null;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await call<{ unit: UnitView }>("/api/einvoicing/units", { method: "POST", body: { seller_key: seller, environment: env, invoice_types: types } });
      await onCreated(r.unit.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Connect a seller to ZATCA" onClose={onClose}
      footer={<Button variant="primary" disabled={busy || !seller || (!b2b && !b2c) || (picked?.issues.length ?? 0) > 0 || !!sandboxBlock} onClick={() => void create()} data-guide="zatca.create">Next</Button>}
    >
      <Field label="Seller" info={ZATCA_TIPS.seller} htmlFor="zatca-seller">
        <Select id="zatca-seller" value={seller} onChange={(e) => setSeller(e.target.value)}>
          {sellers.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
        </Select>
      </Field>
      {picked && (picked.issues.length === 0
        ? <p className={s.greyLine}>Seller data complete.</p>
        : <Notice tone="warn" action={<Button size="sm" href={ROUTES.settingsEntities}>Open Entities</Button>}>{picked.issues.length} thing(s) missing: {picked.issues.map((i) => i.message).join(" ")}</Notice>)}
      <Field label="Environment" info={ZATCA_TIPS.environment}>
        <Segmented label="Environment" value={env} onChange={setEnv} options={[{ id: "sandbox", label: "Sandbox" }, { id: "simulation", label: "Simulation" }, { id: "production", label: "Production" }]} />
      </Field>
      <Field label="Documents" info={ZATCA_TIPS.documents}>
        <div className={s.checks}>
          <CheckOpt label="Standard (B2B)" checked={b2b} onChange={setB2b} />
          <CheckOpt label="Simplified (B2C)" checked={b2c} onChange={setB2c} />
        </div>
      </Field>
      {sandboxBlock && <Notice tone="warn" action={<Button size="sm" href={ROUTES.settingsEntities}>Open Entities</Button>}>{sandboxBlock}</Notice>}
      {error && <Notice tone="err">{error}</Notice>}
    </Panel>
  );
}

function StepList({ lines }: { lines: StepLine[] }) {
  if (lines.length === 0) return null;
  return (
    <ol className={s.stack} style={{ gap: 6, margin: 0, padding: 0, listStyle: "none" }} aria-label="Progress">
      {lines.map((l, i) => (
        <li key={`${l.step}-${i}`} className={s.row}>
          <span className={`${s.statusChip} ${l.ok ? s.statusOk : s.statusBad}`} aria-hidden="true">{l.ok ? "✓" : "!"}</span>
          <span className={s.small}>{l.text}</span>
        </li>
      ))}
    </ol>
  );
}

function OtpField({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  return (
    <Field label="One-time code" info={ZATCA_TIPS.otp} htmlFor={id}>
      <input
        id={id} className="bpm-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="6 digits"
        value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))} data-guide="zatca.otp"
      />
    </Field>
  );
}

function UnitPanel({ unit, seller, onClose, onChanged, onMoved }: {
  unit: UnitView; seller: Seller | null; onClose: () => void; onChanged: () => Promise<void>; onMoved: (id: string) => Promise<void>;
}) {
  const { confirm } = useFeel();
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<OnboardAnswer | null>(null);
  const { flash, show } = useFlash();
  const connected = unit.step === "done" && unit.status !== "disconnected";
  const resumable = unit.step === "checks" || unit.step === "pcsid";
  const needsCode = !connected && (!resumable || answer?.needsOtp);

  const onboard = async () => {
    setBusy(true);
    try {
      const r = await call<OnboardAnswer>(`/api/einvoicing/units/${unit.id}/onboard`, { method: "POST", body: { otp: needsCode ? otp : undefined } });
      setAnswer(r);
      setOtp("");
      await onChanged();
    } catch (e) {
      show(false, (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const patch = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      const r = await call<Partial<OnboardAnswer> & { released?: number }>(`/api/einvoicing/units/${unit.id}`, { method: "PATCH", body: { action, ...extra } });
      if (action === "renew") { setAnswer(r as OnboardAnswer); setOtp(""); }
      if (action === "release_test") show(true, `${r.released ?? 0} test invoice(s) unlocked.`);
      if (action === "disconnect") show(true, "Disconnected.");
      await onChanged();
    } catch (e) {
      show(false, (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const moveTo = async (environment: "simulation" | "production") => {
    setBusy(true);
    try {
      const r = await call<{ unit: UnitView }>("/api/einvoicing/units", { method: "POST", body: { seller_key: unit.seller_key, environment, invoice_types: unit.invoice_types ?? "1100" } });
      await onMoved(r.unit.id);
    } catch (e) {
      show(false, (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const footer = connected ? (
    <div className={s.row}>
      <Button variant="primary" disabled={busy || !OTP_RE.test(otp)} onClick={() => void patch("renew", { otp })} data-guide="zatca.renew">Renew</Button>
      <InfoTip label="Renew">{ZATCA_TIPS.renew}</InfoTip>
    </div>
  ) : (
    <Button variant="primary" disabled={busy || (needsCode && !OTP_RE.test(otp)) || (seller?.issues.length ?? 1) > 0} onClick={() => void onboard()} data-guide="zatca.onboard">
      {busy ? "Connecting…" : answer && !answer.ok ? "Try again" : resumable ? "Continue" : "Connect"}
    </Button>
  );

  return (
    <Panel title={seller?.name ?? "Removed entity"} subtitle={`${ENV_LABEL[unit.environment]} · ${unit.chip}`} onClose={onClose} footer={footer}>
      {flash && <Notice tone={flash.ok ? "ok" : "err"}>{flash.text}</Notice>}
      {connected ? (
        <dl className={s.kv}>
          <dt>Status</dt><dd>{unit.chip}</dd>
          <dt>Certificate</dt><dd>until {fmtDate(unit.cert_not_after)}{unit.daysLeft != null ? ` (${unit.daysLeft} days)` : ""}</dd>
          <dt>Unit name</dt><dd className={s.mono}>{unit.common_name ?? "-"}</dd>
          <dt>Last accepted</dt><dd>{fmtTime(unit.last_ok_at)}</dd>
          {unit.last_error && <><dt>Last problem</dt><dd>{unit.last_error}</dd></>}
        </dl>
      ) : (
        seller && seller.issues.length > 0 && <Notice tone="warn" action={<Button size="sm" href={ROUTES.settingsEntities}>Open Entities</Button>}>Complete the seller first: {seller.issues.map((i) => i.message).join(" ")}</Notice>
      )}
      <StepList lines={answer?.lines ?? (unit.checks.length ? [{ step: "checks", ok: unit.checks.every((c) => c.passed), text: `${unit.checks.filter((c) => c.passed).length} of ${unit.checks.length} sample documents passed` }] : [])} />
      {answer && !answer.ok && answer.error && <Notice tone="err">{answer.error}{answer.errors.length ? ` (${answer.errors.map((e) => e.code ?? e.message).join(", ")})` : ""}</Notice>}
      {(needsCode || connected) && <OtpField id={`otp-${unit.id}`} value={otp} onChange={setOtp} />}
      {connected && (
        <div className={s.stack} style={{ gap: 8 }}>
          {unit.environment === "sandbox" && <Button disabled={busy} onClick={() => void moveTo("simulation")}>Move to Simulation</Button>}
          {unit.environment !== "production" && <Button disabled={busy} onClick={() => void moveTo("production")}>Move to Production</Button>}
          {unit.environment !== "production" && (
            <div className={s.row}>
              <Button disabled={busy} onClick={async () => { if (await confirm({ title: "Unlock the test invoices?", body: ZATCA_TIPS.release, confirmLabel: "Unlock" })) void patch("release_test"); }}>Unlock test invoices</Button>
              <InfoTip label="Unlock test invoices">{ZATCA_TIPS.release}</InfoTip>
            </div>
          )}
          <div className={s.row}>
            <Button variant="danger" disabled={busy} onClick={async () => { if (await confirm({ title: "Disconnect this seller from ZATCA?", body: ZATCA_TIPS.disconnect, confirmLabel: "Disconnect", tone: "danger" })) void patch("disconnect"); }}>Disconnect</Button>
            <InfoTip label="Disconnect">{ZATCA_TIPS.disconnect}</InfoTip>
          </div>
        </div>
      )}
    </Panel>
  );
}

// ── Queue ───────────────────────────────────────────────────────────────────

type QueueRow = {
  id: string; invoice_id: string; invoice_ref: string | null; environment: string; doc_type: string; flow: string; icv: number; status: string;
  attempts: number; next_attempt_at: string | null; deadline_at: string | null; since: string; reasons: string[]; warnings: string[];
};
type QueueAnswer = { rows: QueueRow[]; total: number; page: number; pageSize: number; counts: Record<string, number>; needsDatabaseUpdate?: boolean };
const STATE_LABEL: Record<string, string> = { prepared: "Waiting", submitted: "Sending", cleared: "Cleared", reported: "Reported", rejected: "Rejected", failed: "Stopped" };
const TYPE_LABEL: Record<string, string> = { standard: "Standard", simplified: "Simplified", credit_note: "Credit note", debit_note: "Debit note" };

function dueText(deadline: string | null, status: string): { text: string; late: boolean } | null {
  if (!deadline || status === "reported" || status === "cleared") return null;
  const h = Math.round((new Date(deadline).getTime() - Date.now()) / 3_600_000);
  return h < 0 ? { text: `${-h} h late`, late: true } : { text: `Due in ${h} h`, late: h <= 6 };
}

function QueueTab() {
  const [state, setState] = useState<"waiting" | "rejected" | "failed" | "all">("waiting");
  const [page, setPage] = useState(0);
  const q = useLoad(() => call<QueueAnswer>(`/api/einvoicing/documents?state=${state}&page=${page}`), [state, page]);
  const [busy, setBusy] = useState<string | null>(null);
  const { flash, show } = useFlash();

  const retry = async (id: string) => {
    setBusy(id);
    try {
      const r = await call<{ status: string; message?: string | null }>(`/api/einvoicing/documents/${id}/retry`, { method: "POST" });
      show(r.status === "cleared" || r.status === "reported", r.message ?? `Now: ${STATE_LABEL[r.status] ?? r.status}.`);
      await q.reload();
    } catch (e) {
      show(false, (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const counts = q.data?.counts ?? {};
  return (
    <div className={s.stack}>
      <div className={s.row}>
        <Segmented
          label="Show" value={state} onChange={(v) => { setState(v); setPage(0); }}
          options={[
            { id: "waiting", label: `Waiting${counts.waiting ? ` (${counts.waiting})` : ""}` },
            { id: "rejected", label: `Rejected${counts.rejected ? ` (${counts.rejected})` : ""}` },
            { id: "failed", label: `Stopped${counts.failed ? ` (${counts.failed})` : ""}` },
            { id: "all", label: "All" },
          ]}
        />
        <InfoTip label="Queue">{ZATCA_TIPS.queue}</InfoTip>
      </div>
      {flash && <Notice tone={flash.ok ? "ok" : "err"}>{flash.text}</Notice>}
      {q.error ? <Notice tone="err">{(q.error as Error).message}</Notice> : !q.data ? <div className={`${s.small} ${s.muted}`} role="status">Loading…</div> : q.data.rows.length === 0 ? (
        <EmptyState title={state === "waiting" ? "Nothing waiting" : "Nothing here"} text="Invoices show here while ZATCA has not accepted them." />
      ) : (
        <>
          {q.data.rows.map((r) => {
            const due = dueText(r.deadline_at, r.status);
            return (
              <div key={r.id} className={s.cardRow} style={{ cursor: "default" }}>
                <div className={s.rowBetween}>
                  <Link href={`${ROUTES.invoices}/${r.invoice_id}`} style={{ fontWeight: 600 }}>{r.invoice_ref ?? "Invoice"}</Link>
                  <span className={`${s.statusChip} ${r.status === "cleared" || r.status === "reported" ? s.statusOk : r.status === "prepared" || r.status === "submitted" ? "" : s.statusBad}`}>
                    {STATE_LABEL[r.status] ?? r.status}{r.environment !== "production" ? " · Test" : ""}
                  </span>
                </div>
                <div className={`${s.small} ${s.muted} ${s.row}`}>
                  <span>{TYPE_LABEL[r.doc_type] ?? r.doc_type}</span>
                  <span>· Counter {r.icv}</span>
                  <span>· Since {fmtTime(r.since)}</span>
                  {r.attempts > 0 && <span>· {r.attempts} tries</span>}
                  {due && <span style={{ color: due.late ? "var(--red)" : undefined, fontWeight: due.late ? 700 : undefined }}>· {due.text}</span>}
                </div>
                {r.reasons.length > 0 && <ul className={s.small} style={{ margin: 0, paddingInlineStart: 18 }}>{r.reasons.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}</ul>}
                <div className={s.row}>
                  {(r.status === "prepared" || r.status === "failed" || r.status === "submitted") && (
                    <Button size="sm" disabled={busy === r.id} onClick={() => void retry(r.id)} data-guide="zatca.retry">{busy === r.id ? "Sending…" : "Retry now"}</Button>
                  )}
                  <Button size="sm" variant="quiet" href={`/api/invoices/${r.invoice_id}/einvoice/xml`}>Download XML</Button>
                </div>
              </div>
            );
          })}
          {q.data.total > q.data.pageSize && (
            <div className={s.rowBetween}>
              <Button size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <span className={`${s.small} ${s.muted}`}>{page * q.data.pageSize + 1}-{Math.min(q.data.total, (page + 1) * q.data.pageSize)} of {q.data.total}</span>
              <Button size="sm" disabled={(page + 1) * q.data.pageSize >= q.data.total} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
