"use client";

import { useCallback, useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import StatTile from "@/components/ui/StatTile";
import StatusPill from "@/components/ui/StatusPill";
import { useFeel } from "@/components/FeelProvider";
import { CAD_TIPS } from "@/lib/cad/tips";
import type { ProductProposal } from "@/lib/cad/proposal";
import type { ProductAnswer, ProductMade } from "@/lib/cad/view";
import { diffBomLines, type DiffState } from "@/lib/connectors/d365/itemPush/compare";
import type { CheckResult, CheckRow, SendResult } from "@/lib/connectors/d365/itemPush/types";
import { bomChip, listStatus, LOCK_TEXT, routeChip, type FoStateRow } from "@/lib/drawings/foState";
import { call } from "./api";
import { fmtDate } from "./view";
import s from "./Extraction.module.css";

// What the old Send tab did, as one flow the Extraction review screen drives from its step bar: make the product from the ticked lines (which also
// accepts the proposal), check what D365 holds against what would be sent, send. Every call is the one the Send tab made; only where the buttons
// sit changed. A blocker is always visible: it is what stops a mistake.

const DIFF_LABEL: Record<DiffState, string> = { same: "Same", differs: "Differs", only_here: "New in D365", only_fo: "Only in D365" };
const DIFF_TONE: Record<DiffState, "green" | "amber" | "blue" | "red"> = { same: "green", differs: "amber", only_here: "blue", only_fo: "amber" };
const PART_LABEL: Record<string, string> = { new: "Not in D365", exists: "In D365 already", sent: "Sent", changed: "Changed since sent", partial: "Half sent", none: "None" };
const CONV_STATE = { new: "New in D365", exists: "In D365 already", unknown: "Not read" } as const;

const qty = (n: number): string => n.toLocaleString("en-GB", { maximumFractionDigits: 4 });

export type Sent = { result: SendResult; item_number: string | null; bom_id: string | null };
type Busy = "" | "create" | "check" | "send";

export type SendFlow = {
  state: ProductAnswer | null;
  made: ProductMade | null;
  check: CheckResult | null;
  sent: Sent | null;
  busy: Busy;
  foBusy: "" | "refresh" | "approve";
  foRow: FoStateRow | null;
  error: string;
  inSync: boolean;
  locked: boolean;
  /** Names of the items on the product now, by item code, for the review table. */
  names: Map<string, string>;
  /** The check ran with no blocker. */
  clean: boolean;
  /** Accept and create in BPMSquare, then check against D365: the one action of step 1. */
  checkFlow: () => Promise<void>;
  /** Accept and create in BPMSquare only (a person who may not send to D365). */
  create: () => Promise<boolean>;
  send: () => Promise<void>;
  foAction: (a: "refresh" | "approve") => Promise<void>;
  reload: () => Promise<void>;
};

/** `onChanged` reloads the proposal after the product was made (it records the acceptance). */
export function useSendFlow({ base, proposal, onChanged }: { base: string; proposal: ProductProposal | null; onChanged: () => Promise<void> | void }): SendFlow {
  const feel = useFeel();
  const [state, setState] = useState<ProductAnswer | null>(null);
  const [made, setMade] = useState<ProductMade | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState<Busy>("");
  const [foBusy, setFoBusy] = useState<"" | "refresh" | "approve">("");
  const [foRow, setFoRow] = useState<FoStateRow | null | undefined>(undefined);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const r = await call<ProductAnswer>(`${base}/proposal/product`, "GET");
    if (!r.ok) { setError(r.error); return; }
    setState(r.data);
  }, [base]);
  // A tick or an edit changes what a check was run against: it is dropped, never shown stale.
  const key = `${(proposal?.ticks ?? []).join(",")}|${proposal?.edits.length ?? 0}|${proposal?.accepted?.at ?? ""}`;
  useEffect(() => { if (!proposal) return; setCheck(null); setSent(null); void load(); }, [load, key, !!proposal]); // eslint-disable-line react-hooks/exhaustive-deps

  const product = state?.product ?? null;
  const inSync = state?.in_sync === true;
  const fo = state?.fo ?? null;
  const row0: FoStateRow | null = foRow !== undefined ? foRow : fo?.row ?? null;
  const locked = !!row0?.locked_at;
  const names = new Map<string, string>((product?.lines ?? []).map((l) => [l.sku, l.name]));

  async function create(): Promise<boolean> {
    setBusy("create"); setError(""); setCheck(null); setSent(null);
    const r = await call<{ outcome: ProductMade }>(`${base}/proposal/product`, "POST", {});
    setBusy("");
    if (!r.ok) { setError(r.error); return false; }
    setMade(r.data.outcome);
    feel.toast({ text: r.data.outcome.locked ? "Already in D365: not changed" : r.data.outcome.created ? "Product created" : "Product updated", tone: "success" });
    await onChanged();
    await load();
    return true;
  }

  async function run(mode: "check" | "send") {
    setBusy(mode); setError("");
    const r = await call<Record<string, unknown>>(`${base}/proposal/send`, "POST", { mode });
    setBusy("");
    const body = r.ok ? r.data : (r.extra ?? {});
    if (!r.ok) {
      const headline = typeof body.headline === "string" ? body.headline : r.error;
      setError([headline, typeof body.fix === "string" ? body.fix : ""].filter(Boolean).join(" "));
      return;
    }
    if (body.ok === false) { setError([body.headline, body.fix].filter((x): x is string => typeof x === "string" && x !== "").join(" ")); return; }
    if (mode === "check") { setCheck(body.result as CheckResult); setSent(null); return; }
    setSent({ result: body.result as SendResult, item_number: (body.item_number as string | null) ?? null, bom_id: (body.bom_id as string | null) ?? null });
    if (body.fo) setFoRow(body.fo as FoStateRow);
    await load();
    feel.toast({ text: "Sent to D365", tone: "success" });
  }

  async function checkFlow() {
    const ready = !!proposal?.accepted && !!product && inSync;
    if (!ready && !(await create())) return;
    await run("check");
  }

  async function foAction(action: "refresh" | "approve") {
    setFoBusy(action); setError("");
    const r = await call<{ row: FoStateRow }>(`${base}/proposal/fo-state`, "POST", { action });
    setFoBusy("");
    if (!r.ok) { setError(r.error); return; }
    setFoRow(r.data.row);
    if (action === "approve") feel.toast({ text: "Approved in D365", tone: "success" });
    await onChanged();
  }

  const row = check?.rows[0] ?? null;
  return {
    state, made, check, sent, busy, foBusy, foRow: row0, error, inSync, locked, names,
    clean: !!check && check.ok && !!row && row.blockers.length === 0,
    checkFlow, create, send: () => run("send"), foAction, reload: load,
  };
}

