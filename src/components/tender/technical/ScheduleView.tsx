"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import { Input, Select } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { scheduleSummary, type ScheduleSummary } from "@/lib/tender/technical/rules";
import type { ActivityInput, ActivitySource, ScheduleActivity } from "@/lib/tender/technical/types";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import { bidFetch } from "./api";
import type { BidStore } from "./useBidWorkspace";
import type { ReadyWorkspace } from "./Gate";
import { numberText } from "./view";
import { Chip, ErrorLine, Tile } from "./kit";
import s from "./technical.module.css";

// Schedule and resources: the four figures, people on site by week (stacked: supervision under direct workers) with a table of the same
// numbers, and the activities on a week timeline.

const SOURCE_LABEL: Record<ActivitySource, string> = { planner: "Planner", costing: "From costing", import: "Imported" };
const WEEKS_SHOWN = 12;
const DIRECT = "var(--blue)";
const SUPERVISION = "var(--amberc)";

const peakWeeks = (weeks: number[]) => (weeks.length === 1 ? `week ${weeks[0]}` : weeks.length <= 3 ? `weeks ${weeks.join(", ")}` : `${weeks.length} weeks, first week ${weeks[0]}`);

/** A round number at or above the peak that splits into five steps. */
function axisTop(peak: number): number {
  if (peak <= 5) return 5;
  const power = 10 ** Math.floor(Math.log10(peak / 5));
  const step = [1, 2, 5, 10].map((m) => m * power).find((x) => x * 5 >= peak) ?? 10 * power;
  return step * 5;
}

export function ManpowerChart({ summary }: { summary: ScheduleSummary }) {
  const W = 1120, H = 220, left = 40, base = 190, top = 14;
  const max = axisTop(summary.peak);
  const bw = (W - left) / Math.max(1, summary.weeks);
  const gap = bw > 12 ? 6 : bw > 4 ? 1.5 : 0;
  const y = (v: number) => base - (v / max) * (base - top);
  const every = Math.max(1, Math.ceil(summary.weeks / 14));
  const first = summary.histogram.findIndex((h) => h.direct + h.supervision === summary.peak);
  return (
    <svg className={s.chart} role="img" aria-label={`People on site by week. Peak ${summary.peak} in ${peakWeeks(summary.peak_weeks)}.`} viewBox={`0 0 ${W} ${H}`}>
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const v = (max / 5) * i;
        return (
          <g key={i}>
            <line x1={left} x2={W} y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x={left - 8} y={y(v) + 4} fontSize="11" fill="var(--hint)" textAnchor="end">{v}</text>
          </g>
        );
      })}
      {summary.histogram.map((h, i) => {
        const x = left + i * bw + gap / 2;
        const w = Math.max(0.5, bw - gap);
        const sup = base - y(h.supervision);
        const direct = base - y(h.direct);
        const split = sup > 0 && direct > 2 ? 2 : 0;
        return (
          <g key={h.week} data-week={h.week}>
            <title>{`Week ${h.week}: ${h.direct} direct, ${h.supervision} supervision, ${h.direct + h.supervision} in total`}</title>
            <rect x={x} y={top} width={w} height={base - top} fill="transparent" />
            {sup > 0 && <rect x={x} y={base - sup} width={w} height={sup} rx={Math.min(3, w / 3)} fill={SUPERVISION} />}
            {direct > 0 && <rect x={x} y={base - sup - direct} width={w} height={Math.max(0.5, direct - split)} rx={Math.min(3, w / 3)} fill={DIRECT} />}
            {(h.week - 1) % every === 0 && <text x={x + w / 2} y={208} fontSize="11" fill="var(--hint)" textAnchor="middle">W{h.week}</text>}
            {i === first && summary.peak > 0 && <text x={x + w / 2} y={y(summary.peak) - 5} fontSize="12" fontWeight="700" fill="var(--ink)" textAnchor="middle">{summary.peak}</text>}
          </g>
        );
      })}
    </svg>
  );
}

