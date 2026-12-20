"use client";
// Mapping of one object with AI: read the new system's fields, let the AI propose which old column feeds each, approve or refuse.
// Nothing moves on a proposal; an approved item becomes a field rule on the Fields tab, where it can still be changed by hand.
import { useMemo, useState } from "react";
import type { FieldRule, ModelField, ObjectDetail, ObjectId, ProposalItem } from "../contract";
import { Button, EmptyState, InfoTip, Input } from "../host/ui";
import { TRANSFORM_WORD } from "../engine/transforms";
import { api, errorText, type TabProps } from "./api";
import { toRule } from "./FieldsTab";
import { pill } from "./words";
import s from "./data.module.css";

export type MappingTabProps = TabProps & { object: ObjectId; detail: ObjectDetail; onDetail: (d: ObjectDetail) => void };

export const MAPPING_TIPS = {
  read: "Reads every field the new system takes for this data, so the AI can map to all of them, not only ours.",
  propose: "The AI reads masked samples of each column and proposes a field. Nothing changes until you approve.",
  keep: "Only rows that match move. The others are skipped in every run.",
  picker: "Tick a field to add it to the Fields tab, then choose its old column there.",
} as const;

export type Bucket = "check" | "sure" | "skip" | "done";
export const BUCKET_WORD: Record<Bucket, string> = { check: "To check", sure: "Sure", skip: "Not moved", done: "Decided" };

export function bucketOf(i: ProposalItem): Bucket {
  if (i.status !== "open") return "done";
  if (i.kind === "skip") return i.confidence === "sure" ? "skip" : "check";
  return i.confidence === "sure" ? "sure" : "check";
}

const SKIP_WORD = { system: "Made by the old system", built: "Built by D365", not_a_field: "Working column", defaults: "Same default in every row", no_match: "No field fits" } as const;

function itemLine(i: ProposalItem): { from: string; to: string; how: string } {
  if (i.kind === "assign") {
    const how = [i.transform ? TRANSFORM_WORD[i.transform] : "", ...i.also.map((a) => `else ${a.source}${a.transform ? ` (${TRANSFORM_WORD[a.transform]})` : ""}`)].filter(Boolean).join(", ");
    return { from: i.source, to: i.target ? `${i.label} (${i.target})` : i.label, how: how || "As is" };
  }
  if (i.kind === "skip") return { from: i.source, to: "Not moved", how: SKIP_WORD[i.reason] };
  return { from: i.rule.column, to: "Load rule", how: `${i.rule.match === "equals" ? "is" : "starts with"} ${i.rule.values.join(" or ")}` };
}

const PAGE = 20;