/** The approval of the BOM and route in D365, and the lock, at the top of the screen once anything was sent. */
export function ApprovalStrip({ flow }: { flow: SendFlow }) {
  const { state, foRow: row, foBusy: busy } = flow;
  const fo = state?.fo ?? null;
  if (!state?.sent && !row) return null;
  const chips = [bomChip(row), routeChip(row)].filter((c): c is NonNullable<typeof c> => c !== null);
  const waiting = chips.some((c) => c.waiting);
  const locked = !!row?.locked_at;
  const approver = fo?.approver ?? false;
  const canApprove = fo?.canApprove ?? false;
  return (
    <section className={s.approval} aria-label="Approval in D365" data-guide="drawings.fo_strip">
      <div className={s.chips}>
        {locked && <><StatusPill label={LOCK_TEXT} tone="green" /><InfoTip label="Locked">{CAD_TIPS.lock}</InfoTip></>}
        {chips.map((c, i) => <StatusPill key={i} label={c.text} tone={c.tone} />)}
        {chips.length === 0 && !locked && <span className={s.quiet}>{row ? "Nothing to approve." : "Press Refresh after sending."}</span>}
        <InfoTip label="Approval in D365">{CAD_TIPS.approval}</InfoTip>
        {row && <span className={s.quiet}>{listStatus(row) === "final" ? "Final in D365." : `Requirements sent: ${row.req_sent}.`}{row.checked_at ? ` Read ${fmtDate(row.checked_at)}.` : ""}</span>}
      </div>
      <div className={s.chips}>
        {fo?.pending && <span className={s.warn}>Approval status needs a database update (migration 0273).</span>}
        <Button size="sm" loading={busy === "refresh"} disabled={busy !== "" || !!fo?.pending} onClick={() => flow.foAction("refresh")} data-guide="drawings.fo_refresh">Refresh from D365</Button>
        {waiting && canApprove && approver && <Button size="sm" variant="primary" loading={busy === "approve"} disabled={busy !== ""} onClick={() => flow.foAction("approve")} data-guide="drawings.fo_approve">Approve and activate in D365</Button>}
      </div>
      {waiting && !(approver && canApprove) && <div className={s.warn}>{approver ? "A workspace admin approves here, or a person approves in D365." : "No approver is set on the connection: a person with approval rights approves it in D365."}</div>}
    </section>
  );
}

