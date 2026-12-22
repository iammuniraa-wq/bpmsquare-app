"use client";

import { useState, useMemo, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { c, pillar, type PillarKey } from "@/lib/theme";
import { cardStyle } from "@/components/Shell";
import Pill from "@/components/Pill";
import InfoTip from "@/components/ui/InfoTip";
import QuoteStatusPill from "@/components/QuoteStatusPill";
import { ROUTES, type QuoteStatusDef } from "@/lib/constants";
import type { AnalyticsMetricId } from "@/lib/constants";
import type { QuoteSummary, AnalyticsData } from "@/lib/data/labels";
import type { TenantFeatures } from "@/lib/constants";
import type { WorkcenterKey, ViewableWorkcenters } from "@/lib/workcenters";
import { AlertTriangle, CheckIcon } from "@/components/Icons";
import Pager from "@/components/Pager";
import { paginate, clampPage, DEFAULT_PAGE_SIZE } from "@/lib/paginate";
import { useCurrency } from "@/lib/tenant-context";
import { moneyFormatter } from "@/lib/currency";
import { csvCell } from "@/lib/import/template";
import ProjectProfitability from "@/components/projectFinance/ProjectProfitability";

// ── Helpers ───────────────────────────────────────────────────────────────────

const fmtDate = (s: string) =>
  new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

const CHART_COLORS = [
  pillar.blue.base, pillar.teal.base, pillar.purple.base, pillar.amber.base,
  pillar.green.base, pillar.red.base,
];

const td: React.CSSProperties = {
  padding: "10px 12px", borderBottom: `1px solid ${c.line}`,
  fontSize: 12.5, verticalAlign: "middle",
};
const th: React.CSSProperties = {
  ...td, color: c.hint, fontWeight: 500, background: c.panel2, whiteSpace: "nowrap",
};

// ── Chart Components ──────────────────────────────────────────────────────────


/** SVG Area / line chart */
function AreaChart({
  points, color = pillar.blue.base,
}: {
  points: Array<{ label: string; value: number }>;
  color?: string;
}) {
  const W = 300, H = 100;
  const PAD = { t: 12, r: 12, b: 28, l: 52 };
  const iW = W - PAD.l - PAD.r;
  const iH = H - PAD.t - PAD.b;
  const maxVal = Math.max(...points.map((p) => p.value), 1);
  const gridTicks = [0, 0.25, 0.5, 0.75, 1];

  const toX = (i: number) =>
    PAD.l + (points.length < 2 ? iW / 2 : (i / (points.length - 1)) * iW);
  const toY = (v: number) => PAD.t + (1 - v / maxVal) * iH;

  const line = points.map((p, i) => `${toX(i)},${toY(p.value)}`).join(" ");
  const area = `${toX(0)},${H - PAD.b} ${line} ${toX(points.length - 1)},${H - PAD.b}`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: H + 4 }}>
      {gridTicks.map((f, i) => (
        <g key={i}>
          <line x1={PAD.l} y1={toY(maxVal * f)} x2={W - PAD.r} y2={toY(maxVal * f)}
            stroke={c.line} strokeWidth={0.6} />
          {f > 0 && (
            <text x={PAD.l - 4} y={toY(maxVal * f) + 4}
              textAnchor="end" fontSize={8.5} fill={c.hint}>
              {maxVal * f >= 1000
                ? `${Math.round(maxVal * f / 1000)}k`
                : String(Math.round(maxVal * f))}
            </text>
          )}
        </g>
      ))}
      <polygon points={area} fill={color + "22"} />
      <polyline points={line} fill="none" stroke={color} strokeWidth={2} />
      {points.map((p, i) => (
        <g key={i}>
          <circle cx={toX(i)} cy={toY(p.value)} r={4} fill={color} />
          <text x={toX(i)} y={H - PAD.b + 16}
            textAnchor="middle" fontSize={9} fill={c.hint}>{p.label}</text>
        </g>
      ))}
    </svg>
  );
}


/** CSS vertical bar chart */
function VBarChart({
  rows, colorFn,
}: {
  rows: Array<{ label: string; value: number; href?: string }>;
  colorFn?: (i: number) => string;
}) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  const H = 90;
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 10, height: H + 28 }}>
      {rows.map((row, i) => {
        const barH  = Math.max(6, (row.value / max) * H);
        const color = colorFn ? colorFn(i) : CHART_COLORS[i % CHART_COLORS.length];
        const inner = (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, cursor: row.href ? "pointer" : "default" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color }}>{row.value}</span>
            <div style={{ width: "100%", height: barH, background: color, borderRadius: "4px 4px 0 0", transition: "opacity .15s" }}
              onMouseEnter={(e) => { if (row.href) (e.currentTarget as HTMLDivElement).style.opacity = "0.75"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLDivElement).style.opacity = "1"; }}
            />
            <span style={{ fontSize: 10, color: c.hint, textAlign: "center", lineHeight: 1.2 }}>{row.label}</span>
          </div>
        );
        return row.href ? (
          <Link key={row.label} href={row.href} style={{ flex: 1, textDecoration: "none" }}>{inner}</Link>
        ) : (
          <div key={row.label} style={{ flex: 1 }}>{inner}</div>
        );
      })}
    </div>
  );
}

/** CSS funnel chart */
function FunnelChart({ stages }: { stages: Array<{ stage: string; count: number; href?: string }> }) {
  const max = stages[0]?.count || 1;
  const colors = [pillar.blue.base, pillar.purple.base, pillar.teal.base, pillar.green.base];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {stages.map((s, i) => {
        const pct = Math.max(25, Math.round((s.count / max) * 100));
        const bar = (
          <div style={{
            width: `${pct}%`, height: 34, borderRadius: 6,
            background: colors[i % colors.length],
            display: "flex", alignItems: "center",
            justifyContent: "space-between", padding: "0 12px", boxSizing: "border-box",
            cursor: s.href ? "pointer" : "default",
            transition: "opacity .15s",
          }}
            onMouseEnter={(e) => { if (s.href) (e.currentTarget as HTMLDivElement).style.opacity = "0.8"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLDivElement).style.opacity = "1"; }}
          >
            <span style={{ fontSize: 12, fontWeight: 600, color: "#fff" }}>{s.stage}</span>
            <span style={{ fontSize: 15, fontWeight: 800, color: "#fff" }}>{s.count}</span>
          </div>
        );
        return (
          <div key={s.stage} style={{ display: "flex", justifyContent: "center" }}>
            {s.href ? <Link href={s.href} style={{ width: `${pct}%`, textDecoration: "none" }}>{bar}</Link> : bar}
          </div>
        );
      })}
    </div>
  );
}

/** SVG semi-circle gauge (half-donut) */
function GaugeChart({
  value, max, color, label,
}: {
  value: number; max: number; color: string; label: string;
}) {
  const r = 56;
  const arcLen = Math.PI * r; // half-circle arc ≈ 175.9
  const pct = max > 0 ? value / max : 0;
  const activeDash = pct * arcLen;

  return (
    <svg viewBox="0 0 160 100" width={160} height={100} style={{ display: "block", margin: "0 auto" }}>
      <path d="M 16 90 A 56 56 0 0 1 144 90"
        fill="none" stroke={c.line} strokeWidth={14} strokeLinecap="round" />
      <path d="M 16 90 A 56 56 0 0 1 144 90"
        fill="none" stroke={color} strokeWidth={14} strokeLinecap="round"
        strokeDasharray={`${activeDash} ${arcLen}`} strokeDashoffset={0} />
      <text x={80} y={68} textAnchor="middle" fontSize={20} fontWeight={700} fill={c.ink}>{value}/{max}</text>
      <text x={80} y={84} textAnchor="middle" fontSize={9} fill={c.hint}>{label}</text>
    </svg>
  );
}

