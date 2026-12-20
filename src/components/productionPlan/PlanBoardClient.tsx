"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Select } from "@/components/ui/Input";
import SidePanel from "@/components/ui/SidePanel";
import StatusPill from "@/components/ui/StatusPill";
import { useFeel } from "@/components/FeelProvider";
import { addDays, isoWeek, placementProblem, usedHours, weekDays, roomLeft } from "@/lib/productionPlan/rules";
import { boardCounts, dayTotals } from "@/lib/productionPlan/summary";
import { PLAN_TIPS } from "@/lib/productionPlan/tips";
import { PLAN_STATUS_LABEL, type PlanBoard, type PlanEntry, type PlanItem } from "@/lib/productionPlan/types";
import MouldsPanel from "./MouldsPanel";
import s from "./PlanBoard.module.css";

// The plant board: moulds down, working days across, pieces in the cells. A piece is placed by dragging it, or by tapping it and then a lit cell.
// Every rule is checked here for an instant answer and again by the route, which is the one that decides.

const DAY_SETS: { key: string; label: string; days: number[] }[] = [
  { key: "sun-thu", label: "Sun to Thu", days: [0, 1, 2, 3, 4] },
  { key: "mon-fri", label: "Mon to Fri", days: [1, 2, 3, 4, 5] },
  { key: "mon-sat", label: "Mon to Sat", days: [1, 2, 3, 4, 5, 6] },
  { key: "all", label: "All seven days", days: [0, 1, 2, 3, 4, 5, 6] },
];
const setKeyOf = (days: readonly number[]) => DAY_SETS.find((d) => d.days.join() === [...days].sort().join())?.key ?? "custom";
const STORE = "bpm.plan.days";

const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const shortDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const n1 = (v: number | null) => (v === null ? "—" : v.toLocaleString("en", { maximumFractionDigits: 2 }));

type Pick = { kind: "item"; id: string } | { kind: "entry"; id: string } | null;
type Panel = { t: "entry"; id: string } | { t: "release" } | { t: "moulds" } | null;

