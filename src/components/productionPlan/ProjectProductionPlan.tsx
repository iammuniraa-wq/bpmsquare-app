import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import Card from "@/components/ui/Card";
import EmptyState from "@/components/ui/EmptyState";
import { ROUTES } from "@/lib/constants";
import { firstWeekday } from "@/lib/productionPlan/rules";
import { failureOf, loadPlanConfig, loadProjectPlan } from "@/lib/productionPlan/server";
import { projectPlanSummary } from "@/lib/productionPlan/summary";
import { PLAN_TIPS } from "@/lib/productionPlan/tips";
import s from "./PlanBoard.module.css";

// The "Production plan" tab of a contract project: how far its pieces are, and the weeks they are planned in. Read only; the board changes them.

const PARTS = [
  { key: "cast", label: "Cast", color: "var(--greenink)" },
  { key: "released", label: "Released", color: "var(--purpleink)" },
  { key: "planned", label: "Planned", color: "var(--blueink)" },
  { key: "repair", label: "Repair", color: "var(--amberink)" },
  { key: "toPlan", label: "Not planned", color: "var(--muted)" },
  { key: "waiting", label: "Waiting for drawing", color: "var(--redink)" },
] as const;

const range = (weekStart: string) => {
  const f = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const end = new Date(new Date(`${weekStart}T00:00:00Z`).getTime() + 6 * 86_400_000).toISOString().slice(0, 10);
  return `${f(weekStart)} to ${f(end)}`;
};

export default async function ProjectProductionPlan({ admin, tenantId, userId, projectId }: { admin: SupabaseClient; tenantId: string; userId: string; projectId: string }) {
  let plan, week;
  try {
    [plan, week] = await Promise.all([loadProjectPlan(admin, tenantId, userId, projectId), loadPlanConfig(admin, tenantId).then((c) => firstWeekday(c.settings.workingDays))]);
  } catch (e) {
    return <p role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>{failureOf(e).error}</p>;
  }
  if (plan.pending) return <p role="alert" style={{ fontSize: 13, color: "var(--amberink)" }}>The production plan needs a database update (migration 0286). Ask your administrator to apply it.</p>;
  const sum = projectPlanSummary(plan.entries, plan.items, week);
  const board = `${ROUTES.productionPlan}?project=${projectId}`;
  if (sum.total === 0) return <EmptyState title="Nothing to plan yet" text="Elements appear here once this project's released drawings have their items made." />;
  return (
    <div style={{ display: "grid", gap: 14 }}>
      <Card title="Pieces of this project" info={PLAN_TIPS.projectTab} action={<Link href={board} className={s.linkBtn} data-guide="plan.project.open">Open plant board</Link>} padding={0}>
        <div className={s.bigBar} role="img" aria-label={PARTS.map((p) => `${sum[p.key]} ${p.label}`).join(", ")}>
          {PARTS.map((p) => (sum[p.key] ? <i key={p.key} style={{ width: `${(sum[p.key] / sum.total) * 100}%`, background: p.color }} /> : null))}
        </div>
        <div className={s.figs}>{PARTS.map((p) => <div key={p.key}><b>{sum[p.key]}</b>{p.label}</div>)}</div>
      </Card>
      <Card title="By week" padding={0}>
        {sum.weeks.length === 0 ? <p className={s.quiet} style={{ padding: "0 16px 16px", margin: 0 }}>No piece is planned yet.</p> : (
          <table className={s.table}>
            <thead><tr><th>Week</th><th className={s.num}>Cast</th><th className={s.num}>Released</th><th className={s.num}>Planned</th><th /></tr></thead>
            <tbody>
              {sum.weeks.map((w) => (
                <tr key={w.weekStart}>
                  <td>Week {w.week} · {range(w.weekStart)}</td><td className={s.num}>{w.cast}</td><td className={s.num}>{w.released}</td><td className={s.num}>{w.planned}</td>
                  <td><Link href={`${board}&week=${w.weekStart}`} className={s.linkBtn}>Open on board</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
