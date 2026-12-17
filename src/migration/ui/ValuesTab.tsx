"use client";
// Values of one object: for each list (groups, units, tax groups ...) what every old code becomes in the new system. Undecided ones come first.
import { useEffect, useId, useRef, useState } from "react";
import type { ListId, ObjectDetail, ObjectId, ValueListView } from "../contract";
import { Button, EmptyState, InfoTip, Input, Select } from "../host/ui";
import { api, type TabProps } from "./api";
import { SavedMark, TIPS, useSaver, type SaveState } from "./dataKit";
import { num, pill } from "./words";
import s from "./data.module.css";

export type ValuesTabProps = TabProps & { object: ObjectId; detail: ObjectDetail };
type Row = ValueListView["rows"][number];
type Option = ValueListView["options"][number];

/** A list this long gets a search box instead of a drop-down. */
export const LONG_LIST = 12;
const PAGE = 25;

export const undecided = (v: ValueListView): number => v.rows.filter((r) => r.new_value === null).length;
/** Undecided first, then by the old value as the old system spells it. */
export const sortRows = (rows: Row[]): Row[] =>
  [...rows].sort((a, b) => Number(b.new_value === null) - Number(a.new_value === null) || a.old_value.localeCompare(b.old_value, "en", { numeric: true }));

/** Where "Keep as it is" makes sense: the same code exists in the new system, or its list could not be read. */
export const canKeep = (row: Row, options: Option[]): boolean =>
  row.new_value !== row.old_value && (options.length === 0 || options.some((o) => o.value.toLowerCase() === row.old_value.toLowerCase()));

export const optionFor = (options: Option[], typed: string): Option | undefined => {
  const t = typed.trim().toLowerCase();
  return options.find((o) => o.value.toLowerCase() === t) ?? options.find((o) => o.label.toLowerCase() === t);
};

const optionText = (o: Option) => (o.label && o.label !== o.value ? `${o.value} – ${o.label}` : o.value);