export default function PlanBoardClient({ initial, today, projectId }: { initial: PlanBoard; today: string; projectId: string | null }) {
  const { toast } = useFeel();
  const [board, setBoard] = useState(initial);
  const [week, setWeek] = useState(initial.weekStart);
  const [workingDays, setWorkingDays] = useState(initial.workingDays);
  const [filter, setFilter] = useState<string>(projectId ?? "all");
  const [pick, setPick] = useState<Pick>(null);
  const [count, setCount] = useState(1);
  const [panel, setPanel] = useState<Panel>(null);
  const [show, setShow] = useState<"board" | "list">("board");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORE) ?? "null") as number[] | null;
      if (Array.isArray(saved) && saved.length && saved.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)) setWorkingDays(saved);
    } catch { /* the default stays */ }
  }, []);

  const load = useCallback(async (w: string) => {
    const r = await fetch(`/api/production-plan?week=${w}${projectId ? `&project=${projectId}` : ""}`, { cache: "no-store" }).catch(() => null);
    if (!r?.ok) { setLoadError("The board could not be read. Try again."); return; }
    setLoadError("");
    const b = (await r.json()) as PlanBoard;
    setBoard(b);
  }, [projectId]);

  const go = (w: string) => { setWeek(w); setPick(null); void load(w); };
  const days = useMemo(() => weekDays(week, workingDays), [week, workingDays]);
  const moulds = useMemo(() => board.moulds.filter((m) => m.active), [board.moulds]);
  const items = board.items;
  const shownItems = useMemo(() => items.filter((i) => (filter === "all" || i.project_id === filter) && (!q.trim() || `${i.sku} ${i.drawing_no ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))), [items, filter, q]);
  const inView = useMemo(() => board.entries.filter((e) => filter === "all" || e.project_id === filter), [board.entries, filter]);
  const counts = boardCounts(inView, items.filter((i) => filter === "all" || i.project_id === filter));
  const totals = useMemo(() => dayTotals(board.entries, moulds, days), [board.entries, moulds, days]);
  const itemOf = (id: string) => items.find((i) => i.id === id);
  const entryOf = (id: string) => board.entries.find((e) => e.id === id);
  const mouldOf = (id: string) => board.moulds.find((m) => m.id === id);
  const toRelease = inView.filter((e) => e.status === "planned" || (board.ordersWired && e.status === "released" && e.erp_state !== "created"));
  const waitingCount = inView.filter((e) => e.status === "released" && e.erp_state === "waiting").length;

  const selItem = pick?.kind === "item" ? itemOf(pick.id) : null;
  const selEntry = pick?.kind === "entry" ? entryOf(pick.id) : null;
  const maxCount = selItem ? Math.min(selItem.remaining, 200) : 1;

  const asItem = (e: PlanEntry): PlanItem => {
    const found = itemOf(e.element_item_id);
    return found ?? { id: e.element_item_id, sku: e.sku, project_id: e.project_id, project_name: "", drawing_id: null, drawing_no: e.drawing_no, rev_label: null, type_code: null, pieces: 0, planned: 0, remaining: 0, hours: e.hours, hours_known: true, volume_m3: e.volume_m3, steel_t: e.steel_t, lock: null, lock_why: null };
  };

  function problemFor(mouldId: string, day: string): string | null {
    const m = mouldOf(mouldId);
    if (!m) return "That mould is not on the board";
    if (selItem) return placementProblem({ element: selItem, mould: m, day, entries: board.entries, count });
    if (selEntry) {
      const it = asItem(selEntry);
      return placementProblem({ element: { ...it, hours: selEntry.hours, type_code: it.type_code }, mould: m, day, entries: board.entries, count: 1, moving: selEntry });
    }
    return null;
  }

  async function send(url: string, init: RequestInit): Promise<{ ok: boolean; j: Record<string, unknown> | null }> {
    setBusy(true);
    const r = await fetch(url, init).catch(() => null);
    const j = (await r?.json().catch(() => null)) as Record<string, unknown> | null;
    setBusy(false);
    return { ok: !!r?.ok, j };
  }

  async function place(target: Pick, mouldId: string, day: string, n: number) {
    if (!board.canEdit) { toast({ text: "You can view the plan but not change it", tone: "info" }); return; }
    const m = mouldOf(mouldId);
    if (!m || !target) return;
    if (target.kind === "item") {
      const it = itemOf(target.id);
      const why = it && placementProblem({ element: it, mould: m, day, entries: board.entries, count: n });
      if (why) { toast({ text: why, tone: "error" }); return; }
      const { ok, j } = await send("/api/production-plan/entries", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ element_item_id: target.id, mould_id: mouldId, plan_date: day, count: n }) });
      if (!ok) { toast({ text: String(j?.error ?? "The pieces could not be planned"), tone: "error" }); return; }
      toast({ text: `${n} × ${it?.sku ?? "piece"} planned on ${m.name}, ${dayLabel(day)}`, tone: "success" });
    } else {
      const e = entryOf(target.id);
      if (!e) return;
      const it = asItem(e);
      const why = placementProblem({ element: { ...it, hours: e.hours }, mould: m, day, entries: board.entries, count: 1, moving: e });
      if (why) { toast({ text: why, tone: "error" }); return; }
      const { ok, j } = await send(`/api/production-plan/entries/${e.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mould_id: mouldId, plan_date: day }) });
      if (!ok) { toast({ text: String(j?.error ?? "The piece could not be moved"), tone: "error" }); return; }
      toast({ text: j?.orderMoved ? `${e.sku} moved. Its D365 order ${String(j.orderMoved)} gets the new date.` : `${e.sku} moved to ${m.name}, ${dayLabel(day)}`, tone: "success" });
    }
    setPick(null); setCount(1);
    await load(week);
  }

  const onCell = (mouldId: string, day: string) => { if (pick) void place(pick, mouldId, day, pick.kind === "item" ? count : 1); };

  function startPick(p: Pick) {
    if (!board.canEdit) return;
    setPick(p); setCount(1); setPanel(null); setShow("board");
  }

  async function release() {
    const { ok, j } = await send("/api/production-plan/release", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ week, ...(projectId ? { project_id: projectId } : {}) }) });
    if (!ok) { toast({ text: String(j?.error ?? "The release failed"), tone: "error" }); return; }
    const created = Number(j?.created ?? 0), waiting = Number(j?.waiting ?? 0), failed = Number(j?.failed ?? 0);
    const left = Array.isArray(j?.left) ? (j?.left as unknown[]).length : 0;
    const parts = [created ? `${created} production order${created === 1 ? "" : "s"} created in D365` : "", waiting ? `${waiting} released, waiting for D365` : "", failed ? `${failed} refused by D365` : "", left ? `${left} left out: drawing not approved` : ""].filter(Boolean);
    toast({ text: parts.join(" · ") || "Nothing to release", tone: failed || left ? "error" : "success" });
    setPanel(null);
    await load(week);
  }

  async function unplan(e: PlanEntry) {
    const { ok, j } = await send(`/api/production-plan/entries/${e.id}`, { method: "DELETE" });
    if (!ok) { toast({ text: String(j?.error ?? "The piece could not be taken off"), tone: "error" }); return; }
    toast({ text: `${e.sku} is back in To plan`, tone: "success" });
    setPanel(null);
    await load(week);
  }

  const chooseDays = (key: string) => {
    const set = DAY_SETS.find((d) => d.key === key);
    if (!set) return;
    setWorkingDays(set.days);
    try { window.localStorage.setItem(STORE, JSON.stringify(set.days)); } catch { /* kept for this visit only */ }
  };

  if (board.pending) return <p role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>The production plan needs a database update (migration 0283). Ask your administrator to apply it.</p>;

  const first = days[0] ?? week, last = days[days.length - 1] ?? week;
  const draggable = board.canEdit;
  const lockedTotal = counts.waiting;

  return (
    <div className={s.root}>
      <div className={s.head}>
        <div className={s.weekNav}>
          <button type="button" className={s.round} aria-label="Previous week" onClick={() => go(addDays(week, -7))} data-guide="plan.week.prev">‹</button>
          <b>Week {isoWeek(addDays(week, 1))} · {shortDay(first)} to {shortDay(last)}</b>
          <button type="button" className={s.round} aria-label="Next week" onClick={() => go(addDays(week, 7))} data-guide="plan.week.next">›</button>
        </div>
        <Button size="sm" variant="quiet" onClick={() => go(addDays(today, -new Date(`${today}T00:00:00Z`).getUTCDay()))}>This week</Button>
        <label className={s.row} style={{ gap: 6 }}>
          <span className={s.quiet}>Days</span>
          <Select value={setKeyOf(workingDays)} onChange={(e) => chooseDays(e.target.value)} aria-label="Working days" style={{ width: "auto", minHeight: 44 }} data-guide="plan.days">
            {DAY_SETS.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
            {setKeyOf(workingDays) === "custom" && <option value="custom">Custom</option>}
          </Select>
          <InfoTip label="Working days">{PLAN_TIPS.workingDays}</InfoTip>
        </label>
        <div className={s.row} style={{ marginLeft: "auto" }}>
          <Button onClick={() => setPanel({ t: "moulds" })} data-guide="plan.moulds.open">Moulds</Button>
          {board.canEdit && (
            <>
              <Button variant="primary" disabled={toRelease.length === 0} onClick={() => setPanel({ t: "release" })} data-guide="plan.release">
                {toRelease.length ? `Release ${toRelease.length} to D365` : "Release to D365"}
              </Button>
              <InfoTip label="Release to D365">{PLAN_TIPS.release}</InfoTip>
            </>
          )}
        </div>
      </div>

      <div className={s.sum}>
        <div className={s.kv}><small>Planned</small><b>{counts.planned}</b></div>
        <div className={s.kv}><small>Released to D365</small><b>{counts.released}</b></div>
        {waitingCount > 0 && <div className={s.kv}><small>Waiting for D365 <InfoTip label="Waiting for D365">{PLAN_TIPS.waiting}</InfoTip></small><b>{waitingCount}</b></div>}
        <div className={s.kv}><small>Cast</small><b>{counts.cast}</b></div>
        {counts.repair > 0 && <div className={s.kv}><small>Repair</small><b>{counts.repair}</b></div>}
        <div className={s.kv}><small>To plan</small><b>{counts.toPlan}</b></div>
        <div className={`${s.kv} ${lockedTotal ? s.bad : ""}`}><small>Waiting for drawing</small><b>{lockedTotal}</b></div>
      </div>
      {loadError && <p role="alert" className={s.err}>{loadError}</p>}
      {lockedTotal > 0 && <div className={s.note} role="status">{lockedTotal} piece{lockedTotal === 1 ? "" : "s"} wait for an approved drawing and cannot be planned yet.</div>}

      <div className={s.tabs} role="tablist">
        <button type="button" role="tab" aria-selected={show === "board"} onClick={() => setShow("board")}>Board</button>
        <button type="button" role="tab" aria-selected={show === "list"} onClick={() => setShow("list")}>To plan · {counts.toPlan + counts.waiting}</button>
      </div>

      <div className={s.lay} data-show={show}>
        <div className={`${s.card} ${s.boardCard}`}>
          <div className={s.ch}>
            <h3>Board</h3><InfoTip label="Board">{PLAN_TIPS.board}</InfoTip>
            {!projectId && board.projects.length > 1 && (
              <div className={s.r}>
                <button type="button" className={s.chip} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All projects</button>
                {board.projects.map((p) => <button key={p.id} type="button" className={s.chip} aria-pressed={filter === p.id} onClick={() => setFilter(p.id)}>{p.name}</button>)}
              </div>
            )}
          </div>
          {moulds.length === 0 ? (
            <EmptyState title="No mould on the board" text="Add the moulds of your plant, then plan pieces onto them." action={<Button variant="primary" onClick={() => setPanel({ t: "moulds" })}>Add moulds</Button>} />
          ) : (
            <div className={s.scroll}>
              <div className={s.grid} style={{ ["--days" as string]: days.length }} data-guide="plan.board">
                <div className={s.hd}>Mould</div>
                {days.map((d) => <div key={d} className={`${s.hd} ${d === today ? s.today : ""}`}>{dayLabel(d)}{d === today ? " · today" : ""}</div>)}
                {moulds.flatMap((m) => [
                  <div key={`${m.id}-l`} className={s.ml}><b>{m.name}</b><small>{m.kind} · {m.capacity_hours} h/day</small></div>,
                  ...days.map((d) => {
                    const here = board.entries.filter((e) => e.mould_id === m.id && e.plan_date === d);
                    const used = usedHours(board.entries, m.id, d);
                    const fits = pick ? problemFor(m.id, d) === null : false;
                    const full = roomLeft(m, used) <= 0;
                    return (
                      <div
                        key={`${m.id}-${d}`} className={`${s.cell} ${fits ? s.fit : ""}`} data-guide="plan.cell"
                        onClick={(ev) => { if ((ev.target as HTMLElement).closest("button")) return; onCell(m.id, d); }}
                        onDragOver={(ev) => { if (draggable) { ev.preventDefault(); ev.currentTarget.classList.add(s.over); } }}
                        onDragLeave={(ev) => ev.currentTarget.classList.remove(s.over)}
                        onDrop={(ev) => {
                          ev.preventDefault(); ev.currentTarget.classList.remove(s.over);
                          const [kind, id] = ev.dataTransfer.getData("text/plain").split(":");
                          if ((kind === "item" || kind === "entry") && id) void place({ kind, id } as Pick, m.id, d, kind === "item" ? count : 1);
                        }}
                      >
                        {here.map((e) => (
                          <button
                            key={e.id} type="button" draggable={draggable && e.status !== "cast"}
                            className={`${s.el} ${s[e.status]} ${filter !== "all" && e.project_id !== filter ? s.dim : ""} ${pick?.kind === "entry" && pick.id === e.id ? s.sel : ""} ${e.erp_state === "failed" ? s.fail : ""}`}
                            onDragStart={(ev) => { ev.dataTransfer.setData("text/plain", `entry:${e.id}`); setPick({ kind: "entry", id: e.id }); }}
                            onDragEnd={() => setPick(null)}
                            onClick={() => (pick && !(pick.kind === "entry" && pick.id === e.id) ? onCell(m.id, d) : setPanel({ t: "entry", id: e.id }))}
                            data-guide="plan.entry"
                            aria-label={`${e.sku} piece ${e.piece_no}, ${PLAN_STATUS_LABEL[e.status]}`}
                          >
                            {e.sku}<small>{e.hours} h</small>
                          </button>
                        ))}
                        <span className={`${s.cap} ${full ? s.full : ""}`} aria-hidden="true"><i style={{ width: `${Math.min(100, (used / m.capacity_hours) * 100)}%` }} /></span>
                      </div>
                    );
                  }),
                ])}
                {[
                  ["Hours / capacity", (t: (typeof totals)[number]) => `${t.hours} / ${t.capacity}`],
                  ["Pieces", (t: (typeof totals)[number]) => String(t.pieces)],
                  ["Concrete m³", (t: (typeof totals)[number]) => String(t.concrete)],
                  ["Steel t", (t: (typeof totals)[number]) => String(t.steel)],
                ].flatMap(([label, f]) => [
                  <div key={`${label as string}-l`} className={`${s.foot} ${s.l}`}>{label as string}</div>,
                  ...totals.map((t) => <div key={`${label as string}-${t.day}`} className={`${s.foot} ${label === "Hours / capacity" && t.hours > t.capacity ? s.bad : ""}`}>{(f as (x: typeof t) => string)(t)}</div>),
                ])}
              </div>
            </div>
          )}
          <div className={s.legend}>{(["planned", "released", "cast", "repair"] as const).map((k) => <span key={k}><i className={s[k]} />{PLAN_STATUS_LABEL[k]}</span>)}</div>
        </div>

        <div className={`${s.card} ${s.sideCard}`} data-guide="plan.todo">
          <div className={s.ch}><h3>To plan</h3><InfoTip label="To plan">{PLAN_TIPS.toPlan}</InfoTip></div>
          <Input className={s.srch} placeholder="Search element or drawing" aria-label="Search element or drawing" value={q} onChange={(e) => setQ(e.target.value)} />
          {shownItems.length === 0 && <div style={{ padding: "4px 16px 16px" }}><span className={s.quiet}>{items.length === 0 ? "Nothing left to plan. Elements appear here once a released drawing has its items made." : "No element matches."}</span></div>}
          {board.projects.filter((p) => shownItems.some((i) => i.project_id === p.id)).map((p) => {
            const list = shownItems.filter((i) => i.project_id === p.id);
            const isOpen = open[p.id] ?? true;
            return (
              <div key={p.id} className={s.grp}>
                <button type="button" className={s.grpBtn} aria-expanded={isOpen} onClick={() => setOpen({ ...open, [p.id]: !isOpen })}>{isOpen ? "▾" : "▸"} {p.name}<small>{list.reduce((t, i) => t + i.remaining, 0)}</small></button>
                {isOpen && (
                  <div className={s.todo}>
                    {list.map((i) => (
                      <button
                        key={i.id} type="button" draggable={draggable && !i.lock} data-guide="plan.todo.item"
                        className={`${s.tp} ${i.lock ? s.blk : ""} ${pick?.kind === "item" && pick.id === i.id ? s.sel : ""}`}
                        onDragStart={(ev) => { ev.dataTransfer.setData("text/plain", `item:${i.id}`); setPick({ kind: "item", id: i.id }); setShow("board"); }}
                        onDragEnd={() => setPick(null)}
                        onClick={() => { if (i.lock) { toast({ text: `${i.sku} waits for drawing ${i.drawing_no ?? ""} to be approved`.replace("  ", " "), tone: "info" }); return; } if (pick?.kind === "item" && pick.id === i.id) setPick(null); else startPick({ kind: "item", id: i.id }); }}
                      >
                        <b>{i.sku}</b>
                        {i.lock ? <span className={s.lk}>{i.lock}</span> : null}
                        <small>{i.remaining} × · {i.hours} h{i.volume_m3 !== null ? ` · ${n1(i.volume_m3)} m³` : ""}</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {pick && (
        <div className={s.bar} role="status">
          {selItem ? <>Placing <b>{selItem.sku}</b></> : <>Moving <b>{selEntry?.sku}</b></>}: tap a lit cell
          {selItem && maxCount > 1 && (
            <span className={s.stepper}>
              <button type="button" aria-label="Fewer pieces" onClick={() => setCount(Math.max(1, count - 1))}>−</button>
              <b aria-live="polite">{count}</b>
              <button type="button" aria-label="More pieces" onClick={() => setCount(Math.min(maxCount, count + 1))}>+</button>
              <span>pieces</span>
            </span>
          )}
          <Button size="sm" onClick={() => setPick(null)} loading={busy}>Cancel</Button>
        </div>
      )}

      {panel?.t === "entry" && (() => {
        const e = entryOf(panel.id);
        return e ? <EntryPanel key={e.id} entry={e} board={board} onClose={() => setPanel(null)} onMove={() => startPick({ kind: "entry", id: e.id })} onUnplan={() => void unplan(e)} onSaved={async () => load(week)} /> : null;
      })()}
      {panel?.t === "release" && (
        <SidePanel title="Release to D365" onClose={() => setPanel(null)} actions={<Button size="sm" variant="primary" loading={busy} onClick={() => void release()} data-guide="plan.release.confirm">{board.ordersWired ? `Create ${toRelease.length} production orders` : `Release ${toRelease.length}`}</Button>}>
          <div className={s.stack}>
            {!board.ordersWired && <div className={`${s.note} ${s.info}`} role="status">D365 is not connected for production orders yet. The pieces are marked released and wait there; nothing is created in D365.</div>}
            <table className={s.table}>
              <thead><tr><th>Element</th><th>Mould</th><th>Day</th></tr></thead>
              <tbody>
                {[...toRelease].sort((a, b) => a.plan_date.localeCompare(b.plan_date)).map((e) => (
                  <tr key={e.id}><td><b>{e.sku}</b> <span className={s.quiet}>#{e.piece_no}</span></td><td>{mouldOf(e.mould_id)?.name ?? "—"}</td><td>{dayLabel(e.plan_date)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </SidePanel>
      )}
      {panel?.t === "moulds" && <MouldsPanel moulds={board.moulds} canEdit={board.canEdit} onClose={() => setPanel(null)} onChanged={() => void load(week)} />}
    </div>
  );
}

function EntryPanel({ entry: e, board, onClose, onMove, onUnplan, onSaved }: { entry: PlanEntry; board: PlanBoard; onClose: () => void; onMove: () => void; onUnplan: () => void; onSaved: () => Promise<void> }) {
  const { toast } = useFeel();
  const [hours, setHours] = useState(String(e.hours));
  const [busy, setBusy] = useState(false);
  const m = board.moulds.find((x) => x.id === e.mould_id);
  const project = board.projects.find((p) => p.id === e.project_id);
  const tone = e.status === "cast" ? "green" : e.status === "released" ? "purple" : e.status === "repair" ? "amber" : "blue";

  async function saveHours() {
    setBusy(true);
    const r = await fetch(`/api/production-plan/entries/${e.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hours: Number(hours) }) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!r?.ok) { toast({ text: j?.error ?? "The hours could not be saved", tone: "error" }); return; }
    toast({ text: "Hours saved", tone: "success" });
    await onSaved();
  }

  return (
    <SidePanel
      title={`${e.sku} #${e.piece_no}`} subtitle={<StatusPill label={PLAN_STATUS_LABEL[e.status]} tone={tone} />} onClose={onClose}
      actions={board.canEdit ? <>{e.status !== "cast" && <Button size="sm" variant="primary" onClick={onMove} data-guide="plan.entry.move">Move</Button>}{e.status === "planned" && <Button size="sm" onClick={onUnplan} data-guide="plan.entry.unplan">Back to To plan</Button>}</> : undefined}
    >
      <div className={s.stack}>
        <dl className={s.dl}>
          <dt>Project</dt><dd>{project?.name ?? "—"}</dd>
          <dt>Drawing</dt><dd>{e.drawing_no ?? "—"}</dd>
          <dt>Mould</dt><dd>{m?.name ?? "—"}</dd>
          <dt>Day</dt><dd>{dayLabel(e.plan_date)}</dd>
          <dt>Concrete</dt><dd>{e.volume_m3 === null ? "—" : `${e.volume_m3} m³`}</dd>
          <dt>Steel</dt><dd>{e.steel_t === null ? "—" : `${e.steel_t} t`}</dd>
          {e.erp_order_ref && <><dt>D365 order</dt><dd>{e.erp_order_ref}</dd></>}
        </dl>
        {board.canEdit && e.status !== "cast" && (
          <div className={s.row}>
            <label className={s.row} style={{ gap: 8 }}>Hours<Input type="number" inputMode="decimal" min={0} max={48} step={0.25} value={hours} onChange={(x) => setHours(x.target.value)} style={{ width: 90 }} data-guide="plan.entry.hours" /></label>
            <Button size="sm" loading={busy} disabled={Number(hours) === e.hours} onClick={() => void saveHours()}>Update hours</Button>
          </div>
        )}
        {e.status === "released" && e.erp_state === "waiting" && <div className={`${s.note} ${s.info}`} role="status">Waiting for D365. The production order is not made there yet. Moving the piece only changes it here.</div>}
        {e.status === "released" && e.erp_state === "created" && <div className={`${s.note} ${s.info}`} role="status">Moving it changes the date of D365 order {e.erp_order_ref}.</div>}
        {e.erp_state === "failed" && <div className={s.note} role="alert">D365 refused this order: {e.erp_error ?? "no reason given"}. Release again to retry.</div>}
        {e.status === "cast" && <div className={`${s.note} ${s.info}`}>Cast on {dayLabel(e.plan_date)}, reported by D365.</div>}
        {e.status === "repair" && <div className={s.note}>D365 reports this piece for repair. Move it to plan it again.</div>}
      </div>
    </SidePanel>
  );
}