export default function MappingTab({ id, object, detail, onDetail }: MappingTabProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bucket, setBucket] = useState<Bucket>("check");
  const [all, setAll] = useState(false);
  const items = detail.proposal?.items ?? [];
  const counts = useMemo(() => {
    const c: Record<Bucket, number> = { check: 0, sure: 0, skip: 0, done: 0 };
    for (const i of items) c[bucketOf(i)]++;
    return c;
  }, [items]);
  const shown = items.filter((i) => bucketOf(i) === bucket);

  async function run(what: string, job: () => Promise<ObjectDetail>) {
    setBusy(what);
    setError(null);
    try { onDetail(await job()); } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  }
  const decide = (approve: string[], reject: string[] = []) => run("decide", () => api.decideProposal(id, object, { approve, reject }));

  return (
    <div className={s.stack}>
      <div className={s.card}>
        <div className={s.toolbar} data-guide="mapping-actions">
          {detail.can_read_model ? (
            <Button size="sm" loading={busy === "model"} disabled={!!busy} onClick={() => run("model", () => api.readModel(id, object))} data-guide="mapping-read">
              {detail.model ? "Read fields again" : "Read fields from D365"}
            </Button>
          ) : null}
          <Button size="sm" variant="primary" loading={busy === "propose"} disabled={!!busy || !detail.source_columns.length} onClick={() => run("propose", () => api.propose(id, object))} data-guide="mapping-propose">
            {detail.proposal ? "Propose again" : "Propose with AI"}
          </Button>
          <InfoTip label="Propose with AI">{MAPPING_TIPS.propose}</InfoTip>
          <span className={s.grow} />
          {detail.model ? <span className={s.muted}>{detail.model.fields.length} fields of {detail.model.entity}</span> : detail.can_read_model ? <span className={s.muted}>Our fields only <InfoTip label="Read fields">{MAPPING_TIPS.read}</InfoTip></span> : null}
        </div>
        {error ? <div className={`${s.note} ${s.noteBad}`} role="alert"><span>{error}</span></div> : null}
        {!detail.source_columns.length ? <div className={`${s.note} ${s.noteInfo}`}><span>Read the old system or upload a file first.</span></div> : null}
      </div>

      {detail.proposal ? (
        <div className={s.card}>
          <div className={s.toolbar}>
            <div className={s.seg} role="group" aria-label="Proposals">
              {(["check", "sure", "skip", "done"] as Bucket[]).map((b) => (
                <button key={b} type="button" aria-pressed={bucket === b} onClick={() => { setBucket(b); setAll(false); }}>{BUCKET_WORD[b]} {counts[b]}</button>
              ))}
            </div>
            <span className={s.grow} />
            {bucket !== "done" && shown.length ? (
              <Button size="sm" variant={bucket === "sure" ? "primary" : "secondary"} disabled={!!busy} loading={busy === "decide"} onClick={() => decide(shown.map((i) => i.id))}>
                Approve all {shown.length}
              </Button>
            ) : null}
          </div>
          {detail.proposal.note ? <div className={`${s.note} ${s.noteInfo}`}><span>{detail.proposal.note}</span></div> : null}
          {shown.length === 0 ? (
            <EmptyState title={`Nothing in ${BUCKET_WORD[bucket]}`} text={bucket === "check" ? "Every proposal is decided or sure." : "Choose another group above."} />
          ) : (
            <div className={s.tableWrap}>
              <table className={`${s.table} ${s.cards}`}>
                <thead><tr><th>Old column</th><th>Becomes</th><th>How</th><th>Why</th><th /></tr></thead>
                <tbody>
                  {(all ? shown : shown.slice(0, PAGE)).map((i) => {
                    const l = itemLine(i);
                    return (
                      <tr key={i.id} data-item={i.id}>
                        <td data-first=""><b className={s.mono}>{l.from}</b></td>
                        <td data-l="Becomes">{l.to}</td>
                        <td data-l="How">{l.how}</td>
                        <td data-l="Why" className={s.muted}>{i.why}</td>
                        <td data-l="">
                          {i.status === "open" ? (
                            <span className={s.noteActs}>
                              <Button size="sm" disabled={!!busy} onClick={() => decide([i.id])}>Approve</Button>
                              <Button size="sm" variant="quiet" disabled={!!busy} onClick={() => decide([], [i.id])}>Refuse</Button>
                            </span>
                          ) : pill(i.status === "approved" ? "Approved" : "Refused", i.status === "approved" ? "ok" : "neutral")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!all && shown.length > PAGE ? <div className={s.pager}><Button size="sm" variant="quiet" onClick={() => setAll(true)}>Show all {shown.length}</Button></div> : null}
        </div>
      ) : null}

      <KeepCard detail={detail} busy={!!busy} onClear={() => run("keep", () => api.putKeep(id, object, null))} />
      {detail.model ? <FieldPicker detail={detail} busy={!!busy} onAdd={(f) => run("add", async () => { await api.patchObject(id, object, { fields: withAdded(detail, f) }); return api.object(id, object); })} /> : null}
    </div>
  );
}

/** The object's rules plus one added field for a field of the new system. */
export function withAdded(detail: ObjectDetail, f: ModelField): FieldRule[] {
  const rules = detail.fields.map(toRule);
  rules.push({ field: `x:${f.name}`, source: null, rule: "as_is", target: f.name, label: f.label.slice(0, 60) });
  return rules;
}

function KeepCard({ detail, busy, onClear }: { detail: ObjectDetail; busy: boolean; onClear: () => void }) {
  if (!detail.keep) return null;
  const k = detail.keep;
  return (
    <div className={`${s.note} ${s.noteWarn}`} data-guide="mapping-keep">
      <span>Load rule: only rows where <b>{k.column}</b> {k.match === "equals" ? "is" : "starts with"} <b>{k.values.join(" or ")}</b> move. <InfoTip label="Load rule">{MAPPING_TIPS.keep}</InfoTip></span>
      <span className={s.noteActs}><Button size="sm" variant="quiet" disabled={busy} onClick={onClear}>Move all rows</Button></span>
    </div>
  );
}

function FieldPicker({ detail, busy, onAdd }: { detail: ObjectDetail; busy: boolean; onAdd: (f: ModelField) => void }) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const taken = new Set(detail.fields.map((f) => (f.target_name ?? "").toLowerCase()).filter(Boolean));
  const needle = q.trim().toLowerCase();
  const free = (detail.model?.fields ?? []).filter((f) => !taken.has(f.name.toLowerCase()) && (!needle || f.name.toLowerCase().includes(needle) || f.label.toLowerCase().includes(needle)));
  return (
    <div className={s.card}>
      <div className={s.cardHead}>
        <b>Other fields of {detail.model?.entity}</b> <InfoTip label="Other fields">{MAPPING_TIPS.picker}</InfoTip>
      </div>
      <div className={s.toolbar}>
        <div className={s.grow}><Input value={q} placeholder="Search fields" aria-label="Search fields" onChange={(e) => { setQ(e.target.value); setAll(false); }} /></div>
        <span className={s.muted}>{free.length} not used</span>
      </div>
      {free.length === 0 ? <EmptyState title="No fields" text={needle ? "No field matches." : "Every field is used."} /> : (
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.cards}`}>
            <thead><tr><th>Field</th><th>Name in D365</th><th>Type</th><th /></tr></thead>
            <tbody>
              {(all ? free : free.slice(0, PAGE)).map((f) => (
                <tr key={f.name}>
                  <td data-first="">{f.label}{f.required ? <><span className={s.req} aria-hidden="true">*</span><span className={s.sr}> required</span></> : null}</td>
                  <td data-l="Name" className={s.mono}>{f.name}</td>
                  <td data-l="Type" className={s.muted}>{f.type}</td>
                  <td data-l=""><Button size="sm" disabled={busy} onClick={() => onAdd(f)}>Add</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!all && free.length > PAGE ? <div className={s.pager}><Button size="sm" variant="quiet" onClick={() => setAll(true)}>Show all {free.length}</Button></div> : null}
    </div>
  );
}