function Picker({ list, row, options, onChoose }: { list: ValueListView; row: Row; options: Option[]; onChoose: (value: string) => void }) {
  const listId = useId();
  const [draft, setDraft] = useState(row.new_value ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { setDraft(row.new_value ?? ""); }, [row.new_value]);
  const label = `New value for ${row.old_value}`;

  function commit(typed: string) {
    const t = typed.trim();
    if (!t || t === (row.new_value ?? "")) { setProblem(null); return; }
    if (options.length === 0) { setProblem(null); onChoose(t); return; }
    const hit = optionFor(options, t);
    if (!hit) { setProblem("Not in the new system's list."); return; }
    setProblem(null);
    setDraft(hit.value);
    onChoose(hit.value);
  }

  return (
    <div className={s.choice}>
      <div className={s.grow}>
        {options.length > 0 && options.length <= LONG_LIST ? (
          <Select className={s.ctl} aria-label={label} value={row.new_value ?? ""} onChange={(e) => { if (e.target.value) onChoose(e.target.value); }}>
            <option value="">Choose a value</option>
            {row.new_value && !options.some((o) => o.value === row.new_value) ? <option value={row.new_value}>{row.new_value}</option> : null}
            {options.map((o) => <option key={o.value} value={o.value}>{optionText(o)}</option>)}
          </Select>
        ) : (
          <>
            <Input
              className={s.ctl}
              aria-label={label}
              value={draft}
              invalid={!!problem}
              placeholder={options.length > 0 ? "Search the new system" : "New value"}
              list={options.length > 0 ? listId : undefined}
              onChange={(e) => {
                setDraft(e.target.value);
                setProblem(null);
                if (options.length > 0 && options.some((o) => o.value === e.target.value)) commit(e.target.value);
              }}
              onBlur={() => commit(draft)}
              onKeyDown={(e) => { if (e.key === "Enter") commit(draft); }}
            />
            {options.length > 0 ? <datalist id={listId}>{options.slice(0, 500).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist> : null}
          </>
        )}
        {problem ? <div className={s.fieldErr} role="alert">{problem}</div> : null}
      </div>
      {canKeep(row, options) ? (
        <Button size="sm" variant="quiet" onClick={() => onChoose(row.old_value)} aria-label={`Keep ${row.old_value} as it is`}>Keep as it is</Button>
      ) : null}
      <span className={s.sr}>{list.label}</span>
    </div>
  );
}

export function ListSection({ v, open, onToggle, onChoose }: { v: ValueListView; open: boolean; onToggle: () => void; onChoose: (list: ListId, old: string, value: string) => void }) {
  const [shown, setShown] = useState(PAGE);
  const [find, setFind] = useState("");
  const todo = undecided(v);
  const rows = sortRows(v.rows).filter((r) => !find.trim() || r.old_value.toLowerCase().includes(find.trim().toLowerCase()));
  const body = `values-${v.list}`;
  return (
    <div className={s.card}>
      <button type="button" className={s.sectionHead} aria-expanded={open} aria-controls={body} onClick={onToggle}>
        <span className={`${s.chev} ${open ? s.chevOpen : ""}`} aria-hidden="true" />
        <span className={s.title}>{v.label}</span>
        <span className={s.count}>
          {todo > 0 ? pill(`${num(todo)} ${todo === 1 ? "needs" : "need"} a value`, "warn") : pill("Decided", "ok")}
          <span className={`${s.small} ${s.muted}`}>{num(v.rows.length)}</span>
        </span>
      </button>
      {open ? (
        <div id={body}>
          {v.rows.length > PAGE ? (
            <div className={s.toolbar}>
              <div className={s.grow}><Input aria-label={`Find an old value in ${v.label}`} placeholder="Find an old value" value={find} onChange={(e) => { setFind(e.target.value); setShown(PAGE); }} /></div>
            </div>
          ) : null}
          <div className={s.tableWrap}>
            <table className={`${s.table} ${s.cards}`}>
              <thead><tr><th>Old value</th><th className={s.n}>Used</th><th>New value</th></tr></thead>
              <tbody>
                {rows.slice(0, shown).map((r) => (
                  <tr key={r.old_value} data-old={r.old_value}>
                    <td data-first=""><span className={s.mono}>{r.old_value}</span></td>
                    <td className={s.n} data-l="Used">{num(r.used)}</td>
                    <td data-l="New" data-wide=""><Picker list={v} row={r} options={v.options} onChoose={(value) => onChoose(v.list, r.old_value, value)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > shown ? (
            <div className={s.more}>
              <Button size="sm" onClick={() => setShown((n) => n + PAGE)}>Show more ({num(rows.length - shown)})</Button>
              <Button size="sm" variant="quiet" onClick={() => setShown(rows.length)}>Show all</Button>
            </div>
          ) : null}
          {rows.length === 0 ? <div className={s.empty}>Nothing matches.</div> : null}
        </div>
      ) : null}
    </div>
  );
}

export function ValuesView({ lists, open, onToggle, onChoose, save }: {
  lists: ValueListView[]; open: (list: ListId) => boolean; onToggle: (list: ListId) => void;
  onChoose: (list: ListId, old: string, value: string) => void; save: SaveState;
}) {
  if (lists.length === 0) return <div className={s.card}><EmptyState title="No values to change" text="This kind of data has no codes that need a new value." /></div>;
  return (
    <div className={s.stack}>
      <div className={s.cardHead} style={{ padding: 0 }}>
        <h3>Values</h3>
        <InfoTip label="Values">{TIPS.values}</InfoTip>
        <span className={s.right}><SavedMark state={save} /></span>
      </div>
      {[...lists].sort((a, b) => Number(undecided(b) > 0) - Number(undecided(a) > 0)).map((v) => (
        <ListSection key={v.list} v={v} open={open(v.list)} onToggle={() => onToggle(v.list)} onChoose={onChoose} />
      ))}
    </div>
  );
}

const memoKey = (id: string, object: ObjectId, list: ListId) => `migration:values-open:${id}:${object}:${list}`;

export default function ValuesTab({ id, object, detail, reload }: ValuesTabProps) {
  const [lists, setLists] = useState<ValueListView[]>(detail.values);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const { state, run } = useSaver();
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    const m: Record<string, boolean> = {};
    for (const v of detail.values) {
      try {
        const raw = window.localStorage.getItem(memoKey(id, object, v.list));
        if (raw !== null) m[v.list] = raw === "1";
      } catch { /* storage is not available; the default stays */ }
    }
    setOpened(m);
  }, [id, object, detail.values]);

  const open = (list: ListId): boolean => {
    if (opened[list] !== undefined) return opened[list];
    const v = lists.find((x) => x.list === list);
    return lists.length === 1 || (v ? undecided(v) > 0 : false);
  };
  const toggle = (list: ListId) => {
    const next = !open(list);
    setOpened((o) => ({ ...o, [list]: next }));
    try { window.localStorage.setItem(memoKey(id, object, list), next ? "1" : "0"); } catch { /* not remembered */ }
  };

  function choose(list: ListId, old: string, value: string) {
    setLists((all) => all.map((v) => (v.list === list ? { ...v, rows: v.rows.map((r) => (r.old_value === old ? { ...r, new_value: value } : r)) } : v)));
    chain.current = chain.current.then(() => run(async () => { await api.saveValues(id, [{ list, old_value: old, new_value: value }]); await reload(); })).catch(() => undefined);
  }

  return <ValuesView lists={lists} open={open} onToggle={toggle} onChoose={choose} save={state} />;
}
