"use client";
// Fields of one object: which old column feeds each field, what we do with it, and the field's name in the new system. Every change saves at once.
import { useRef, useState } from "react";
import type { FieldRule, FieldRuleKind, FieldView, ObjectDetail, ObjectId } from "../contract";
import { Button, EmptyState, Input, InfoTip, Select } from "../host/ui";
import { api, type TabProps } from "./api";
import { SavedMark, TIPS, useSaver, type SaveState } from "./dataKit";
import s from "./data.module.css";

export type FieldsTabProps = TabProps & { object: ObjectId; detail: ObjectDetail };

const RULE_WORD: Record<FieldRuleKind, string> = { as_is: "As is", map: "Change the value", fixed: "Always the same value", empty: "Leave empty" };

export const toRule = (f: FieldView): FieldRule => {
  const r: FieldRule = { field: f.field, source: f.source, rule: f.rule };
  if (f.fixed !== undefined) r.fixed = f.fixed;
  if (f.target !== undefined) r.target = f.target;
  if (f.label !== undefined) r.label = f.label;
  // A clean-up or fallback column the AI proposal set stays when the row is changed by hand.
  if (f.transform) r.transform = f.transform;
  if (f.param) r.param = f.param;
  if (f.also?.length) r.also = f.also;
  return r;
};

/** The rule that fits when the user picks or clears the old column. */
export function ruleAfterSource(f: Pick<FieldView, "rule" | "list">, source: string | null): FieldRuleKind {
  if (f.rule === "fixed") return "fixed";
  if (source === null) return "empty";
  return f.rule === "empty" ? (f.list ? "map" : "as_is") : f.rule;
}

export type FieldsViewProps = {
  fields: FieldView[];
  columns: string[];
  save: SaveState;
  onPatch: (field: string, patch: Partial<FieldRule>) => void;
  onAdd: (name: string) => string | null;
  onRemove: (field: string) => void;
};