/** Chart card wrapper */
function ChartCard({ title, children, href }: { title: string; children: React.ReactNode; href?: string }) {
  return (
    <div style={{ ...cardStyle }}>
      <div style={{
        fontSize: 12, fontWeight: 600, color: c.muted,
        letterSpacing: ".04em", textTransform: "uppercase", marginBottom: 16,
        display: "flex", alignItems: "center", justifyContent: "space-between",
      }}>
        {title}
        {href && (
          <Link href={href} style={{ fontSize: 11, fontWeight: 500, color: c.accent, textDecoration: "none", letterSpacing: 0 }}>
            View all →
          </Link>
        )}
      </div>
      {children}
    </div>
  );
}

/** Clickable donut segment overlay — renders transparent <a> arcs over the SVG */
function DonutChartNavigable({
  segments, size = 160, r = 54, sw = 22,
}: {
  segments: Array<{ label: string; value: number; color: string; href?: string }>;
  size?: number; r?: number; sw?: number;
}) {
  const cx = size / 2, cy = size / 2;
  const circ = 2 * Math.PI * r;
  const total = segments.reduce((s, x) => s + x.value, 0);
  if (!total) return null;

  let cumDash = 0;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} style={{ display: "block" }}>
      <g transform={`rotate(-90 ${cx} ${cy})`}>
        {segments.map((seg, i) => {
          const dash   = (seg.value / total) * circ;
          const offset = circ - cumDash;
          cumDash += dash;
          const el = (
            <circle key={i} cx={cx} cy={cy} r={r} fill="none"
              stroke={seg.color} strokeWidth={sw}
              strokeDasharray={`${dash} ${circ - dash}`}
              strokeDashoffset={offset}
              style={{ cursor: seg.href ? "pointer" : "default", opacity: 1, transition: "opacity .15s" }}
              onMouseEnter={(e) => { if (seg.href) (e.currentTarget as SVGCircleElement).style.opacity = "0.75"; }}
              onMouseLeave={(e) => { (e.currentTarget as SVGCircleElement).style.opacity = "1"; }}
            />
          );
          return seg.href ? (
            <a key={i} href={seg.href}>{el}</a>
          ) : el;
        })}
      </g>
      <text x={cx} y={cy - 6}  textAnchor="middle" fontSize={22} fontWeight={700} fill={c.ink}>{total}</text>
      <text x={cx} y={cy + 14} textAnchor="middle" fontSize={10} fill={c.hint}>total</text>
    </svg>
  );
}

/** Navigable legend — each row is a link */
function DonutLegendNav({ items }: { items: Array<{ label: string; value: number; color: string; href?: string }> }) {
  const total = items.reduce((s, x) => s + x.value, 0);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {items.map((item) => {
        const inner = (
          <>
            <div style={{ width: 10, height: 10, borderRadius: 2, background: item.color, flexShrink: 0 }} />
            <span style={{ fontSize: 12, color: c.ink, flex: 1 }}>{item.label}</span>
            <span style={{ fontSize: 12, fontWeight: 600, color: c.ink }}>{item.value}</span>
            <span style={{ fontSize: 11, color: c.hint }}>
              {total > 0 ? `${Math.round((item.value / total) * 100)}%` : "—"}
            </span>
          </>
        );
        return item.href ? (
          <Link key={item.label} href={item.href} style={{ display: "flex", alignItems: "center", gap: 8, textDecoration: "none" }}>
            {inner}
          </Link>
        ) : (
          <div key={item.label} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {inner}
          </div>
        );
      })}
    </div>
  );
}

/** Navigable horizontal bar chart */
function HBarChartNav({
  rows, colorFn,
}: {
  rows: Array<{ label: string; value: number; sub?: string; href?: string }>;
  colorFn?: (i: number) => string;
}) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {rows.map((row, i) => {
        const pct   = Math.max(4, (row.value / max) * 100);
        const color = colorFn ? colorFn(i) : CHART_COLORS[i % CHART_COLORS.length];
        const content = (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
              <span style={{ fontSize: 12, color: row.href ? c.accent : c.ink }}>{row.label}</span>
              <span style={{ fontSize: 12, fontWeight: 700, color }}>{row.sub ?? row.value}</span>
            </div>
            <div style={{ height: 8, background: c.line, borderRadius: 4, overflow: "hidden" }}>
              <div style={{ width: `${pct}%`, height: "100%", background: color, borderRadius: 4, transition: "width .3s" }} />
            </div>
          </>
        );
        return row.href ? (
          <Link key={row.label} href={row.href} style={{ textDecoration: "none", display: "block" }}>
            {content}
          </Link>
        ) : (
          <div key={row.label}>{content}</div>
        );
      })}
    </div>
  );
}


/** One thin stacked composition bar (parts of a whole) with 2px segment gaps. */
function SegmentStrip({ segments, height = 10 }: {
  segments: Array<{ label: string; value: number; color: string }>; height?: number;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  if (total === 0) return <div style={{ height, borderRadius: height / 2, background: c.line }} />;
  return (
    <div style={{ display: "flex", gap: 2, height, borderRadius: height / 2, overflow: "hidden" }}>
      {segments.filter((s) => s.value > 0).map((s, i) => (
        <div key={i} title={`${s.label}: ${s.value}`} style={{ flex: s.value, background: s.color, minWidth: 4 }} />
      ))}
    </div>
  );
}

function StripLegend({ items }: { items: Array<{ label: string; value: number | string; color: string }> }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "5px 14px" }}>
      {items.map((it, i) => (
        <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, color: c.muted, whiteSpace: "nowrap" }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: it.color, flexShrink: 0 }} />
          {it.label}
          <span style={{ fontWeight: 700, color: c.ink, fontVariantNumeric: "tabular-nums" }}>{it.value}</span>
        </span>
      ))}
    </div>
  );
}

