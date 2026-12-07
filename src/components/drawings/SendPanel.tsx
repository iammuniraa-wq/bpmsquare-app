"use client";

import { useCallback, useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import StatTile from "@/components/ui/StatTile";
import StatusPill from "@/components/ui/StatusPill";
import { useFeel } from "@/components/FeelProvider";
import { CAD_TIPS } from "@/lib/cad/tips";
import { tickedLines, type ProductProposal } from "@/lib/cad/proposal";
import type { ProductAnswer, ProductMade } from "@/lib/cad/view";
import { diffBomLines, type DiffState } from "@/lib/connectors/d365/itemPush/compare";
import type { CheckResult, CheckRow, SendResult } from "@/lib/connectors/d365/itemPush/types";
import { call } from "./api";
import { fmtDate } from "./view";
import s from "./Extraction.module.css";

// The Send tab: three steps in one column. 1. Accept and create the product in BPMSquare from what was ticked. 2. Check what D365 holds against what
// would be sent. 3. Send. Labels and values only; explanations sit behind the "i". A blocker is always visible: it is what stops a mistake.

const DIFF_LABEL: Record<DiffState, string> = { same: "Same", differs: "Differs", only_here: "New in D365", only_fo: "Only in D365" };
const DIFF_TONE: Record<DiffState, "green" | "amber" | "blue" | "red"> = { same: "green", differs: "amber", only_here: "blue", only_fo: "amber" };
const PART_LABEL: Record<string, string> = { new: "Not in D365", exists: "In D365 already", sent: "Sent", changed: "Changed since sent", partial: "Half sent", none: "None" };

const qty = (n: number): string => n.toLocaleString("en-GB", { maximumFractionDigits: 4 });

type Sent = { result: SendResult; item_number: string | null; bom_id: string | null };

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

export default function SendPanel({ base, proposal, canRun, draft, onChanged }: { base: string; proposal: ProductProposal | null; canRun: boolean; draft: boolean; onChanged: () => Promise<void> | void }) {
  const feel = useFeel();
  const [state, setState] = useState<ProductAnswer | null>(null);
  const [made, setMade] = useState<ProductMade | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState<"" | "create" | "check" | "send">("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const r = await call<ProductAnswer>(`${base}/proposal/product`, "GET");
    if (!r.ok) { setError(r.error); return; }
    setState(r.data);
  }, [base]);
  // A tick or an edit changes what a check was run against: it is dropped, never shown stale.
  const key = `${(proposal?.ticks ?? []).join(",")}|${proposal?.edits.length ?? 0}|${proposal?.accepted?.at ?? ""}`;
  useEffect(() => { setCheck(null); setSent(null); void load(); }, [load, key]);

  if (!proposal) return <EmptyState title="Nothing to send yet" text="Read the sheet in the Review view first." />;
  const lines = tickedLines(proposal);
  const ticks = proposal.ticks ?? [];
  const product = state?.product ?? null;
  const inSync = state?.in_sync === true;
  const canSend = state?.canSend === true && !!product && inSync && proposal.accepted !== null;
  const row = check?.rows[0] ?? null;
  const checked = !!check && check.ok && !!row && row.blockers.length === 0;

  async function create() {
    setBusy("create"); setError(""); setCheck(null); setSent(null);
    const r = await call<{ outcome: ProductMade }>(`${base}/proposal/product`, "POST", {});
    setBusy("");
    if (!r.ok) { setError(r.error); return; }
    setMade(r.data.outcome);
    feel.toast({ text: r.data.outcome.locked ? "Already in D365: not changed" : r.data.outcome.created ? "Product created" : "Product updated", tone: "success" });
    await onChanged();
    await load();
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
    await load();
    feel.toast({ text: "Sent to D365", tone: "success" });
  }

  const why = !proposal.accepted ? "Accept and create first" : !product ? "Accept and create first" : !inSync ? "The ticks changed: accept and create again" : !state?.canSend ? "Only a workspace admin can send to D365" : null;

  return (
    <div className={s.sendGrid}>
      {error && <div role="alert" className={s.alert}>{error}</div>}

      <div className={s.ids}>
        <StatTile label="Ticked" value={`${lines.length} lines`} sub={`${ticks.filter((k) => k.startsWith("spec.")).length} values`} info={CAD_TIPS.ticks} tone={lines.length > 0 ? "good" : "neutral"} />
        <StatTile label="In BPMSquare" value={product ? product.sku : "Not made"} sub={product ? (inSync ? `${product.lines.length} lines` : "Ticks changed since") : "Accept and create"} tone={product && inSync ? "good" : product ? "warn" : "neutral"} />
        <StatTile label="In D365" value={state?.sent?.item_number ?? (state?.erp_linked ? "Linked" : "Not sent")} sub={state?.sent?.bom_id ? `BOM ${state.sent.bom_id}${state.sent.at ? `, ${fmtDate(state.sent.at)}` : ""}` : undefined} tone={state?.sent ? "good" : "neutral"} />
      </div>

      <Card title="1. Create in BPMSquare" info={CAD_TIPS.createProduct} padding={14}>
        <div className={s.toolbar}>
          {canRun && draft && <Button size="sm" variant="primary" loading={busy === "create"} disabled={busy !== ""} onClick={create} data-guide="drawings.send_create">Accept and create</Button>}
          {proposal.accepted && <StatusPill label={`Accepted ${fmtDate(proposal.accepted.at)}`} tone="green" />}
          {!draft && <span className={s.quiet}>Only a draft revision can create the product.</span>}
        </div>
        {lines.length === 0 && <div className={s.warn} style={{ marginTop: 10 }}>No line is ticked. The product would be made without a bill of materials. Tick lines in the Review view.</div>}
        {made && (
          <ul className={s.checks} style={{ marginTop: 10 }}>
            <li><strong>{made.sku}</strong><span>{made.locked ? "Already in D365: not changed from here" : made.created ? "created" : "updated"}</span></li>
            {!made.locked && <li><span>{made.lines_written} lines on the bill of materials{made.lines_removed ? `, ${made.lines_removed} removed because they are not ticked` : ""}; produce {made.pieces}</span></li>}
            {made.left_out.map((l) => <li key={l.sku}><StatusPill label="Left out" tone="amber" /><strong>{l.label}</strong><span className={s.mono}>{l.sku}</span><span className={s.quiet}>{l.reason}</span></li>)}
          </ul>
        )}
        {product && (
          <div style={{ marginTop: 10 }}>
            <p className={s.sub}>On the product now</p>
            {!inSync && <div className={s.warn} style={{ marginBottom: 6 }}>The ticks changed after the product was made. Accept and create again.</div>}
            {product.lines.length === 0 ? <span className={s.quiet}>No lines</span> : (
              <ul className={s.checks}>{product.lines.map((l) => <li key={l.sku}><span className={s.mono}>{l.sku}</span><span>{l.name}</span><span className={s.num}>{qty(l.qty)} {l.uom ?? ""}</span></li>)}</ul>
            )}
          </div>
        )}
      </Card>

      <Card title="2. Check against D365" info={CAD_TIPS.checkErp} padding={14}>
        <div className={s.toolbar}>
          <Button size="sm" loading={busy === "check"} disabled={!canSend || busy !== ""} onClick={() => run("check")} data-guide="drawings.send_check">Check</Button>
          {why && <span className={s.quiet}>{why}</span>}
        </div>
        {check && (
          <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
            <div className={check.ok ? "" : s.warn}><strong>{check.headline}</strong>{check.environment ? <span className={s.quiet}> {check.company} on {check.environment}{check.prefix ? `, item numbers start with ${check.prefix}` : ""}</span> : null}</div>
            {row && (
              <>
                <div className={s.chips}>
                  <span><strong>{row.item_number}</strong></span>
                  <StatusPill label={`Item: ${PART_LABEL[row.item]}`} tone={row.item === "new" ? "blue" : "green"} />
                  <StatusPill label={`BOM: ${PART_LABEL[row.bom]}`} tone={row.bom === "new" ? "blue" : "green"} />
                </div>
                {row.blockers.length > 0 && <div role="alert" className={s.alert}><ul style={{ margin: 0, paddingLeft: 18 }}>{row.blockers.map((b, i) => <li key={i}>{b}</li>)}</ul></div>}
                {row.warnings.length > 0 && <div className={s.warn}><ul>{row.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
                <CompareRows row={row} />
              </>
            )}
          </div>
        )}
      </Card>

      <Card title="3. Send to D365" info={CAD_TIPS.sendErp} padding={14}>
        <div className={s.toolbar}>
          <Button size="sm" variant="primary" loading={busy === "send"} disabled={!canSend || !checked || busy !== ""} onClick={() => run("send")} data-guide="drawings.send_send">Send to D365</Button>
          {canSend && !checked && <span className={s.quiet}>Check first, with no blocker</span>}
        </div>
        {sent && (
          <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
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
      </Card>
    </div>
  );
}