export default function ScheduleView({ opportunityId, store, workspace: w, cards, initialTable }: {
  opportunityId: string;
  store: BidStore;
  workspace: ReadyWorkspace;
  /** A phone starts on the table: the chart's week labels would be too small to read. */
  cards: boolean;
  initialTable?: boolean;
}) {
  const [chosen, setChosen] = useState<boolean | null>(initialTable ?? null);
  const asTable = chosen ?? cards;
  const [panel, setPanel] = useState<{ activity?: ScheduleActivity } | null>(null);
  const [supervision, setSupervision] = useState(String(w.setup.supervision_people));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [allWeeks, setAllWeeks] = useState(false);
  useEffect(() => { setSupervision(String(w.setup.supervision_people)); }, [w.setup.supervision_people]);

  const activities = w.activities.slice().sort((a, b) => a.sort_order - b.sort_order || a.start_week - b.start_week);
  const summary = scheduleSummary(activities, w.setup.supervision_people);
  const people = Number(supervision);
  const supervisionBad = supervision.trim() === "" || !(Number.isInteger(people) && people >= 0);
  const supervisionChanged = supervision !== String(w.setup.supervision_people);

  async function saveSupervision() {
    if (supervisionBad) return;
    setBusy(true);
    setError("");
    const res = await bidFetch(opportunityId, "/setup", "PUT", { ask: w.setup.ask, size: w.setup.size, pass_mark: w.setup.pass_mark, supervision_people: people });
    if (res.ok) await store.reload();
    else setError(res.error);
    setBusy(false);
  }

  return (
    <div className={s.col}>
      <div className={s.tiles} data-guide="tender.bid.schedule_tiles">
        <Tile label="Peak on site" value={summary.peak} sub={summary.peak ? `people, ${peakWeeks(summary.peak_weeks)}` : "people"} />
        <Tile label="Duration" value={summary.weeks} sub={summary.weeks === 1 ? "week" : "weeks"} />
        <Tile label="Direct man-hours" value={numberText(summary.man_hours)} sub={`across ${activities.length} ${activities.length === 1 ? "activity" : "activities"}`} />
        <Tile label="Hours from costing" info={BID_TIPS.hoursFromCosting} value={`${summary.costing_share}%`} />
      </div>

      <div className={s.actions} style={{ alignItems: "flex-end" }}>
        <Field label="Supervision people" info={BID_TIPS.supervision} guide="tender.bid.supervision" error={supervisionBad ? "Enter a whole number" : undefined} style={{ marginBottom: 0, maxWidth: 220 }}>
          <Input type="number" min="0" inputMode="numeric" value={supervision} disabled={!w.can_edit} onChange={(e) => setSupervision(e.target.value)} />
        </Field>
        {w.can_edit && supervisionChanged && <Button variant="secondary" loading={busy} disabled={supervisionBad} data-guide="tender.bid.supervision_save" onClick={() => void saveSupervision()}>Save</Button>}
      </div>
      <ErrorLine message={error} />

      <Card
        title="People on site by week" info={BID_TIPS.chart}
        action={summary.weeks ? <Button variant="quiet" size="sm" aria-pressed={asTable} data-guide="tender.bid.chart_table" onClick={() => setChosen(!asTable)}>{asTable ? "Show chart" : "Show table"}</Button> : undefined}
      >
        {summary.weeks === 0 ? (
          <div className={s.sub}>Add an activity to see the weeks.</div>
        ) : (
          <div data-guide="tender.bid.manpower">
            <div className={s.actions} style={{ marginBottom: 8 }}>
              <span className={s.legend}><span className={s.swatch} style={{ background: DIRECT }} />Direct workers</span>
              <span className={s.legend}><span className={s.swatch} style={{ background: SUPERVISION }} />Management and supervision</span>
            </div>
            {asTable ? (
              <>
                <div className={s.wrap}>
                  <table className={s.table}>
                    <thead><tr><th>Week</th><th className={s.num}>Direct</th><th className={s.num}>Supervision</th><th className={s.num}>Total</th></tr></thead>
                    <tbody>{(allWeeks ? summary.histogram : summary.histogram.slice(0, WEEKS_SHOWN)).map((h) => <tr key={h.week}><td style={{ height: 32 }}>W{h.week}</td><td className={s.num}>{h.direct}</td><td className={s.num}>{h.supervision}</td><td className={s.num}>{h.direct + h.supervision}</td></tr>)}</tbody>
                  </table>
                </div>
                {summary.histogram.length > WEEKS_SHOWN && <Button variant="quiet" aria-expanded={allWeeks} onClick={() => setAllWeeks(!allWeeks)}>{allWeeks ? "Show fewer" : `Show all ${summary.histogram.length} weeks`}</Button>}
              </>
            ) : (
              <div className={s.chartBox}><ManpowerChart summary={summary} /></div>
            )}
          </div>
        )}
      </Card>

      <Card title="Activities and equipment" action={w.can_edit ? <Button variant="primary" size="sm" data-guide="tender.bid.add_activity" onClick={() => setPanel({})}>Add activity</Button> : undefined}>
        <div className={s.rows} data-guide="tender.bid.activities">
          {activities.length === 0 && <div className={s.sub}>No activities yet.</div>}
          {activities.map((a) => (
            <div key={a.id} className={s.activity}>
              <div className={s.grow}><div className={s.title}>{a.name}</div>{a.equipment && <div className={s.sub}>{a.equipment}</div>}</div>
              <div className={s.timeline} aria-hidden="true">
                <span style={{ left: `${((a.start_week - 1) / Math.max(1, summary.weeks)) * 100}%`, width: `${(a.weeks / Math.max(1, summary.weeks)) * 100}%` }} />
              </div>
              <span className={s.sub} style={{ whiteSpace: "nowrap" }}>W{a.start_week} to W{a.start_week + a.weeks - 1}</span>
              <span style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: "nowrap" }}>{a.people} people</span>
              <Chip tone={a.source === "costing" ? "good" : "plain"} label={SOURCE_LABEL[a.source]} />
              {w.can_edit && <Button variant="quiet" size="sm" data-guide="tender.bid.edit_activity" aria-label={`Edit ${a.name}`} onClick={() => setPanel({ activity: a })}>Edit</Button>}
            </div>
          ))}
        </div>
      </Card>

      {panel && <ActivityPanel opportunityId={opportunityId} store={store} activity={panel.activity} nextOrder={activities.length} onClose={() => setPanel(null)} />}
    </div>
  );
}

