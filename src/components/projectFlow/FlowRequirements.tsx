"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import InfoTip from "@/components/ui/InfoTip";
import MoreMenu from "@/components/ui/MoreMenu";
import StatusPill from "@/components/ui/StatusPill";
import { useFeel } from "@/components/FeelProvider";
import { editable, stateText, TABLE_BAY_NOT_SENT, type RequirementLine } from "@/lib/contractProjects/itemRequirements";
import { FLOW_TIPS } from "@/lib/contractProjects/flowTips";
import FlowD365Project from "./FlowD365Project";
import s from "./Flow.module.css";

// Item requirements as one table: a line is there because its drawing was pushed. A changed cell is saved when it is left; Send is the one button.

type Loaded = { pending: boolean; lines: RequirementLine[]; canEdit: boolean; canSend: boolean; linked: { id: string } | null; hold?: string | null; table_bay: { table: boolean; bay: boolean } };
const TONE = { draft: "blue", sent: "green", failed: "red" } as const;
const LABEL = { draft: "Not sent", sent: "Sent", failed: "Failed" } as const;
const SHOWN = 25;

export default function FlowRequirements({ projectId, canLink, canCreate, closed }: { projectId: string; canLink: boolean; canCreate: boolean; closed: boolean }) {
  const router = useRouter();
  const { toast } = useFeel();
  const [d, setD] = useState<Loaded | null | "failed">(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const url = `/api/contract-projects/${projectId}/item-requirements`;
  const load = useCallback(async () => {
    const r = await fetch(url, { cache: "no-store" }).catch(() => null);
    setD(r?.ok ? ((await r.json()) as Loaded) : "failed");
  }, [url]);
  useEffect(() => { void load(); }, [load]);

  async function post(action: string, extra: Record<string, unknown> = {}) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) }).catch(() => null);
    const json = ((await r?.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    return { ok: !!r?.ok, json };
  }
  async function run(action: "send" | "refresh" | "add_items") {
    setBusy(action); setError("");
    const r = await post(action);
    setBusy("");
    if (!r.ok) { setError(String(r.json.error ?? "That did not work. Try again.")); return; }
    if (action === "send") {
      const out = (r.json.outcomes as { status: string }[]) ?? [];
      const bad = out.filter((x) => x.status === "failed").length;
      if (bad) setError(`${bad} could not be sent. The reason is on the line.`);
      if (out.length > bad) toast({ text: `${out.length - bad} sent to D365`, tone: "success" });
      router.refresh();
    } else toast({ text: action === "refresh" ? "Read back from D365" : "Added", tone: "success" });
    await load();
  }
  async function save(l: RequirementLine, patch: Record<string, unknown>) {
    setError("");
    const r = await post("update", { id: l.id, ...patch });
    if (!r.ok) setError(`${l.sku}: ${String(r.json.error ?? "could not be saved")}`);
    await load();
  }

  if (d === null) return <span role="status" className={s.quiet}>Loading…</span>;
  if (d === "failed") return <EmptyState title="Item requirements could not be read" action={<Button onClick={() => { setD(null); void load(); }}>Try again</Button>} />;
  if (d.pending) return <p role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>Item requirements need a database update (migration 0273). Ask your administrator to apply it.</p>;
  const todo = d.lines.filter((l) => l.status !== "sent").length;
  const shown = all ? d.lines : d.lines.slice(0, SHOWN);
  const can = d.canEdit && !closed;
  const cell = (l: RequirementLine, key: "qty" | "plan_date" | "table_ref" | "bay_ref", label: string, type: "text" | "date" | "number") => {
    const now = String(l[key] ?? "");
    if (!can || !editable(l)) return now || <span className={s.muted}>—</span>;
    return <Input key={`${l.id}:${key}:${now}`} className={s.cellInput} type={type === "number" ? "text" : type} inputMode={type === "number" ? "decimal" : undefined} defaultValue={now} aria-label={`${label} of ${l.sku}`}
      onBlur={(e) => { const v = e.target.value.trim(); if (v !== now) void save(l, { [key]: key === "qty" ? Number(v.replace(",", ".")) : v || null }); }} />;
  };

  return (
    <div className={s.heads} style={{ display: "grid", gap: 14 }}>
      {d.lines.length > 0 && !d.linked && (
        <div className={s.note} data-tone="amber" role="status">
          <span className={s.noteText}>Not linked to a D365 project. Item requirements can be sent after that.</span>
          <FlowD365Project projectId={projectId} linked={null} canLink={canLink} canCreate={canCreate} as="button" />
        </div>
      )}
      {d.lines.length > 0 && d.linked && d.hold && <div className={s.note} data-tone="amber" role="status"><span className={s.noteText}>{d.hold}</span></div>}
      <Card title="Item requirements" info={FLOW_TIPS.requirements} action={(
        <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
          {d.canSend && !closed && !d.hold && <Button size="sm" variant="primary" loading={busy === "send"} disabled={!d.linked || todo === 0 || busy !== ""} onClick={() => void run("send")} data-guide="flow.requirements.send" style={{ minHeight: 40 }}>Send to D365{todo ? ` (${todo})` : ""}</Button>}
          {(d.canSend || can) && <MoreMenu items={[
            { label: "Refresh from D365", hidden: !d.canSend || todo === d.lines.length, onSelect: () => { void run("refresh"); } },
            { label: "Add missing items", hidden: !can, onSelect: () => { void run("add_items"); } },
          ]} />}
        </span>
      )}>
        {error && <p role="alert" className={s.error} style={{ margin: "0 0 10px" }}>{error}</p>}
        {d.lines.length === 0 ? <EmptyState title="Nothing to make yet" text="A line appears here when a drawing is pushed to D365." /> : (
          <div className={s.scroll}>
            <table className={`${s.table} ${s.stack}`} data-guide="flow.requirements">
              <thead><tr><th>Item</th><th>Pieces</th><th>Plan date</th>
                <th><span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>Table{!(d.table_bay.table && d.table_bay.bay) && <InfoTip label="Table and Bay">{TABLE_BAY_NOT_SENT}</InfoTip>}</span></th><th>Bay</th><th>Status</th></tr></thead>
              <tbody>
                {shown.map((l) => (
                  <tr key={l.id}>
                    <td data-full="true"><b className={s.code}>{l.sku}</b>{l.status === "failed" && <div role="alert" className={s.error}>{stateText(l)}</div>}{l.status === "sent" && l.fo_state && <div className={s.quiet}>{stateText(l)}</div>}</td>
                    <td data-label="Pieces">{cell(l, "qty", "Pieces", "number")}</td>
                    <td data-label="Plan date">{cell(l, "plan_date", "Plan date", "date")}</td>
                    <td data-label="Table">{cell(l, "table_ref", "Table", "text")}</td>
                    <td data-label="Bay">{cell(l, "bay_ref", "Bay", "text")}</td>
                    <td data-label="Status"><StatusPill label={LABEL[l.status]} tone={TONE[l.status]} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {d.lines.length > SHOWN && <Button variant="quiet" aria-expanded={all} onClick={() => setAll(!all)} style={{ minHeight: 44 }}>{all ? "Show fewer" : `Show all ${d.lines.length}`}</Button>}
      </Card>
    </div>
  );
}