/** Approval-queue summary: pending count is the headline; history is chips. */
function QueueSummary({ pending, noun, chips, href }: {
  pending: number; noun: string;
  chips: Array<{ label: string; value: number; color: string }>; href: string;
}) {
  const hot = pending > 0;
  return (
    <Link href={href} style={{ textDecoration: "none", display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <div style={{
          width: 46, height: 46, borderRadius: 12, flexShrink: 0,
          background: hot ? pillar.amber.bg : pillar.green.bg,
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          {hot ? <AlertTriangle size={20} color={pillar.amber.fg} /> : <CheckIcon size={20} color={pillar.green.fg} />}
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, color: hot ? pillar.amber.fg : c.ink, fontVariantNumeric: "tabular-nums" }}>{pending}</div>
          <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>
            {hot ? `pending ${noun} awaiting review` : `no pending ${noun} — all clear`}
          </div>
        </div>
      </div>
      {chips.some((ch) => ch.value > 0) && <StripLegend items={chips} />}
    </Link>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

// ── Metric metadata — label + feature gate + owning workcenter ───────────────
// `workcenter` gates the metric by the caller's Business Role visibility: a
// WFM-only supervisor granted Analytics sees the WFM metrics but not the
// CRM/service ones. Metrics with no workcenter are always shown (subject to
// feature + admin-hidden).
const METRIC_META: Record<AnalyticsMetricId, { label: string; feature?: keyof TenantFeatures; workcenter?: WorkcenterKey; info?: string }> = {
  // Per person, not per workspace: present only to keep this map exhaustive, and left out of the show/hide list below.
  my_briefing:            { label: "My day (daily briefing)", feature: "ai_assistant" },
  // Present because METRIC_META is exhaustive over AnalyticsMetricId, not because they belong on Reports: they are dashboard blocks that read
  // the tender desk data (docs/design/tender-desk.md), left out of the show / hide list below.
  tender_open_pipeline:     { label: "Tenders: open pipeline",         feature: "gcc_tender", workcenter: "pipeline" },
  tender_weighted:          { label: "Tenders: weighted by chance",    feature: "gcc_tender", workcenter: "pipeline", info: "Each open deal's value times its chance of winning, added up." },
  tender_closing_soon:      { label: "Tenders: closing in 14 days",    feature: "gcc_tender", workcenter: "pipeline" },
  tender_win_rate:          { label: "Tenders: win rate",              feature: "gcc_tender", workcenter: "pipeline" },
  tender_buyout_committed:  { label: "Tenders: buy-out committed",     feature: "gcc_tender", workcenter: "pipeline" },
  tender_by_stage:          { label: "Tenders: pipeline by stage",     feature: "gcc_tender", workcenter: "pipeline" },
  tender_closing_list:      { label: "Tenders: bids closing soonest",  feature: "gcc_tender", workcenter: "pipeline" },
  tender_won_lost:          { label: "Tenders: won and lost by month", feature: "gcc_tender", workcenter: "pipeline" },
  tender_by_client:         { label: "Tenders: open value by client",  feature: "gcc_tender", workcenter: "pipeline" },
  tender_attention:         { label: "Tenders: needs you today",       feature: "gcc_tender", workcenter: "pipeline" },
  tender_trend:             { label: "Tenders: open pipeline trend",   feature: "gcc_tender", workcenter: "pipeline" },
  tender_deadlines:         { label: "Tenders: bid deadlines",         feature: "gcc_tender", workcenter: "pipeline" },
  tender_buyout:            { label: "Tenders: buy-out against budget", feature: "gcc_tender", workcenter: "pipeline" },
  // Project cost and profitability (docs/design/pcbs-project-dashboards.md): the KPI tiles and blocks are dashboard-only; pf_portfolio is the
  // "Project profitability" table of this page. The loader decides who may see cost and margin (workspace setting), so the workcenter is Contract projects.
  pf_margin_at_risk:        { label: "Projects: margin at risk",       feature: "project_dashboards", workcenter: "contract_projects" },
  pf_forecast_margin:       { label: "Projects: forecast margin",      feature: "project_dashboards", workcenter: "contract_projects" },
  pf_cost_to_complete:      { label: "Projects: cost to complete",     feature: "project_dashboards", workcenter: "contract_projects" },
  pf_billing_behind:        { label: "Projects: behind on billing",    feature: "project_dashboards", workcenter: "contract_projects" },
  pf_portfolio:             { label: "Project profitability",          feature: "project_dashboards", workcenter: "contract_projects" },
  pf_cash:                  { label: "Projects: billing plan and cash", feature: "project_dashboards", workcenter: "contract_projects" },
  // D365 insights blocks: dashboard-only, listed to keep this map exhaustive.
  ei_status: { label: "Production orders by status", feature: "erp_insights", workcenter: "contract_projects" },
  ei_late: { label: "Production orders: late", feature: "erp_insights", workcenter: "contract_projects" },
  ei_progress: { label: "Item requirements: progress", feature: "erp_insights", workcenter: "contract_projects" },
  ei_by_project: { label: "Production by project", feature: "erp_insights", workcenter: "contract_projects" },
  ei_due_weeks: { label: "Production: due by week", feature: "erp_insights", workcenter: "contract_projects" },
  ei_snapshot: { label: "Production: project snapshot", feature: "erp_insights", workcenter: "contract_projects" },
  // Core-module metrics also carry their 0067 feature flag: workcenter
  // visibility alone doesn't stop a tenant ADMIN (who sees every
  // workcenter) from getting CRM widgets in a module the tenant never
  // bought (e.g. a WFM-only workspace).
  accounts:               { label: "Accounts KPI",         feature: "accounts", workcenter: "accounts" },
  contacts:               { label: "Contacts KPI",         feature: "contacts", workcenter: "contacts" },
  assets:                 { label: "Assets KPI",           feature: "assets", workcenter: "assets" },
  products:               { label: "Products KPI",         feature: "products", workcenter: "products" },
  pipeline_open_value:    { label: "Pipeline KPI",         feature: "pipeline", workcenter: "pipeline" },
  rfq_open:               { label: "RFQs KPI",             feature: "rfq", workcenter: "rfqs" },
  estimates_open:         { label: "Estimates KPI",        feature: "estimator", workcenter: "estimates" },
  inbox_open:             { label: "Inbox KPI",            feature: "inbox", workcenter: "inbox" },
  sales_orders_open:      { label: "Sales Orders KPI",     feature: "sales_orders", workcenter: "sales_orders" },
  drawings_waiting:       { label: "Drawings KPI",         feature: "drawing_register", workcenter: "drawing_register" },
  quality_open_ncrs:      { label: "Open NCRs KPI",        feature: "quality", workcenter: "quality" },
  sq_pipeline:            { label: "Standard quotes: open and accepted", feature: "standard_quotes", workcenter: "standard_quotes" },
  sq_by_status:           { label: "Standard quotes by status", feature: "standard_quotes", workcenter: "standard_quotes" },
  abm_targets_engaged:    { label: "ABM targets engaged KPI", feature: "abm", workcenter: "abm" },
  open_cases:             { label: "Open Cases KPI",       feature: "cases", workcenter: "cases" },
  work_orders:            { label: "Work Orders KPI",      feature: "work_orders", workcenter: "work_orders" },
  contracts:              { label: "Contracts KPI",       feature: "amc",      workcenter: "amc" },
  leads:                  { label: "Leads KPI",           feature: "leads",    workcenter: "leads" },
  technicians:            { label: "Technicians KPI",      feature: "technicians", workcenter: "technicians" },
  accounts_by_type:       { label: "Accounts by type",     feature: "accounts", workcenter: "accounts" },
  lead_funnel:            { label: "Lead pipeline funnel", feature: "leads",    workcenter: "leads" },
  assets_by_kind:         { label: "Assets by kind",       feature: "assets", workcenter: "assets" },
  quote_trend:            { label: "Quote value trend",     feature: "quotations", workcenter: "quotations" },
  case_status:            { label: "Case status bars",      feature: "cases", workcenter: "cases" },
  work_order_status:      { label: "Work orders by status", feature: "work_orders", workcenter: "work_orders" },
  technician_availability:{ label: "Technician availability", feature: "technicians", workcenter: "technicians" },
  revenue_overview:       { label: "Revenue overview",    feature: "invoices", workcenter: "invoices" },
  invoices_by_status:     { label: "Invoices by status",  feature: "invoices", workcenter: "invoices" },
  loaner_availability:    { label: "Loaner availability",   feature: "assets", workcenter: "assets" },
  recent_activity:        { label: "Recent activity",      feature: "accounts", workcenter: "accounts" },
  account_news:           { label: "Client news",          feature: "accounts", workcenter: "accounts" },
  // Present because METRIC_META is exhaustive over AnalyticsMetricId, not
  // because it belongs on Reports -- it carries no tenant data to report on.
  // `accounts` scopes it to someone who already has a reason to be here.
  business_news:          { label: "Business news",        feature: "accounts", workcenter: "accounts" },
  quote_outcomes:         { label: "Quote won/lost value",  feature: "quotations", workcenter: "quotations" },
  quote_overdue:          { label: "Quote overdue",         feature: "quotations", workcenter: "quotations" },
  quote_source:           { label: "Quote source (cases vs standalone)", feature: "quotations", workcenter: "quotations" },
  wfm_attendance_today:   { label: "Attendance by site (today)", feature: "wfm", workcenter: "wfm" },
  wfm_night_shift_cost:   { label: "Night shift cost (today)",   feature: "wfm", workcenter: "wfm" },
  wfm_corrections_queue:    { label: "Corrections queue",         feature: "wfm", workcenter: "wfm" },
  wfm_leave_requests_queue: { label: "Leave requests queue",      feature: "wfm", workcenter: "wfm" },
  wfm_recheck_queue:        { label: "Flagged-for-review queue",   feature: "wfm", workcenter: "wfm" },
  wfm_site_headcount:       { label: "Headcount by site",         feature: "wfm", workcenter: "wfm" },
  wfm_workforce_composition:{ label: "Workforce composition",     feature: "wfm", workcenter: "wfm" },
  wfm_leave_taken_by_type:  { label: "Leave taken by type (YTD)", feature: "wfm", workcenter: "wfm" },
  wfm_project_hours:        { label: "Hours by project (this month)", feature: "wfm_projects", workcenter: "wfm" },
  wfm_project_budget:       { label: "Project budget burn",           feature: "wfm_projects", workcenter: "wfm" },
  wfm_project_billing:      { label: "Project billing (this month)",  feature: "wfm_projects", workcenter: "wfm" },
};

const hm = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m`;

export default function ReportsClient({
  rows: initialRows,
  analytics: a,
  features,
  hiddenMetrics: initialHidden,
  isAdmin,
  quoteStatuses,
  viewableWorkcenters,
}: {
  rows: QuoteSummary[];
  analytics: AnalyticsData;
  features: TenantFeatures;
  hiddenMetrics: AnalyticsMetricId[];
  isAdmin: boolean;
  quoteStatuses: QuoteStatusDef[];
  viewableWorkcenters: ViewableWorkcenters;
}) {
  const router = useRouter();
  const cur = useCurrency();
  const inr = moneyFormatter(cur, { maximumFractionDigits: 0 });
  const [, startTransition] = useTransition();
  const [rows]            = useState<QuoteSummary[]>(initialRows);
  const [filterStatus, setFilterStatus]   = useState<string>("");
  const [filterAccount, setFilterAccount] = useState("");
  const [sortKey, setSortKey]             = useState<"date" | "total" | "ref">("date");
  const [sortDir, setSortDir]             = useState<"asc" | "desc">("desc");
  const [filtersOpen, setFiltersOpen]     = useState(false);
  const [page, setPage]                   = useState(1);
  const [adaptOpen, setAdaptOpen]         = useState(false);
  const [hidden, setHidden]               = useState<Set<AnalyticsMetricId>>(new Set(initialHidden));
  const [saving, setSaving]               = useState(false);

  const canViewWc = (wc?: WorkcenterKey): boolean =>
    !wc || viewableWorkcenters === "all" || viewableWorkcenters.includes(wc);

  // A metric is visible if: (a) not feature-gated or feature is enabled, (b) the
  // caller's Business Role can view its workcenter, AND (c) not hidden by admin.
  function isVisible(id: AnalyticsMetricId): boolean {
    const meta = METRIC_META[id];
    if (meta.feature && !features[meta.feature]) return false;
    if (!canViewWc(meta.workcenter)) return false;
    return !hidden.has(id);
  }

  async function toggleHidden(id: AnalyticsMetricId) {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id); else next.add(id);
    setHidden(next);
    setSaving(true);
    await fetch("/api/settings/entities", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ analytics_hidden: [...next] }),
    });
    setSaving(false);
    startTransition(() => router.refresh());
  }

  const filtered = useMemo(() => {
    const base = rows
      .filter((r) => !filterStatus  || r.quote.status === filterStatus)
      .filter((r) => !filterAccount || r.account.name.toLowerCase().includes(filterAccount.toLowerCase()));

    return base.slice().sort((a, b) => {
      let cmp = 0;
      if (sortKey === "date")  cmp = a.quote.created_at.localeCompare(b.quote.created_at);
      if (sortKey === "total") cmp = a.quote.total - b.quote.total;
      if (sortKey === "ref")   cmp = a.quote.ref.localeCompare(b.quote.ref);
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [rows, filterStatus, filterAccount, sortKey, sortDir]);

  const quotePage = clampPage(page, filtered.length, DEFAULT_PAGE_SIZE);
  const pageQuotes = paginate(filtered, quotePage, DEFAULT_PAGE_SIZE);

  const toggleSort = (key: typeof sortKey) => {
    if (sortKey === key) setSortDir((d) => d === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir("desc"); }
  };
  const sortArrow = (key: typeof sortKey) =>
    sortKey === key ? (sortDir === "asc" ? " ↑" : " ↓") : "";

  const exportCsv = () => {
    const header = "Ref,Account,Status,Lines,Total,Date,Valid Until";
    // csvCell quotes the value and neutralises a leading = + - @ (a typed account name is
    // otherwise run as a formula when the file is opened in Excel; audit 2026-10-21).
    const csvRows = filtered.map((r) =>
      [r.quote.ref, r.account.name, r.quote.status, r.lineCount,
       r.quote.total, r.quote.created_at, r.quote.valid_until ?? ""].map((v) => csvCell(String(v ?? ""))).join(",")
    );
    const blob = new Blob([header + "\n" + csvRows.join("\n")], { type: "text/csv" });
    const url  = URL.createObjectURL(blob);
    const el   = document.createElement("a");
    el.href = url; el.download = "quotes.csv"; el.click();
    URL.revokeObjectURL(url);
  };

  // Derived chart data — with navigation hrefs
  const accountDonutSegs = a.accountsByType.map((x, i) => ({
    label: x.label, value: x.count, color: CHART_COLORS[i],
    href: `${ROUTES.accounts}?type=${x.type}`,
  }));
  const assetDonutSegs = a.assetsByKind.map((x, i) => ({
    label: x.label, value: x.count, color: CHART_COLORS[i],
    href: `${ROUTES.assets}?kind=${x.kind}`,
  }));
  const quoteTrendPoints = a.quoteTrend.map((p) => ({
    label: p.dateLabel, value: p.cumulative,
  }));
  const pillarTone: Record<string, PillarKey> = {
    marketing: "purple", sales: "teal", service: "blue",
    field: "amber", finance: "green",
  };

  const kpiTiles: Array<{ id: AnalyticsMetricId; label: string; value: number; color: string; href: string }> = [
    { id: "accounts",    label: "Accounts",    value: a.totals.accounts,        color: pillar.blue.fg,   href: ROUTES.accounts },
    { id: "contacts",    label: "Contacts",    value: a.totals.contacts,        color: c.ink,            href: ROUTES.contacts },
    { id: "assets",      label: "Assets",      value: a.totals.customerAssets,  color: pillar.teal.fg,   href: ROUTES.assets },
    { id: "open_cases",  label: "Open cases",  value: a.totals.openCases,       color: pillar.amber.fg,  href: `${ROUTES.cases}?filter=open` },
    { id: "work_orders", label: "Work orders", value: a.totals.workOrders,      color: pillar.purple.fg, href: ROUTES.workOrders },
    { id: "contracts",   label: "Contracts",   value: a.totals.activeContracts, color: pillar.green.fg,  href: ROUTES.amc },
    { id: "leads",       label: "Leads",       value: a.totals.leads,           color: c.ink,            href: ROUTES.leads },
    { id: "technicians", label: "Technicians", value: a.totals.technicians,     color: pillar.blue.fg,   href: ROUTES.technicians },
  ];

  return (
    <>
      {/* ── Adapt panel ── */}
      {isAdmin && (
        <div style={{ marginBottom: 16, display: "flex", justifyContent: "flex-end" }}>
          <button
            onClick={() => setAdaptOpen((o) => !o)}
            style={{
              fontSize: 12, padding: "5px 14px", borderRadius: 7, cursor: "pointer",
              border: `1px solid ${c.line}`, background: adaptOpen ? c.accentbg : c.panel2,
              color: adaptOpen ? c.accent : c.muted, fontWeight: 600,
            }}
          >
            {adaptOpen ? "✕ Close" : "⚙ Adapt"}
            {saving && <span style={{ marginLeft: 6, opacity: 0.6 }}>saving…</span>}
          </button>
        </div>
      )}

      {adaptOpen && isAdmin && (
        <div style={{
          ...cardStyle, marginBottom: 20,
          display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 8,
        }}>
          <div style={{ gridColumn: "1 / -1", fontSize: 12, fontWeight: 600, color: c.muted, textTransform: "uppercase", letterSpacing: ".04em", marginBottom: 4 }}>
            Show / hide metrics
          </div>
          {(Object.entries(METRIC_META) as [AnalyticsMetricId, typeof METRIC_META[AnalyticsMetricId]][]).filter(([id]) => id !== "my_briefing" && !id.startsWith("tender_") && !(id.startsWith("pf_") && id !== "pf_portfolio")).map(([id, meta]) => {
            const featureOff = meta.feature && !features[meta.feature];
            const isHidden   = hidden.has(id);
            return (
              <label key={id} style={{
                display: "flex", alignItems: "center", gap: 8, cursor: featureOff ? "not-allowed" : "pointer",
                opacity: featureOff ? 0.4 : 1,
              }}>
                <input
                  type="checkbox"
                  checked={!isHidden && !featureOff}
                  disabled={!!featureOff}
                  onChange={() => !featureOff && toggleHidden(id)}
                  style={{ accentColor: c.accent, width: 14, height: 14 }}
                />
                <span style={{ fontSize: 12.5, color: c.ink }}>{meta.label}</span>
                {meta.info && <InfoTip label={meta.label}>{meta.info}</InfoTip>}
                {featureOff && <span style={{ fontSize: 11, color: c.hint }}>(feature off)</span>}
              </label>
            );
          })}
        </div>
      )}

      {/* ── KPI tiles ── */}
      <div style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))",
        gap: 10, marginBottom: 20,
      }}>
        {kpiTiles.filter((s) => isVisible(s.id as AnalyticsMetricId)).map((s) => (
          <Link key={s.label} href={s.href} style={{ textDecoration: "none" }}>
            <div style={{
              background: c.panel, border: `1px solid ${c.line}`, borderRadius: 10,
              padding: "12px 14px", cursor: "pointer", transition: "border-color .15s",
            }}
              onMouseEnter={(e) => (e.currentTarget.style.borderColor = c.accent)}
              onMouseLeave={(e) => (e.currentTarget.style.borderColor = c.line)}
            >
              <div style={{ fontSize: 10.5, color: c.hint, textTransform: "uppercase", letterSpacing: ".04em" }}>
                {s.label}
              </div>
              <div style={{ fontSize: 24, fontWeight: 700, color: s.color, marginTop: 4 }}>{s.value}</div>
            </div>
          </Link>
        ))}
      </div>

      {/* ── Row 1: Accounts donut · Lead funnel · Assets donut ── */}
      {(isVisible("accounts_by_type") || isVisible("lead_funnel") || isVisible("assets_by_kind")) && (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14, marginBottom: 14 }}>

        {isVisible("accounts_by_type") && <ChartCard title="Accounts by type" href={ROUTES.accounts}>
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            <DonutChartNavigable segments={accountDonutSegs} />
            <DonutLegendNav items={accountDonutSegs} />
          </div>
        </ChartCard>}

        {isVisible("lead_funnel") && <ChartCard title="Lead pipeline funnel" href={ROUTES.leads}>
          <FunnelChart stages={a.leadFunnel.map((s, i) => ({
            ...s,
            href: i === 0 ? ROUTES.leads
                : i === 3 ? `${ROUTES.leads}?status=won`
                : `${ROUTES.leads}?status=${i === 1 ? "inspecting" : "quoted"}`,
          }))} />
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 14 }}>
            {a.leadFunnel.slice(1).map((s, i) => {
              const prev = a.leadFunnel[i].count;
              const conv = prev > 0 ? Math.round((s.count / prev) * 100) : 0;
              return (
                <span key={s.stage} style={{ fontSize: 11, color: c.hint }}>
                  → {s.stage}: <strong style={{ color: c.ink }}>{conv}%</strong>
                </span>
              );
            })}
          </div>
        </ChartCard>}

        {isVisible("assets_by_kind") && <ChartCard title="Assets by kind" href={ROUTES.assets}>
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            <DonutChartNavigable segments={assetDonutSegs} />
            <div>
              <DonutLegendNav items={assetDonutSegs} />
              <div style={{ marginTop: 12, paddingTop: 10, borderTop: `1px solid ${c.line}` }}>
                <div style={{ fontSize: 11, color: c.hint, marginBottom: 6 }}>Loaner stock</div>
                <div style={{ display: "flex", gap: 16 }}>
                  <Link href={`${ROUTES.assets}?kind=loaner`} style={{ textDecoration: "none" }}>
                    <div style={{ fontSize: 18, fontWeight: 700, color: pillar.teal.fg }}>{a.loanerStock.available}</div>
                    <div style={{ fontSize: 10, color: c.hint }}>available</div>
                  </Link>
                  <div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: pillar.amber.fg }}>{a.loanerStock.onLoan}</div>
                    <div style={{ fontSize: 10, color: c.hint }}>on loan</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </ChartCard>}
      </div>
      )}

      {/* ── Row 2: Area chart · Case status bars ── */}
      {(isVisible("quote_trend") || isVisible("case_status")) && (
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 14, marginBottom: 14 }}>

        {isVisible("quote_trend") && <ChartCard title="Cumulative quote value" href={ROUTES.quotations}>
          <AreaChart points={quoteTrendPoints} color={pillar.blue.base} />
          <div style={{ display: "flex", gap: 20, marginTop: 12, flexWrap: "wrap" }}>
            {a.quotesByStatus.map((s, i) => (
              <Link key={s.status} href={`${ROUTES.quotations}?status=${s.status}`} style={{ textDecoration: "none" }}>
                <div style={{ fontSize: 10, color: c.hint, textTransform: "capitalize" }}>{s.label}</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: CHART_COLORS[i] }}>{inr(s.value)}</div>
              </Link>
            ))}
          </div>
        </ChartCard>}

        {isVisible("case_status") && <ChartCard title="Service case status" href={ROUTES.cases}>
          <HBarChartNav
            rows={a.casesByStatus.map((x) => ({
              label: x.label, value: x.count,
              href: `${ROUTES.cases}?filter=${x.status === "in_repair" ? "in_repair" : x.status === "closed" || x.status === "buyback" || x.status === "scrapped" ? "closed" : "open"}`,
            }))}
          />
        </ChartCard>}
      </div>
      )}

      {/* ── Row 2.5: Quote won/lost value · Overdue · Source ── */}
      {(isVisible("sq_pipeline") || isVisible("sq_by_status")) && (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 14 }}>

        {isVisible("sq_pipeline") && <ChartCard title="Standard quotes" href={ROUTES.standardQuotes}>
          <div style={{ display: "flex", gap: 20 }}>
            <div style={{ flex: 1, textAlign: "center" }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: c.ink }}>{a.standardQuotes.open}</div>
              <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>Open</div>
              <div style={{ fontSize: 11, color: c.muted, marginTop: 2 }}>{inr(a.standardQuotes.openValue)}</div>
            </div>
            <div style={{ flex: 1, textAlign: "center" }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: c.ink }}>{inr(a.standardQuotes.acceptedValue)}</div>
              <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>Accepted</div>
            </div>
          </div>
        </ChartCard>}

        {isVisible("sq_by_status") && <ChartCard title="Standard quotes by status" href={ROUTES.standardQuotes}>
          <HBarChartNav
            rows={a.standardQuotes.byStatus.map((x) => ({ label: x.label, value: x.value, sub: `${x.count} · ${inr(x.value)}` }))}
            colorFn={(i) => [pillar.blue.base, pillar.amber.base, pillar.green.base, pillar.red.base, pillar.purple.base][i % 5]}
          />
        </ChartCard>}

      </div>
      )}

      {(isVisible("quote_outcomes") || isVisible("quote_overdue") || isVisible("quote_source")) && (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 14 }}>

        {isVisible("quote_outcomes") && <ChartCard title="Quote outcome value" href={ROUTES.quotations}>
          <HBarChartNav
            rows={[
              { label: "Won",     value: a.quoteOutcomeTotals.won,     sub: inr(a.quoteOutcomeTotals.won) },
              { label: "Lost",    value: a.quoteOutcomeTotals.lost,    sub: inr(a.quoteOutcomeTotals.lost) },
              { label: "Dropped", value: a.quoteOutcomeTotals.dropped, sub: inr(a.quoteOutcomeTotals.dropped) },
              { label: "Open",    value: a.quoteOutcomeTotals.open,    sub: inr(a.quoteOutcomeTotals.open) },
            ]}
            colorFn={(i) => [pillar.green.base, pillar.red.base, pillar.amber.base, pillar.blue.base][i]}
          />
        </ChartCard>}

        {isVisible("quote_overdue") && <ChartCard title="Quote overdue" href={ROUTES.quotations}>
          <div style={{ textAlign: "center", padding: "10px 0" }}>
            <div style={{ fontSize: 32, fontWeight: 700, color: a.quoteOverdueCount > 0 ? pillar.amber.fg : c.ink }}>{a.quoteOverdueCount}</div>
            <div style={{ fontSize: 11, color: c.hint, marginTop: 4 }}>Past valid-until, still open</div>
          </div>
        </ChartCard>}

        {isVisible("quote_source") && <ChartCard title="Quote source" href={ROUTES.quotations}>
          <div style={{ display: "flex", gap: 20 }}>
            <div style={{ flex: 1, textAlign: "center" }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: c.ink }}>{a.quoteSource.caseLinked.count}</div>
              <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>From cases</div>
              <div style={{ fontSize: 11.5, color: pillar.purple.fg, marginTop: 2 }}>{inr(a.quoteSource.caseLinked.value)}</div>
            </div>
            <div style={{ flex: 1, textAlign: "center" }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: c.ink }}>{a.quoteSource.standalone.count}</div>
              <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>Standalone</div>
              <div style={{ fontSize: 11.5, color: c.muted, marginTop: 2 }}>{inr(a.quoteSource.standalone.value)}</div>
            </div>
          </div>
        </ChartCard>}
      </div>
      )}

      {/* ── Row 3: Work orders vbar · Technician gauge · Revenue hbar ── */}
      {(isVisible("work_order_status") || isVisible("technician_availability") || isVisible("revenue_overview")) && (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 14 }}>

        {isVisible("work_order_status") && <ChartCard title="Work orders by status" href={ROUTES.workOrders}>
          <VBarChart
            rows={a.workOrdersByStatus.map((x) => ({ label: x.label, value: x.count, href: `${ROUTES.workOrders}?status=${x.status}` }))}
            colorFn={(i) => [pillar.amber.base, pillar.blue.base, pillar.teal.base][i]}
          />
        </ChartCard>}

        {isVisible("technician_availability") && <ChartCard title="Technician availability" href={ROUTES.technicians}>
          <GaugeChart
            value={a.techniciansByStatus.find((t) => t.status === "active")?.count ?? 0}
            max={a.totals.technicians}
            color={pillar.teal.base}
            label="active"
          />
          <div style={{ display: "flex", justifyContent: "center", gap: 20, marginTop: 8 }}>
            {a.techniciansByStatus.map((t) => (
              <Link key={t.status} href={`${ROUTES.technicians}?status=${t.status}`} style={{ textDecoration: "none", textAlign: "center" }}>
                <div style={{
                  fontSize: 18, fontWeight: 700,
                  color: t.status === "active"   ? pillar.teal.fg
                       : t.status === "on_leave" ? pillar.amber.fg : c.muted,
                }}>{t.count}</div>
                <div style={{ fontSize: 10, color: c.hint }}>{t.label}</div>
              </Link>
            ))}
          </div>
        </ChartCard>}

        {isVisible("revenue_overview") && <ChartCard title="Revenue overview" href={ROUTES.invoices}>
          <HBarChartNav
            rows={[
              { label: "AMC contracts",  value: a.contractStats.totalValue, sub: inr(a.contractStats.totalValue), href: ROUTES.amc },
              { label: "Quotes pipeline", value: a.quotesByStatus.reduce((s, x) => s + x.value, 0), sub: inr(a.quotesByStatus.reduce((s, x) => s + x.value, 0)), href: ROUTES.quotations },
              ...a.invoicesByStatus.map((inv) => ({
                label: `Invoices (${inv.label})`,
                value: inv.value || 1,
                sub:   `${inv.count} · ${inr(inv.value)}`,
                href:  `${ROUTES.invoices}?status=${inv.status}`,
              })),
            ]}
            colorFn={(i) => [pillar.green.base, pillar.blue.base, pillar.purple.base, pillar.teal.base][i]}
          />
          <div style={{ marginTop: 14, borderTop: `1px solid ${c.line}`, paddingTop: 10, display: "flex", gap: 20 }}>
            <Link href={ROUTES.amc} style={{ textDecoration: "none" }}>
              <div style={{ fontSize: 10, color: c.hint }}>Active contracts</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: pillar.green.fg }}>{a.contractStats.activeCount}</div>
            </Link>
            <Link href={ROUTES.amc} style={{ textDecoration: "none" }}>
              <div style={{ fontSize: 10, color: c.hint }}>Total AMC value</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: pillar.green.fg }}>{inr(a.contractStats.totalValue)}</div>
            </Link>
          </div>
        </ChartCard>}
      </div>
      )}

      {/* ── Row 3b: WFM attendance by site · Night shift cost ── */}
      {(isVisible("wfm_attendance_today") || isVisible("wfm_night_shift_cost")) && (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 14 }}>

        {isVisible("wfm_attendance_today") && <ChartCard title="Attendance by site (today)" href={ROUTES.wfmLiveBoard}>
          {a.wfmAttendanceBySite.length === 0 ? (
            <div style={{ fontSize: 12, color: c.hint, textAlign: "center", padding: "12px 0" }}>No employees yet.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {a.wfmAttendanceBySite.map((s) => {
                const expected = s.onTime + s.late + s.absent;
                return (
                  <div key={s.site} style={{ padding: "6px 0" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 5 }}>
                      <span style={{ fontSize: 12, fontWeight: 600, color: c.ink }}>{s.site}</span>
                      <span style={{ fontSize: 11, color: c.hint, fontVariantNumeric: "tabular-nums" }}>{s.onTime + s.late}/{expected} in</span>
                    </div>
                    <SegmentStrip height={8} segments={[
                      { label: "On time", value: s.onTime, color: pillar.green.base },
                      { label: "Late",    value: s.late,   color: pillar.amber.base },
                      { label: "Absent",  value: s.absent, color: pillar.red.base },
                    ]} />
                  </div>
                );
              })}
              <div style={{ marginTop: 6 }}>
                <StripLegend items={[
                  { label: "On time", value: a.wfmAttendanceBySite.reduce((s, x) => s + x.onTime, 0), color: pillar.green.base },
                  { label: "Late",    value: a.wfmAttendanceBySite.reduce((s, x) => s + x.late, 0),   color: pillar.amber.base },
                  { label: "Absent",  value: a.wfmAttendanceBySite.reduce((s, x) => s + x.absent, 0), color: pillar.red.base },
                ]} />
              </div>
            </div>
          )}
        </ChartCard>}

        {isVisible("wfm_night_shift_cost") && <ChartCard title="Night shift cost (today)" href={ROUTES.wfmLiveBoard}>
          <GaugeChart value={a.wfmNightShiftCost.count} max={Math.max(a.wfmNightShiftCost.count, 1)} color={pillar.purple.base} label="on night shift" />
          <div style={{ textAlign: "center", marginTop: 8 }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: pillar.purple.fg }}>{inr(a.wfmNightShiftCost.amount)}</div>
            <div style={{ fontSize: 10, color: c.hint }}>allowance today</div>
          </div>
        </ChartCard>}
      </div>
      )}

      {/* ── Row 3c: WFM corrections · leave requests · recheck queues ── */}
      {(isVisible("wfm_corrections_queue") || isVisible("wfm_leave_requests_queue") || isVisible("wfm_recheck_queue")) && (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 14 }}>
        {isVisible("wfm_corrections_queue") && <ChartCard title="Corrections queue" href={ROUTES.wfmCorrections}>
          {(() => {
            const m = new Map(a.wfmCorrectionsByStatus.map((x) => [x.status, x.count]));
            return <QueueSummary pending={m.get("pending") ?? 0} noun="corrections" href={ROUTES.wfmCorrections} chips={[
              { label: "Approved", value: m.get("approved") ?? 0, color: pillar.green.base },
              { label: "Rejected", value: m.get("rejected") ?? 0, color: pillar.red.base },
            ]} />;
          })()}
        </ChartCard>}
        {isVisible("wfm_leave_requests_queue") && <ChartCard title="Leave requests" href={ROUTES.wfmLeave}>
          {(() => {
            const m = new Map(a.wfmLeaveRequestsByStatus.map((x) => [x.status, x.count]));
            return <QueueSummary pending={m.get("pending") ?? 0} noun="leave requests" href={ROUTES.wfmLeave} chips={[
              { label: "Approved", value: m.get("approved") ?? 0, color: pillar.green.base },
              { label: "Rejected", value: m.get("rejected") ?? 0, color: pillar.red.base },
            ]} />;
          })()}
        </ChartCard>}
        {isVisible("wfm_recheck_queue") && <ChartCard title="Flagged for review" href={ROUTES.wfmCorrections}>
          {(() => {
            const m = new Map(a.wfmRecheckByStatus.map((x) => [x.status, x.count]));
            return <QueueSummary pending={m.get("pending") ?? 0} noun="flags" href={ROUTES.wfmCorrections} chips={[
              { label: "Responded", value: m.get("responded") ?? 0, color: pillar.blue.base },
              { label: "Resolved",  value: m.get("resolved") ?? 0,  color: pillar.green.base },
              { label: "Dismissed", value: m.get("dismissed") ?? 0, color: c.hint },
            ]} />;
          })()}
        </ChartCard>}
      </div>
      )}

      {/* ── Row 3f: Project profitability (contract projects: planned margin, buy-out, bridge, lights). Null when this person may not see cost and margin. ── */}
      {isVisible("pf_portfolio") && a.projectFinance?.status === "ok" && <ProjectProfitability data={a.projectFinance} />}

      {/* ── Row 3e: Project costing -- hours by project · budget burn · billing ── */}
      {(isVisible("wfm_project_hours") || isVisible("wfm_project_budget") || isVisible("wfm_project_billing")) && (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 14 }}>
        {isVisible("wfm_project_hours") && <ChartCard title="Hours by project (this month)" href={ROUTES.wfmProjects}>
          {a.wfmProjectHours.length === 0 ? (
            <div style={{ fontSize: 12, color: c.hint, textAlign: "center", padding: "12px 0" }}>No hours booked this month yet.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ fontSize: 11, color: c.hint }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: c.ink, fontVariantNumeric: "tabular-nums" }}>
                  {hm(a.wfmProjectHours.reduce((s, x) => s + x.minutes, 0))}
                </span>{" "}worked · {hm(a.wfmProjectHours.find((x) => x.id === null)?.minutes ?? 0)} unassigned
              </div>
              <HBarChartNav
                rows={a.wfmProjectHours.slice(0, 8).map((x) => ({ label: x.name, value: Math.round(x.minutes / 6) / 10, href: x.id ? ROUTES.wfmProject(x.id) : ROUTES.wfmRoster }))}
                colorFn={(i) => (a.wfmProjectHours[i]?.id ? pillar.blue.base : pillar.amber.base)}
              />
            </div>
          )}
        </ChartCard>}
        {isVisible("wfm_project_budget") && <ChartCard title="Project budget burn" href={ROUTES.wfmProjects}>
          {a.wfmProjectBudget.length === 0 ? (
            <div style={{ fontSize: 12, color: c.hint, textAlign: "center", padding: "12px 0" }}>No project with a budget and hours yet.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {a.wfmProjectBudget.slice(0, 6).map((p) => (
                <div key={p.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 4 }}>
                    <Link href={ROUTES.wfmProject(p.id)} style={{ fontSize: 12, fontWeight: 600, color: c.ink, textDecoration: "none" }}>{p.name}</Link>
                    <span style={{ fontSize: 11, color: p.pct > 100 ? pillar.red.fg : c.hint, fontVariantNumeric: "tabular-nums" }}>{hm(p.workedMinutes)} · {p.pct}% of {p.budgetHours}h</span>
                  </div>
                  <SegmentStrip height={8} segments={[
                    { label: "Used", value: Math.min(p.pct, 100), color: p.pct > 100 ? pillar.red.base : p.pct > 80 ? pillar.amber.base : pillar.green.base },
                    { label: "Left", value: Math.max(0, 100 - p.pct), color: c.line },
                  ]} />
                </div>
              ))}
            </div>
          )}
        </ChartCard>}
        {isVisible("wfm_project_billing") && <ChartCard title="Project billing (this month)" href={ROUTES.wfmProjects}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <Link href={ROUTES.invoices} style={{ textDecoration: "none" }}>
              <div style={{ fontSize: 10, color: c.hint }}>Invoiced from hours</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: pillar.green.fg }}>{inr(a.wfmProjectBilling.invoicedAmount)}</div>
              <div style={{ fontSize: 10, color: c.hint }}>{a.wfmProjectBilling.invoicedCount} invoice{a.wfmProjectBilling.invoicedCount === 1 ? "" : "s"}</div>
            </Link>
            <Link href={ROUTES.wfmProjects} style={{ textDecoration: "none" }}>
              <div style={{ fontSize: 10, color: c.hint }}>Waiting to be billed</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: a.wfmProjectBilling.unbilledMinutes > 0 ? pillar.amber.fg : c.ink }}>{hm(a.wfmProjectBilling.unbilledMinutes)}</div>
              <div style={{ fontSize: 10, color: c.hint }}>on {a.wfmProjectBilling.unbilledProjects} project{a.wfmProjectBilling.unbilledProjects === 1 ? "" : "s"}</div>
            </Link>
          </div>
        </ChartCard>}
      </div>
      )}

      {/* ── Row 3d: WFM headcount by site · workforce composition · leave taken ── */}
      {(isVisible("wfm_site_headcount") || isVisible("wfm_workforce_composition") || isVisible("wfm_leave_taken_by_type")) && (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginBottom: 14 }}>
        {isVisible("wfm_site_headcount") && <ChartCard title="Headcount by site" href={ROUTES.wfmEmployees}>
          {a.wfmHeadcountBySite.length === 0 ? (
            <div style={{ fontSize: 12, color: c.hint, textAlign: "center", padding: "12px 0" }}>No active employees yet.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ fontSize: 11, color: c.hint }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: c.ink, fontVariantNumeric: "tabular-nums" }}>
                  {a.wfmHeadcountBySite.reduce((s, x) => s + x.count, 0)}
                </span>{" "}active employees
              </div>
              <HBarChartNav
                rows={[...a.wfmHeadcountBySite].sort((x, y) => y.count - x.count).map((x) => ({ label: x.site, value: x.count }))}
                colorFn={() => pillar.blue.base}
              />
            </div>
          )}
        </ChartCard>}
        {isVisible("wfm_workforce_composition") && <ChartCard title="Workforce composition" href={ROUTES.wfmEmployees}>
          {(() => {
            const { totalActive, supervisors, fullTime, contractors } = a.wfmWorkforceComposition;
            const other = Math.max(0, totalActive - fullTime - contractors);
            const segs = [
              { label: "Full-time",   value: fullTime,    color: pillar.blue.base },
              { label: "Contractors", value: contractors, color: pillar.teal.base },
              ...(other > 0 ? [{ label: "Other", value: other, color: c.hint }] : []),
            ];
            return totalActive === 0
              ? <div style={{ fontSize: 12, color: c.hint, textAlign: "center", padding: "12px 0" }}>No active employees yet.</div>
              : (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                    <span style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, color: c.ink, fontVariantNumeric: "tabular-nums" }}>{totalActive}</span>
                    <span style={{ fontSize: 11, color: c.hint }}>active · {supervisors} supervisor{supervisors === 1 ? "" : "s"}</span>
                  </div>
                  <SegmentStrip segments={segs} />
                  <StripLegend items={segs} />
                </div>
              );
          })()}
        </ChartCard>}
        {isVisible("wfm_leave_taken_by_type") && <ChartCard title="Leave taken (YTD)" href={ROUTES.wfmLeave}>
          {(() => {
            if (a.wfmLeaveTakenByType.length === 0) {
              return <div style={{ fontSize: 12, color: c.hint, textAlign: "center", padding: "12px 0" }}>No leave recorded this year.</div>;
            }
            const fmtD = (d: number) => (Number.isInteger(d) ? d : Math.round(d * 10) / 10);
            const sorted = [...a.wfmLeaveTakenByType].sort((x, y) => y.days - x.days);
            const otherDays = sorted.slice(4).reduce((s, x) => s + x.days, 0);
            const segments = [
              ...sorted.slice(0, 4).map((x, i) => ({ label: x.type, value: fmtD(x.days), color: CHART_COLORS[i % CHART_COLORS.length] })),
              ...(otherDays > 0 ? [{ label: "Other", value: fmtD(otherDays), color: c.hint }] : []),
            ];
            return (
              <div style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
                <DonutChartNavigable segments={segments} size={130} r={44} sw={18} />
                <div style={{ flex: 1, minWidth: 140 }}>
                  <DonutLegendNav items={segments} />
                </div>
              </div>
            );
          })()}
        </ChartCard>}
      </div>
      )}

      {/* ── Row 4: Activity feed · Invoices + Loaner gauge ── */}
      {(isVisible("recent_activity") || isVisible("invoices_by_status") || isVisible("loaner_availability")) && (
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 14, marginBottom: 20 }}>

        {isVisible("recent_activity") && <ChartCard title="Recent activity">
          {a.recentActivity.map((act, i) => {
            const pk = (pillarTone[act.pillar] ?? "blue") as PillarKey;
            return (
              <div key={i} style={{
                display: "flex", gap: 12, alignItems: "flex-start",
                padding: "10px 0",
                borderBottom: i < a.recentActivity.length - 1 ? `1px solid ${c.line}` : "none",
              }}>
                <div style={{
                  width: 8, height: 8, borderRadius: "50%",
                  marginTop: 5, flexShrink: 0, background: pillar[pk].base,
                }} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 12.5, color: c.ink }}>{act.text}</div>
                  <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>
                    {act.accountName} · {new Date(act.at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
                  </div>
                </div>
                <Pill label={act.pillar} tone={pk} />
              </div>
            );
          })}
        </ChartCard>}

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {isVisible("invoices_by_status") && <ChartCard title="Invoices by status" href={ROUTES.invoices}>
            <HBarChartNav
              rows={a.invoicesByStatus.map((x) => ({
                label: x.label, value: x.count, sub: `${x.count} · ${inr(x.value)}`,
                href: `${ROUTES.invoices}?status=${x.status}`,
              }))}
              colorFn={(i) => [pillar.purple.base, pillar.blue.base, pillar.teal.base][i]}
            />
          </ChartCard>}

          {isVisible("loaner_availability") && <ChartCard title="Loaner availability" href={ROUTES.assets}>
            <GaugeChart
              value={a.loanerStock.available}
              max={a.loanerStock.total}
              color={pillar.blue.base}
              label="available"
            />
          </ChartCard>}
        </div>
      </div>
      )}

      {/* ── Quote table (gated by the quotations MODULE and workcenter — the
          workcenter check alone doesn't stop a tenant admin, who sees every
          workcenter, in a workspace that never bought Quotations) ── */}
      {features?.quotations === true && canViewWc("quotations") && (
      <div style={{ ...cardStyle }}>
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          flexWrap: "wrap", gap: 10, marginBottom: 14,
        }}>
          <div style={{
            fontSize: 12, fontWeight: 600, color: c.muted,
            letterSpacing: ".04em", textTransform: "uppercase",
          }}>
            Quotations — {filtered.length} of {rows.length}
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <button
              onClick={() => setFiltersOpen((o) => !o)}
              style={{
                fontSize: 12, padding: "5px 12px", borderRadius: 7,
                border: `1px solid ${c.line}`, cursor: "pointer",
                background: filtersOpen ? c.accentbg : c.panel2, color: c.ink,
              }}
            >
              {filtersOpen ? "▲ Hide filters" : "▼ Filters"}
            </button>
            <button
              onClick={exportCsv}
              style={{
                fontSize: 12, padding: "5px 12px", borderRadius: 7,
                border: `1px solid ${c.line}`, cursor: "pointer",
                background: c.panel2, color: c.ink,
              }}
            >
              ↓ Export CSV
            </button>
          </div>
        </div>

        {filtersOpen && (
          <div style={{
            display: "flex", gap: 10, flexWrap: "wrap",
            marginBottom: 14, padding: "12px 14px",
            background: c.panel2, borderRadius: 8,
          }}>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                onClick={() => setFilterStatus("")}
                style={{
                  fontSize: 12, padding: "5px 12px", borderRadius: 20,
                  border: "none", cursor: "pointer", fontWeight: 600,
                  background: filterStatus === "" ? c.accent : c.line,
                  color:      filterStatus === "" ? "#fff" : c.muted,
                }}
              >All</button>
              {quoteStatuses.map((s) => (
                <button key={s.value}
                  onClick={() => setFilterStatus(filterStatus === s.value ? "" : s.value)}
                  style={{
                    fontSize: 12, padding: "5px 12px", borderRadius: 20,
                    border: "none", cursor: "pointer", fontWeight: 600,
                    background: filterStatus === s.value ? s.color : c.line,
                    color:      filterStatus === s.value ? "#fff" : c.muted,
                  }}
                >{s.label}</button>
              ))}
            </div>
            <input
              value={filterAccount}
              onChange={(e) => setFilterAccount(e.target.value)}
              placeholder="Search account…"
              style={{
                border: `1px solid ${c.line}`, borderRadius: 7,
                padding: "5px 12px", fontSize: 12, color: c.ink,
                background: c.panel, fontFamily: "inherit", outline: "none",
              }}
            />
          </div>
        )}

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                {([
                  { label: "Ref",     key: "ref"   as const, right: false },
                  { label: "Account", key: null,             right: false },
                  { label: "Status",  key: null,             right: false },
                  { label: "Lines",   key: null,             right: false },
                  { label: `Total ${cur.symbol}`, key: "total" as const, right: true  },
                  { label: "Date",    key: "date"  as const, right: false },
                ]).map(({ label, key, right }) => (
                  <th key={label}
                    onClick={key ? () => toggleSort(key) : undefined}
                    style={{
                      ...th, textAlign: right ? "right" : "left",
                      cursor: key ? "pointer" : "default", userSelect: "none",
                    }}>
                    {label}{key ? sortArrow(key) : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ ...td, textAlign: "center", padding: "28px 0", color: c.hint }}>
                    No quotes match filters
                  </td>
                </tr>
              ) : pageQuotes.map(({ quote, account, lineCount }) => (
                <tr key={quote.id}>
                  <td style={td}>
                    <Link href={ROUTES.quotation(quote.id)}
                      style={{ fontWeight: 600, color: c.accent, fontFamily: "monospace" }}>
                      {quote.ref}
                    </Link>
                  </td>
                  <td style={td}>
                    <Link href={ROUTES.account(account.id)} style={{ color: c.ink }}>{account.name}</Link>
                  </td>
                  <td style={td}>
                    <QuoteStatusPill status={quote.status} statuses={quoteStatuses} />
                  </td>
                  <td style={{ ...td, color: c.muted }}>{lineCount} items</td>
                  <td style={{ ...td, textAlign: "right", fontWeight: 600 }}>{inr(quote.total)}</td>
                  <td style={{ ...td, color: c.muted }}>{fmtDate(quote.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ padding: "4px 2px 0" }}>
          <Pager page={quotePage} total={filtered.length} pageSize={DEFAULT_PAGE_SIZE} onPage={setPage} />
        </div>
      </div>
      )}
    </>
  );
}