export function FieldsView({ fields, columns, save, onPatch, onAdd, onRemove }: FieldsViewProps) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  function add() {
    const why = onAdd(name.trim());
    if (why) { setProblem(why); return; }
    setName(""); setProblem(null); setAdding(false);
  }

  return (
    <div className={s.card}>
      <div className={s.cardHead}>
        <h3>How each field moves</h3>
        <InfoTip label="How each field moves">{TIPS.fields}</InfoTip>
        <span className={s.right}>
          <SavedMark state={save} />
          <Button size="sm" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>Add field</Button>
        </span>
      </div>
      {adding ? (
        <div className={s.addBox}>
          <div className={s.grow}>
            <Input
              value={name}
              placeholder="Field name"
              aria-label="Field name"
              invalid={!!problem}
              onChange={(e) => { setName(e.target.value); setProblem(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") add(); }}
            />
          </div>
          <Button size="sm" variant="primary" disabled={!name.trim()} onClick={add}>Add</Button>
          {problem ? <span className={s.fieldErr} role="alert">{problem}</span> : null}
        </div>
      ) : null}
      {fields.length === 0 ? (
        <EmptyState title="No fields" text="This kind of data has no fields to set." />
      ) : (
        <div className={s.tableWrap}>
          <table className={`${s.table} ${s.cards}`}>
            <thead><tr><th>Field</th><th>Old</th><th>What we do</th><th>New</th></tr></thead>
            <tbody>
              {fields.map((f) => <FieldRow key={f.field} f={f} columns={columns} onPatch={onPatch} onRemove={onRemove} />)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FieldRow({ f, columns, onPatch, onRemove }: { f: FieldView; columns: string[]; onPatch: FieldsViewProps["onPatch"]; onRemove: FieldsViewProps["onRemove"] }) {
  const custom = f.field.startsWith("x:");
  const [fixed, setFixed] = useState(f.fixed ?? "");
  const [target, setTarget] = useState(f.target ?? "");
  const cols = f.source && !columns.includes(f.source) ? [f.source, ...columns] : columns;
  const rules: FieldRuleKind[] = f.list ? ["as_is", "map", "fixed", "empty"] : ["as_is", "fixed", "empty"];
  const id = f.field.replace(/[^a-z0-9]/gi, "_");
  return (
    <tr data-field={f.field}>
      <td data-first="">
        <span>
          <b>{f.label}</b>
          {f.required ? <><span className={s.req} aria-hidden="true">*</span><span className={s.sr}> required</span></> : null}
          {custom ? <> <button type="button" className={s.link} onClick={() => onRemove(f.field)} aria-label={`Remove ${f.label}`}>Remove</button></> : null}
        </span>
      </td>
      <td data-l="Old" data-wide="">
        <Select
          className={s.ctl}
          aria-label={`Old column for ${f.label}`}
          value={f.source ?? ""}
          onChange={(e) => {
            const source = e.target.value || null;
            onPatch(f.field, { source, rule: ruleAfterSource(f, source) });
          }}
        >
          <option value="">No column</option>
          {cols.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
      </td>
      <td data-l="What we do" data-wide="">
        <Select
          className={s.ctl}
          aria-label={`What we do with ${f.label}`}
          value={f.rule}
          onChange={(e) => onPatch(f.field, { rule: e.target.value as FieldRuleKind })}
        >
          {rules.map((r) => <option key={r} value={r}>{RULE_WORD[r]}</option>)}
        </Select>
        {f.rule === "fixed" ? (
          <span style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
            <Input
              id={`fixed-${id}`}
              className={s.ctl}
              aria-label={`Value for ${f.label}`}
              value={fixed}
              placeholder="Value"
              onChange={(e) => setFixed(e.target.value)}
              onBlur={() => { if (fixed !== (f.fixed ?? "")) onPatch(f.field, { fixed }); }}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            />
            <InfoTip label="Always the same value">{TIPS.fixed}</InfoTip>
          </span>
        ) : null}
      </td>
      <td data-l="New" data-wide="">
        {custom ? (
          <Input
            className={s.ctl}
            aria-label={`Name of ${f.label} in the new system`}
            value={target}
            placeholder="Field name in the new system"
            onChange={(e) => setTarget(e.target.value)}
            onBlur={() => { if (target !== (f.target ?? "")) onPatch(f.field, { target: target || null }); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
          />
        ) : f.target_name ? <span className={s.mono}>{f.target_name}</span> : <span className={s.muted}>Not in the new system</span>}
      </td>
    </tr>
  );
}

export default function FieldsTab({ id, object, detail, reload }: FieldsTabProps) {
  const [fields, setFields] = useState<FieldView[]>(detail.fields);
  const { state, run } = useSaver();
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(fields);
  latest.current = fields;

  function commit(next: FieldView[]) {
    latest.current = next;
    setFields(next);
    const rules = next.map(toRule);
    chain.current = chain.current.then(() => run(async () => { await api.patchObject(id, object, { fields: rules }); await reload(); })).catch(() => undefined);
  }

  const patch = (field: string, p: Partial<FieldRule>) => commit(latest.current.map((f) => (f.field === field ? { ...f, ...p, label: p.label ?? f.label } : f)));

  function add(name: string): string | null {
    if (!name) return "Enter a name.";
    const key = `x:${name}`;
    if (latest.current.some((f) => f.field.toLowerCase() === key.toLowerCase() || f.label.toLowerCase() === name.toLowerCase())) return "A field with this name exists.";
    const added: FieldView = { field: key, source: null, rule: "as_is", target: name, label: name, target_name: name, required: false, list: null };
    commit([...latest.current, added]);
    return null;
  }

  return (
    <>
      <FieldsView
        fields={fields}
        columns={detail.source_columns}
        save={state}
        onPatch={patch}
        onAdd={add}
        onRemove={(field) => commit(latest.current.filter((f) => f.field !== field))}
      />
    </>
  );
}