function CompareRows({ row }: { row: CheckRow }) {
  if (!row.compare) return null;
  const rows = diffBomLines(row.compare);
  return (
    <div>
      <p className={s.sub}>
        Bill of materials {row.compare.fo_bom_id ? `(D365 holds ${row.compare.fo_bom_id})` : row.compare.in_fo === null ? "(D365 not read)" : "(none in D365 yet)"}
        {" "}<InfoTip label="Compare">{CAD_TIPS.checkErp}</InfoTip>
      </p>
      <ul className={s.lines} style={{ gap: 0 }}>
        <li className={`${s.sendRow} ${s.sendHead}`} aria-hidden="true"><span>Item</span><span>To send</span><span>In D365</span><span>State</span></li>
        {rows.map((r) => (
          <li key={r.item} className={s.sendRow}>
            <span className={s.mono}>{r.item}</span>
            <span className={s.num}><span className={s.label}>To send </span>{r.sending ? `${qty(r.sending.qty)} ${r.sending.uom}` : "-"}</span>
            <span className={s.num}><span className={s.label}>In D365 </span>{r.in_fo ? `${qty(r.in_fo.qty)} ${r.in_fo.uom}` : "-"}</span>
            <span><StatusPill label={DIFF_LABEL[r.state]} tone={DIFF_TONE[r.state]} /></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Steps 2 and 3 in one panel: what the product was made from, what D365 holds beside it, and what the send did. */
export function FlowResults({ flow, ticked }: { flow: SendFlow; ticked: number }) {
  const { state, made, check, sent } = flow;
  const row = check?.rows[0] ?? null;
  const product = state?.product ?? null;
  const nothing = !made && !check && !sent && !product;
  return (
    <div className={s.sendGrid}>
      <div className={s.ids}>
        <StatTile label="Ticked" value={`${ticked} lines`} tone={ticked > 0 ? "good" : "neutral"} info={CAD_TIPS.ticks} />
        <StatTile label="In BPMSquare" value={product ? product.sku : "Not made"} sub={product ? (flow.inSync ? `${product.lines.length} lines` : "Ticks changed since") : undefined} tone={product && flow.inSync ? "good" : product ? "warn" : "neutral"} info={CAD_TIPS.createProduct} />
        <StatTile label="In D365" value={state?.sent?.item_number ?? (state?.erp_linked ? "Linked" : "Not sent")} sub={state?.sent?.bom_id ? `BOM ${state.sent.bom_id}${state.sent.at ? `, ${fmtDate(state.sent.at)}` : ""}` : undefined} tone={state?.sent ? "good" : "neutral"} info={CAD_TIPS.sendErp} />
      </div>
      {nothing && <div className={s.quiet}>Nothing has been checked yet. Press Check against Dynamics 365 in step 1.</div>}
      {made && (
        <ul className={s.checks}>
          <li><strong>{made.sku}</strong><span>{made.locked ? "Already in D365: not changed from here" : made.created ? "created" : "updated"}</span></li>
          {!made.locked && <li><span>{made.lines_written} lines on the bill of materials{made.lines_removed ? `, ${made.lines_removed} removed because they are not ticked` : ""}; produce {made.pieces}</span></li>}
          {made.left_out.map((l) => <li key={l.sku}><StatusPill label="Left out" tone="amber" /><strong>{l.label}</strong><span className={s.mono}>{l.sku}</span><span className={s.quiet}>{l.reason}</span></li>)}
        </ul>
      )}
      {product && !flow.inSync && <div className={s.warn}>The ticks changed after the product was made. Check again to update it.</div>}
      {check && (
        <div style={{ display: "grid", gap: 10 }}>
          <div className={check.ok ? "" : s.warn}><strong>{check.headline}</strong>{check.environment ? <span className={s.quiet}> {check.company} on {check.environment}{check.prefix ? `, item numbers start with ${check.prefix}` : ""}</span> : null}</div>
          {row && (
            <>
              <div className={s.chips}>
                <span><strong>{row.item_number}</strong></span>
                <StatusPill label={`Item: ${PART_LABEL[row.item]}`} tone={row.item === "new" ? "blue" : "green"} />
                <StatusPill label={`BOM: ${PART_LABEL[row.bom]}`} tone={row.bom === "new" ? "blue" : "green"} />
                {row.route !== "none" && <StatusPill label={`Route: ${PART_LABEL[row.route]}`} tone={row.route === "new" ? "blue" : "green"} />}
              </div>
              {row.route_setup && row.route_setup.length > 0 && <div className={s.warn}>Route needs setup: {row.route_setup.join(", ")}. Only the route is left out. <InfoTip label="Route setup">{CAD_TIPS.routeSetup}</InfoTip></div>}
              {row.conversions && row.conversions.length > 0 && (
                <ul className={s.checks}>{row.conversions.map((c) => <li key={c.kind}><span>1 piece = {c.factor} {c.to}</span><span className={s.quiet}>{c.from} to {c.to}</span><StatusPill label={CONV_STATE[c.state]} tone={c.state === "new" ? "blue" : c.state === "exists" ? "green" : "amber"} /></li>)}</ul>
              )}
              {row.blockers.length > 0 && <div role="alert" className={s.alert}><ul style={{ margin: 0, paddingLeft: 18 }}>{row.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul></div>}
              {row.warnings.length > 0 && <div className={s.warn}><ul>{row.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
              <CompareRows row={row} />
            </>
          )}
        </div>
      )}
      {sent && (
        <div style={{ display: "grid", gap: 10 }}>
          <div className={sent.result.ok ? "" : s.alert} role={sent.result.ok ? undefined : "alert"}><strong>{sent.result.headline}</strong>{sent.result.fix ? <span> {sent.result.fix}</span> : null}</div>
          <div className={s.ids}>
            <StatTile label="D365 item number" value={sent.item_number ?? "-"} tone={sent.item_number ? "good" : "neutral"} />
            <StatTile label="D365 BOM" value={sent.bom_id ?? "-"} tone={sent.bom_id ? "good" : "neutral"} />
          </div>
          {sent.result.after.length > 0 && <div className={s.warn}><ul>{sent.result.after.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
          {sent.result.steps.some((st) => st.status === "failed" || st.status === "skipped") && (
            <ul className={s.checks}>{sent.result.steps.filter((st) => st.status === "failed" || st.status === "skipped").map((st, i) => <li key={i}><StatusPill label={st.status} tone="red" /><strong>{st.step}</strong><span className={s.quiet}>{st.message ?? st.key}</span></li>)}</ul>
          )}
        </div>
      )}
    </div>
  );
}