function ActivityPanel({ opportunityId, store, activity, nextOrder, onClose }: { opportunityId: string; store: BidStore; activity?: ScheduleActivity; nextOrder: number; onClose: () => void }) {
  const { confirm } = useFeel();
  const [form, setForm] = useState({
    name: activity?.name ?? "", start: String(activity?.start_week ?? 1), weeks: String(activity?.weeks ?? 1), people: activity ? String(activity.people) : "",
    hours: activity ? String(activity.man_hours) : "", equipment: activity?.equipment ?? "", source: (activity?.source ?? "planner") as ActivitySource,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const field = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

  async function save() {
    const start = Number(form.start), weeks = Number(form.weeks), people = Number(form.people || 0), hours = Number(form.hours || 0);
    if (!form.name.trim()) { setError("Name the activity"); return; }
    if (!(Number.isInteger(start) && start >= 1 && Number.isInteger(weeks) && weeks >= 1)) { setError("Start week and weeks are whole numbers from 1"); return; }
    if (!(people >= 0 && hours >= 0)) { setError("People and man-hours are numbers from 0"); return; }
    setBusy(true);
    setError("");
    const body: ActivityInput = { name: form.name.trim(), start_week: start, weeks, people, man_hours: hours, equipment: form.equipment.trim() || null, source: form.source, ...(activity ? {} : { sort_order: nextOrder }) };
    const res = activity ? await bidFetch(opportunityId, `/schedule/${activity.id}`, "PATCH", body) : await bidFetch(opportunityId, "/schedule", "POST", body);
    setBusy(false);
    if (!res.ok) { setError(res.error); return; }
    await store.reload();
    onClose();
  }

  async function remove() {
    if (!activity || !(await confirm({ title: `Delete ${activity.name}?`, body: "The activity leaves the schedule.", confirmLabel: "Delete", tone: "danger" }))) return;
    const res = await bidFetch(opportunityId, `/schedule/${activity.id}`, "DELETE");
    if (!res.ok) { setError(res.error); return; }
    await store.reload();
    onClose();
  }

  return (
    <SidePanel title={activity?.name ?? "Add activity"} label="Activity" onClose={onClose}
      footer={
        <>
          {activity && <Button variant="quiet" disabled={busy} data-guide="tender.bid.activity_delete" style={{ minHeight: 44 }} onClick={() => void remove()}>Delete</Button>}
          <Button variant="primary" loading={busy} data-guide="tender.bid.activity_save" style={{ minHeight: 44, flex: "1 1 160px" }} onClick={() => void save()}>Save</Button>
        </>
      }>
      <div className={s.form}>
        <div className={s.wide}><ErrorLine message={error} /></div>
        <Field label="Activity" required style={{ gridColumn: "1 / -1" }}><Input value={form.name} onChange={field("name")} /></Field>
        <Field label="Start week"><Input type="number" min="1" inputMode="numeric" value={form.start} onChange={field("start")} /></Field>
        <Field label="Weeks"><Input type="number" min="1" inputMode="numeric" value={form.weeks} onChange={field("weeks")} /></Field>
        <Field label="People"><Input type="number" min="0" inputMode="numeric" value={form.people} onChange={field("people")} /></Field>
        <Field label="Man-hours"><Input type="number" min="0" inputMode="decimal" value={form.hours} onChange={field("hours")} /></Field>
        <Field label="Equipment" style={{ gridColumn: "1 / -1" }}><Input value={form.equipment} onChange={field("equipment")} /></Field>
        <Field label="Source">
          <Select value={form.source} onChange={field("source")}>
            {(Object.keys(SOURCE_LABEL) as ActivitySource[]).map((k) => <option key={k} value={k}>{SOURCE_LABEL[k]}</option>)}
          </Select>
        </Field>
      </div>
    </SidePanel>
  );
}
