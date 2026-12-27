"use client";

import Tabs from "@/components/ui/Tabs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { selfieRequiredFor, locationRequiredFor } from "@/lib/wfm/punchRules";
import LocationHelp from "@/components/wfm/LocationHelp";
import DeviceSetupCard from "@/components/wfm/DeviceSetupCard";
import FaceEnrollModal from "@/components/wfm/FaceEnrollModal";
import DayColumn from "@/components/wfm/DayColumn";
import { computeDayHours } from "@/lib/wfm/hours";
import { geoPermissionState, describeCameraError } from "@/lib/wfm/devicePermissions";
import { useIsMobile } from "@/lib/useIsMobile";
import { ROUTES } from "@/lib/constants";
import { createBrowserSupabase } from "@/lib/supabase-browser";
import { useCurrency } from "@/lib/tenant-context";
import { formatMoney } from "@/lib/currency";
import { c, pillar, statusInk } from "@/lib/theme";
import { cardStyle } from "@/components/Shell";
import Pill from "@/components/Pill";
import Donut from "@/components/Donut";
import PushOptIn from "@/components/wfm/PushOptIn";
import MonthTimeline from "@/components/wfm/MonthTimeline";
import LeaveRangePicker, { type LeaveDayContext } from "@/components/wfm/LeaveRangePicker";
import InfoTip from "@/components/ui/InfoTip";
import { formatWeekOff, leavePayLabel, type ResolvedLeaveRule } from "@/lib/wfm/typeRules";
import { TYPE_RULE_TIPS } from "@/app/(app)/settings/workforce/tips";
import PunchAudit from "@/components/wfm/PunchAudit";
import {
  allowedKinds, isOtKind, PUNCH_KIND_GROUP, PUNCH_KIND_LABEL,
  type PresenceKind, type PunchState, type LeaveRequestStatus,
  type AdvanceRequestKind, type WfmAdvanceRequest,
  type ClarificationAnchorType, type WfmClarificationThread, type WfmClarificationMessage,
} from "@/lib/wfm/types";
import { enqueuePunch, flushQueue, listQueuedPunches, listRejectedPunches, discardRejectedPunch, type QueuedPunch } from "@/lib/wfm/offlineQueue";
import { useIsNextgen3Layer } from "@/lib/tenant-context";
import { celebrate } from "@/lib/celebrate";
import Pager from "@/components/Pager";
import { paginate, clampPage } from "@/lib/paginate";
import { plannedLoads, refreshLoads, type MeLoaded, type MeLoadSet } from "@/lib/wfm/meLoadPlan";
import ShowOlder from "@/components/wfm/ShowOlder";

// The consent copy ships separately (bilingual EN + regional). Placeholder
// per requirements: CONSENT_TEXT_DE_EN_PLACEHOLDER.
const CONSENT_TEXT = `To record your attendance, this app captures:

• A selfie at every check-in, check-out and break
• Your location (GPS) at the time of each punch, which is converted into a street address using a mapping service (Ola Maps) so your supervisor can see where a punch was made

This data is used only for attendance and payroll summary purposes, is visible to your supervisor and employer, and punch selfies are automatically deleted after the configured retention period. You can request deletion of your data when you leave the organisation.

By tapping "I agree", you consent to this collection under India's DPDP Act.`;

type MeState = {
  employee: {
    id: string; full_name: string; employee_code: string | null;
    wfm_role: "employee" | "supervisor"; consent_recorded_at: string | null;
    phone?: string | null; employment_type?: string | null;
  } | null;
  is_supervisor: boolean;
  state: PunchState;
  today: { id: string; kind: PresenceKind; ts: string }[];
  running_minutes: number;
  break_minutes: number;
  home_site: { id: string; name: string } | null;
  shift: { name: string; start_time: string; end_time: string } | null;
  /** Where today's hours go (project costing). Null = module off or nothing applies. */
  today_project?: { id: string; name: string; source: string } | null;
  timezone: string;
  /** Optional punch-type groups this tenant has switched on. */
  punch_types?: { ot: boolean; mobile_work: boolean; business_trip: boolean };
  /** Whether mobile_work_start (WFH) is legal today -- an approved
   *  wfm_advance_requests row covers it. False also means "not requested". */
  wfh_approved_today?: boolean;
  /** 2nd Saturday of the month under the Saturday rule -- a full holiday;
   *  starting a normal session is blocked, only OT is offered. */
  is_second_saturday_today?: boolean;
  require_location?: boolean;
  selfie_mode?: "off" | "shift" | "all";
  employee_self_service?: boolean;
  /** KAN-29 part 2. Which remote working a supervisor gave this person; null = none set. */
  remote_mode?: "wfh" | "site" | "both" | null;
  /** The exact punches this phone may use, or null for no restriction. The punch route enforces the same list. */
  phone_kinds?: PresenceKind[] | null;
  passkey_login?: boolean;
  face_punch?: "off" | "kiosk";
  deduct_breaks?: boolean;
  face_enrolled?: boolean;
  upcoming: {
    date: string; is_day_off: boolean; shift_name: string | null;
    start_time: string | null; end_time: string | null; is_night_shift: boolean;
    source: "roster" | "standing"; note: string | null;
  }[];
  pending_rechecks: {
    id: string; target_date: string; recheck_type: "time" | "selfie" | "both";
    message: string; status: string; created_at: string;
  }[];
};

type MonthTotals = {
  days_present: number; working_minutes: number; late_marks: number;
  half_day_deductions: number; paid_leave_days: number; unpaid_leave_days: number;
  holiday_days: number; night_shifts: number; night_allowance_total: number; incomplete_days: number;
  // Present in the API payload since the OT work; surfaced on the employee's
  // own month view so overtime isn't a number only their supervisor can see.
  absent_days?: number; ot_minutes?: number; ot_amount?: number; ot_pending_minutes?: number;
};
type BreakSegment = { start: string; end: string | null; minutes: number };
type WorkSession = { in: string; out: string | null; gross_minutes: number; break_minutes: number; net_minutes: number; breaks: BreakSegment[] };
type DayRecord = {
  date: string; first_in: string | null; last_out: string | null;
  sessions: WorkSession[];
  breaks: BreakSegment[];
  net_minutes: number; gross_minutes: number; break_minutes: number;
  late: boolean; absent: boolean;
  incomplete: boolean; on_leave: { name: string; category: string } | null;
  holiday: string | null; is_week_off: boolean; punches: number;
  ot_minutes: number; ot_pending_minutes: number;
  ot_segments: { start: string; end: string; minutes: number; status: string }[];
};
type LeaveBalance = { leave_type_id: string; name: string; category: string; quota: number; used: number; balance: number; period?: "year" | "month"; monthly_limit?: number | null; paid_days_per_month?: number | null; rule?: ResolvedLeaveRule; pay_source?: "workspace" | "type" };
/** What differs for this person because of their employment type (rules by employment type); empty when nothing does. */
type TypeRuleNotes = { active: boolean; typeLabel: string; notOffered: string[]; weekOff: number[] | null };
type Holiday = { id: string; date: string; name: string; applies_to: string; applies_to_label?: string };
type CorrectionRequest = {
  id: string; target_date: string; status: "pending" | "approved" | "rejected";
  requested_change: { issue: string; by?: string; proposed_ts?: string }; reason_text: string; supervisor_remark: string | null;
};
type LeaveRequest = {
  id: string; leave_type_id?: string; date_from: string; date_to: string; half_day: boolean;
  reason_text: string; status: LeaveRequestStatus; supervisor_remark: string | null;
  wfm_leave_types: { name: string; category: string } | null;
  created_at: string;
};

type Geo = { lat: number; lng: number; accuracy_m: number } | null;
type Tab = "profile" | "home" | "time" | "timeline" | "requests" | "calendar";
type TimeView = "daily" | "monthly";

const LEAVE_INSIGHTS_LS_KEY = "bms_wfm_leave_insights";
const DAY_PAGE_SIZE = 10;

// Attendance leads (client decision 2026-08-22): punching in and out is what
// the page is for -- the profile hub is a tab, not the landing.
const TABS: { key: Tab; label: string }[] = [
  { key: "home", label: "Attendance" },
  { key: "time", label: "Time" },
  { key: "requests", label: "Requests" },
  { key: "profile", label: "Profile" },
  { key: "timeline", label: "Timeline" },
  { key: "calendar", label: "Calendar" },
];

const KIND_LABEL: Record<PresenceKind, string> = {
  check_in: "Check in", check_out: "Check out", break_start: "Break", break_end: "End break",
  ot_in: "OT in", ot_out: "OT out",
  mobile_work_start: "Work from home", mobile_work_end: "End work from home",
  business_trip_start: "Site visit", business_trip_end: "End site visit",
};
const ISSUE_LABEL: Record<string, string> = {
  missing_check_in: "Missing check-in", missing_check_out: "Missing check-out",
  missing_break_start: "Missing break start", missing_break_end: "Missing break end",
  wrong_time: "Wrong time", other: "Other",
};
const STATUS_TONE: Record<string, "amber" | "green" | "red"> = { pending: "amber", approved: "green", rejected: "red" };

const fmtHM = (mins: number) => `${Math.floor(mins / 60)}h ${String(Math.abs(Math.round(mins)) % 60).padStart(2, "0")}m`;
const fmtTime = (s: string) => new Date(s).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
const fmtDate = (s: string) => new Date(s + (s.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
const fmtMonth = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
/** "September 2026" — spelled out, for headings people read as a sentence. */
const fmtMonthName = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const todayKey = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => new Date().toISOString().slice(0, 7);

// Last /state payload, cached so the punch page can render offline (a cold
// open with no network -- the service worker serves the shell, this restores
// the punch state). Bump the suffix if MeState's shape changes.
const ME_CACHE_KEY = "wfm_me_state_v1";
function cacheMeState(state: unknown) {
  try { localStorage.setItem(ME_CACHE_KEY, JSON.stringify(state)); } catch { /* quota / private mode */ }
}
function readCachedMeState(): MeState | null {
  try { const raw = localStorage.getItem(ME_CACHE_KEY); return raw ? (JSON.parse(raw) as MeState) : null; } catch { return null; }
}

// Pure -- hoisted out of the component so the memoised day rollups below can
// share one definition without re-creating it every render.
function dayLabel(d: DayRecord): string {
  if (d.holiday) return "Holiday";
  if (d.on_leave) return "Leave";
  if (d.is_week_off) return "Week off";
  if (d.incomplete) return "Incomplete";
  if (d.absent) return "Absent";
  if (d.late) return "Late";
  if (d.punches > 0) return "Present";
  return "—";
}

/** Why a fix could not be obtained. 1/2/3 mirror GeolocationPositionError. */
export type GeoFailure = "denied" | "unavailable" | "timeout" | "unsupported";

// A GPS chip commonly reports an early, network-triangulated fix (accuracy in
// the hundreds or thousands of metres) before satellite lock improves it a
// few seconds later -- this is what produced BIM's identical-coordinates
// report (check-in and check-out both landed on the same coarse network fix).
// Once a reading is at or under this, it's not worth waiting any longer for.
const GOOD_ACCURACY_M = 50;

/**
 * The failure REASON is returned, not just null. Denied, "the device could
 * not get a fix" and "it took too long" need completely different advice --
 * sending someone indoors with poor GPS into their permission settings
 * wastes their time and leaves them still unable to punch.
 *
 * Polls via watchPosition instead of a single getCurrentPosition call, and
 * keeps the BEST (lowest accuracy_m) reading seen within the budget --
 * getCurrentPosition returns whatever fix is available first, which is often
 * the coarse network-based one; watching lets a genuine GPS lock that
 * arrives a couple of seconds later replace it. maximumAge:0 forces every
 * reading to be fresh -- the previous 30s cache tolerance meant a call could
 * be answered instantly from an already-stale (and possibly already-coarse)
 * fix with no attempt at a better one at all.
 */
function getGeoResult(timeoutMs: number): Promise<{ geo: Geo; failure: GeoFailure | null }> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ geo: null, failure: "unsupported" });
    let best: Geo = null;
    let watchId: number | null = null;
    let settled = false;
    const finish = (result: { geo: Geo; failure: GeoFailure | null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ geo: best, failure: best ? null : "timeout" }), timeoutMs);
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const reading: Geo = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy_m: pos.coords.accuracy };
        if (!best || reading.accuracy_m < best.accuracy_m) best = reading;
        if (best.accuracy_m <= GOOD_ACCURACY_M) finish({ geo: best, failure: null });
      },
      (err) => {
        // A later error (e.g. permission revoked mid-watch) shouldn't discard
        // a good reading already captured -- only fail outright if nothing
        // ever arrived.
        if (best) { finish({ geo: best, failure: null }); return; }
        finish({
          geo: null,
          failure: err.code === err.PERMISSION_DENIED ? "denied"
            : err.code === err.TIMEOUT ? "timeout"
            : "unavailable",
        });
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 }
    );
  });
}

async function getGeo(timeoutMs: number): Promise<Geo> {
  return (await getGeoResult(timeoutMs)).geo;
}

function frameToBlob(video: HTMLVideoElement): Promise<Blob | null> {
  const MAX = 720;
  const scale = Math.min(1, MAX / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const g = canvas.getContext("2d");
  if (!g) return Promise.resolve(null);
  g.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.75));
}

const btn: React.CSSProperties = {
  padding: "9px 14px", fontSize: 12.5, fontWeight: 600, borderRadius: 9,
  border: `1px solid ${c.line}`, background: c.panel, color: c.ink, cursor: "pointer",
};
const btnPrimary: React.CSSProperties = { ...btn, background: "var(--tenant-accent, #378ADD)", borderColor: "transparent", color: "#fff" };
const inp: React.CSSProperties = {
  width: "100%", padding: "8px 11px", fontSize: 12.5, border: `1px solid ${c.line}`,
  borderRadius: 8, background: c.panel, color: c.ink, outline: "none", boxSizing: "border-box",
};
const lbl: React.CSSProperties = { display: "block", fontSize: 11, color: c.muted, marginBottom: 4 };
const capStyle: React.CSSProperties = {
  fontSize: 11.5, fontWeight: 700, color: c.hint, textTransform: "uppercase",
  letterSpacing: 0.4, marginBottom: 8,
};
const th: React.CSSProperties = { textAlign: "left", color: c.hint, fontWeight: 500, padding: "8px 12px", borderBottom: `1px solid ${c.line}`, fontSize: 11.5, whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "8px 12px", borderBottom: `1px solid ${c.line}`, fontSize: 12.5 };
const grid = (min: number): React.CSSProperties => ({
  display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 14,
});

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** One expandable profile tile in the portal Home hub. */
function ProfileTile({ title, subtitle, open, onToggle, children }: {
  title: string; subtitle: string; open: boolean; onToggle: () => void; children?: React.ReactNode;
}) {
  return (
    <section style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
      <button
        onClick={onToggle}
        style={{
          width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
          gap: 12, padding: "15px 16px", background: "transparent", border: "none", cursor: "pointer", textAlign: "left",
        }}
      >
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 14, fontWeight: 650, color: c.ink }}>{title}</span>
          <span style={{ display: "block", fontSize: 12, color: c.muted, marginTop: 2 }}>{subtitle}</span>
        </span>
        <span aria-hidden style={{ color: c.hint, fontSize: 15, transform: open ? "rotate(90deg)" : "none", transition: "transform .15s", flexShrink: 0 }}>›</span>
      </button>
      {open && <div style={{ padding: "0 16px 16px" }}>{children}</div>}
    </section>
  );
}

function KV({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderTop: `1px solid ${c.line}` }}>
      <span style={{ fontSize: 12.5, color: c.muted }}>{label}</span>
      <span style={{ fontSize: 12.5, color: c.ink, fontWeight: 550, textAlign: "right" }}>{value}</span>
    </div>
  );
}

function Stat({ value, label, tone }: { value: string; label: string; tone?: string }) {
  return (
    <div>
      <div style={{ fontSize: 21, fontWeight: 700, color: tone ?? c.ink }}>{value}</div>
      <div style={{ fontSize: 11.5, color: c.muted }}>{label}</div>
    </div>
  );
}


/**
 * Two screens, one component (owner decision 2026-10-03).
 *
 * `punch` is the landing page for every role in a WFM workspace, and it is
 * now ONLY the punch: four buttons and today's shape. It needs nothing but
 * /api/wfm/me/state, which the server already renders into `initialState`.
 *
 * `details` ("My Details") carries everything else -- Time, Requests,
 * Calendar, Timeline, Profile -- and each tab fetches when it is opened.
 * Both used to live on one screen that eagerly fetched SEVEN endpoints on
 * arrival, for a page most people use to press one button and leave.
 *
 * One component rather than two because the punch flow (camera, geolocation,
 * consent, the offline queue) is the delicate part, and duplicating it to
 * split the screens would be the risk this change is trying to avoid.
 */
export default function MeClient({
  initialState = null,
  view = "punch",
}: { initialState?: MeState | null; view?: "punch" | "details" }) {
  const isDetails = view === "details";
  const cur = useCurrency();
  const [faceEnrollOpen, setFaceEnrollOpen] = useState(false);
  // Profile hub (portal Home): which tile is expanded, plus the change-password
  // form state used inside the Account settings tile.
  const [openTile, setOpenTile] = useState<string | null>(null);
  const [pwCur, setPwCur] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [pkBusy, setPkBusy] = useState(false);
  const [pkMsg, setPkMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  // Bank Details tile (Profile): loaded on first expand, saved via PUT.
  const [bank, setBank] = useState({ account_holder: "", bank_name: "", account_number: "", ifsc: "", upi_id: "" });
  const [bankLoaded, setBankLoaded] = useState(false);
  const [bankBusy, setBankBusy] = useState(false);
  const [bankMsg, setBankMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  // Broadcast messages: loaded once on mount (the Attendance tab shows an
  // unread banner), read-marked when the tile is opened.
  const [bcList, setBcList] = useState<{ id: string; title: string; body: string; created_by_name: string | null; created_at: string; read: boolean }[]>([]);
  const [bcUnread, setBcUnread] = useState(0);
  const [bcCanCompose, setBcCanCompose] = useState(false);
  const [bcTitle, setBcTitle] = useState("");
  const [bcBody, setBcBody] = useState("");
  const [bcBusy, setBcBusy] = useState(false);
  const [bcMsg, setBcMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  // My Approvals (supervisors): loaded when the tile is opened.
  type ApprovalQueue = { count: number; items: { id: string; who: string; when: string }[] };
  const [approvals, setApprovals] = useState<{
    corrections: ApprovalQueue; leave: ApprovalQueue; overtime: ApprovalQueue;
    advance_requests: ApprovalQueue; clarifications: ApprovalQueue;
  } | null>(null);
  // Engagement layer (3-layer theme only): checking out at/after your
  // shift's end earns a full-shift celebration. Judged on wall-clock in
  // the tenant's timezone against the assigned shift, never on pay math.
  const celebrateShift = useIsNextgen3Layer();
  const [tab, setTab] = useState<Tab>(view === "details" ? "time" : "home");
  const isMobile = useIsMobile();
  // Mobile-only: the Time tab's two charts, collapsed until asked for.
  const [showCharts, setShowCharts] = useState(false);
  const [timeView, setTimeView] = useState<TimeView>("daily");
  const [month, setMonth] = useState(thisMonth());
  const [dayFilter, setDayFilter] = useState<string | null>(null);
  const [leaveFilter, setLeaveFilter] = useState<string>("");
  // Balance donut + per-type cards are an INSIGHT, not the point of the tab --
  // they were pushing the actual requests (and "+ Request leave") below the
  // fold. Collapsed by default, same toggle pattern as the object lists;
  // the headline numbers stay on the collapsed row so nothing is really lost.
  const [leaveInsightsOpen, setLeaveInsightsOpen] = useState(false);
  useEffect(() => {
    try { if (localStorage.getItem(LEAVE_INSIGHTS_LS_KEY) === "1") setLeaveInsightsOpen(true); } catch { /* ignore */ }
  }, []);
  function toggleLeaveInsights() {
    setLeaveInsightsOpen((v) => {
      try { localStorage.setItem(LEAVE_INSIGHTS_LS_KEY, v ? "0" : "1"); } catch { /* ignore */ }
      return !v;
    });
  }
  const [holidayFilter, setHolidayFilter] = useState<"upcoming" | "all">("upcoming");
  const [holidayQuery, setHolidayQuery] = useState("");
  // Seeded from the page's server render when available (see
  // lib/wfm/meState.ts) so the punch tile paints real data at hydration
  // instead of waiting for a post-load fetch; the ref makes the mount
  // effect skip the redundant /state refetch exactly once.
  const [me, setMe] = useState<MeState | null>(initialState);

  // Live clock so the running total climbs on its own (ADP-style) instead of
  // freezing at the value the server computed on load. Starts at 0 so the
  // server render and first client paint agree (no hydration mismatch on a
  // time-derived number); the effect stamps the real time on mount and ticks
  // every 15s while the shift is open.
  const meActive = me?.state === "in" || me?.state === "break" || me?.state === "ot";
  const [liveNow, setLiveNow] = useState(0);
  useEffect(() => {
    setLiveNow(Date.now());
    if (!meActive) return;
    const id = setInterval(() => setLiveNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [meActive]);
  // A login with no employee record gets `{ employee: null }` from the
  // state route -- no `today` list at all -- so this must not run before
  // the "No employee profile" branch below gets to render.
  const liveHours = me && me.employee && Array.isArray(me.today) && liveNow > 0
    ? computeDayHours(me.today as { kind: PresenceKind; ts: string }[], new Date(liveNow))
    : null;
  const liveWorked = liveHours
    ? (me?.deduct_breaks === false ? liveHours.gross_minutes : liveHours.net_minutes)
    : (me?.running_minutes ?? 0);
  const liveBreak = liveHours ? liveHours.break_minutes : (me?.break_minutes ?? 0);
  const serverSeeded = useRef(initialState != null);
  const [monthTotals, setMonthTotals] = useState<MonthTotals | null>(null);
  const [days, setDays] = useState<DayRecord[]>([]);
  const [deductBreaks, setDeductBreaks] = useState(true);
  const [leaveBalance, setLeaveBalance] = useState<LeaveBalance[]>([]);
  const [typeNotes, setTypeNotes] = useState<TypeRuleNotes>({ active: false, typeLabel: "", notOffered: [], weekOff: null });
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [corrections, setCorrections] = useState<CorrectionRequest[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  // Which punch is in flight, so that button alone can show it. Cleared off
  // `busy` rather than at each call site, because startPunch can finish in
  // several places (camera flow, location refusal, error).
  const [pendingKind, setPendingKind] = useState<PresenceKind | null>(null);
  useEffect(() => { if (!busy) setPendingKind(null); }, [busy]);
  const [notice, setNotice] = useState<{ tone: "ok" | "warn" | "err"; text: string } | null>(null);
  // The punch that was refused for location, so "Try again" resumes it.
  const [locationBlocked, setLocationBlocked] = useState<PresenceKind | null>(null);
  const [locationFailure, setLocationFailure] = useState<GeoFailure | null>(null);
  const [locationCheckedAt, setLocationCheckedAt] = useState<Date | null>(null);
  // True when /state couldn't be reached but we're rendering a cached snapshot
  // -- the punch UI still works and punches queue for later sync.
  const [offline, setOffline] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [rejectedPunches, setRejectedPunches] = useState<QueuedPunch[]>([]);
  const [cameraFor, setCameraFor] = useState<PresenceKind | null>(null);
  // ADP-style: one punch-type dropdown + one action button, instead of a
  // button per action. Options are the transitions the state machine allows
  // right now, minus any optional group the tenant hasn't switched on.
  const [selectedKind, setSelectedKind] = useState<PresenceKind | null>(null);
  const [showCorrectionForm, setShowCorrectionForm] = useState(false);
  const [showLeaveForm, setShowLeaveForm] = useState(false);
  const [correctionDraft, setCorrectionDraft] = useState({ target_date: todayKey(), issue: "missing_check_out", proposed_ts: "", reason_text: "" });
  const [respondingTo, setRespondingTo] = useState<string | null>(null);
  const [recheckResponse, setRecheckResponse] = useState("");
  const [recheckBusy, setRecheckBusy] = useState(false);
  const [correctionFromRecheckId, setCorrectionFromRecheckId] = useState<string | null>(null);
  const [leaveDraft, setLeaveDraft] = useState({ leave_type_id: "", date_from: todayKey(), date_to: todayKey(), half_day: false, reason_text: "" });
  // Requests tab: OT/WFH advance requests + clarification threads (0123) --
  // Leave keeps its own mature form on the Leave tab; this tab links to it
  // rather than rebuilding the calendar picker a second time.
  const [advanceRequests, setAdvanceRequests] = useState<WfmAdvanceRequest[]>([]);
  const [showAdvanceForm, setShowAdvanceForm] = useState(false);
  const [advanceDraft, setAdvanceDraft] = useState<{ kind: AdvanceRequestKind; date_from: string; date_to: string; reason_text: string }>(
    { kind: "wfh", date_from: todayKey(), date_to: todayKey(), reason_text: "" }
  );
  const [clarificationThreads, setClarificationThreads] = useState<WfmClarificationThread[]>([]);
  const [showClarificationForm, setShowClarificationForm] = useState(false);
  const [clarificationDraft, setClarificationDraft] = useState<{ anchor_type: ClarificationAnchorType; target_id: string; subject: string; body: string }>(
    { anchor_type: "general", target_id: "", subject: "", body: "" }
  );
  const [ownOtSessions, setOwnOtSessions] = useState<{ id: string; ot_date: string; minutes: number }[]>([]);
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(null);
  const [expandedMessages, setExpandedMessages] = useState<WfmClarificationMessage[]>([]);
  const [expandedLoading, setExpandedLoading] = useState(false);
  const [replyText, setReplyText] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Each tab fetches what it shows, once (meLoadPlan). The ref records what is on screen so a change elsewhere
  // (a punch, a request sent) refreshes only that, and a month change reloads the timesheet alone.
  const loaded = useRef<MeLoaded>({ tsMonth: null, corrections: false, requestLists: false, holidays: false });
  // Corrections and requests hold the last 12 months (server-side); "Show older" loads the rest. A ref, so the
  // loaders stay stable for the tab effect.
  const [meOlder, setMeOlderState] = useState(false);
  const meOlderRef = useRef(false);
  const [requestListsShown, setRequestListsShown] = useState(false);
  const [requestCounts, setRequestCounts] = useState<{ leave: number; advance: number; clarifications: number } | null>(null);

  const loadTimesheet = useCallback(async (m: string) => {
    loaded.current.tsMonth = m;
    try {
      const tsRes = await fetch(`/api/wfm/me/timesheet?month=${m}`);
      if (tsRes.ok) {
        const ts = await tsRes.json();
        setMonthTotals(ts.summary?.totals ?? null);
        setDays(ts.summary?.days ?? []);
        setLeaveBalance(ts.leave_balance ?? []);
        setTypeNotes({ active: ts.type_rules_active === true, typeLabel: ts.employment_type_label ?? "", notOffered: ts.leave_not_offered ?? [], weekOff: Array.isArray(ts.week_off) ? ts.week_off : null });
        setDeductBreaks(ts.deduct_breaks !== false);
      }
    } catch {
      // Optional data: offline, just flag it; never blank the page over it.
      loaded.current.tsMonth = null;
      setOffline(true);
    }
  }, []);

  const loadCorrections = useCallback(async () => {
    loaded.current.corrections = true;
    try {
      const res = await fetch(`/api/wfm/corrections${meOlderRef.current ? "?older=1" : ""}`);
      if (res.ok) setCorrections(await res.json());
    } catch {
      loaded.current.corrections = false;
      setOffline(true);
    }
  }, []);

  const loadRequestLists = useCallback(async () => {
    loaded.current.requestLists = true;
    try {
      const [leaveRes, advRes, clarRes] = await Promise.all([
        fetch(`/api/wfm/leave-requests${meOlderRef.current ? "?older=1" : ""}`),
        fetch(`/api/wfm/advance-requests${meOlderRef.current ? "?older=1" : ""}`),
        fetch(`/api/wfm/clarifications${meOlderRef.current ? "?older=1" : ""}`),
      ]);
      if (leaveRes.ok) setLeaveRequests(await leaveRes.json());
      if (advRes.ok) setAdvanceRequests(await advRes.json());
      if (clarRes.ok) setClarificationThreads(await clarRes.json());
      setRequestListsShown(true);
    } catch {
      loaded.current.requestLists = false;
      setOffline(true);
    }
  }, []);

  const setMeOlder = useCallback((v: boolean) => {
    meOlderRef.current = v;
    setMeOlderState(v);
    if (v) { void loadCorrections(); void loadRequestLists(); }
  }, [loadCorrections, loadRequestLists]);

  const loadHolidays = useCallback(async () => {
    loaded.current.holidays = true;
    try {
      const res = await fetch("/api/wfm/holidays");
      if (res.ok) setHolidays(await res.json());
    } catch {
      loaded.current.holidays = false;
      setOffline(true);
    }
  }, []);

  // The Requests tab badge, without loading the lists behind it.
  const loadRequestCounts = useCallback(async () => {
    try {
      const res = await fetch("/api/wfm/me/request-counts");
      if (res.ok) setRequestCounts(await res.json());
    } catch { /* the badge is optional */ }
  }, []);

  const runLoads = useCallback((sets: MeLoadSet[], m: string) => Promise.all(sets.map((set) =>
    set === "timesheet" ? loadTimesheet(m)
      : set === "corrections" ? loadCorrections()
        : set === "requestLists" ? loadRequestLists()
          : loadHolidays()
  )), [loadTimesheet, loadCorrections, loadRequestLists, loadHolidays]);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/wfm/me/state");
      const json = await res.json();
      if (!res.ok) { setLoadError(json.error ?? "Could not load"); return; }
      setMe(json);
      setLoadError("");
      setOffline(false);
      cacheMeState(json);
    } catch {
      // No network: fall back to the last state cached while online so the
      // punch UI still renders and punches queue. Only hard-fail if this
      // device has never loaded the page online.
      const cached = readCachedMeState();
      if (cached) { setMe(cached); setOffline(true); setLoadError(""); }
      else setLoadError("You're offline — connect once to load your workforce page, then it works offline.");
    }
  }, []);

  // /me/state plus whatever the details tabs already show -- what a change on this page must refresh. The punch
  // screen never loads the other tabs' data; that is the whole point of the split.
  const monthRef = useRef(month);
  useEffect(() => { monthRef.current = month; }, [month]);
  const reload = useCallback(async () => {
    await load();
    if (!isDetails) return;
    await runLoads(refreshLoads(loaded.current), monthRef.current);
    if (!loaded.current.requestLists) await loadRequestCounts();
  }, [load, isDetails, runLoads, loadRequestCounts]);

  const trySync = useCallback(async () => {
    try {
      const { synced, remaining } = await flushQueue();
      setQueuedCount(remaining);
      setRejectedPunches(await listRejectedPunches());
      if (synced > 0) await reload();
    } catch { /* still offline */ }
  }, [reload]);

  useEffect(() => {
    if (serverSeeded.current) {
      // First mount with server-rendered state: the /state payload is
      // already on screen; the open tab fetches its own data below.
      serverSeeded.current = false;
      if (initialState) cacheMeState(initialState);
    } else {
      load();
    }
    listQueuedPunches().then((q) => setQueuedCount(q.filter((e) => !e.rejected).length)).catch(() => {});
    listRejectedPunches().then(setRejectedPunches).catch(() => {});
    trySync();
    const onOnline = () => trySync();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [load, trySync, initialState]);

  const consented = !!me?.employee?.consent_recorded_at;
  useEffect(() => {
    if (!isDetails || !consented) return;
    void runLoads(plannedLoads(tab, month, loaded.current), month);
  }, [isDetails, consented, tab, month, runLoads]);
  useEffect(() => {
    if (isDetails && consented) void loadRequestCounts();
  }, [isDetails, consented, loadRequestCounts]);

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraFor(null);
  }

  async function openCamera(kind: PresenceKind) {
    setNotice(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 } }, audio: false });
      streamRef.current = stream;
      setCameraFor(kind);
      setTimeout(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          videoRef.current.play().catch(() => {});
        }
      }, 50);
    } catch (e) {
      setNotice({ tone: "err", text: describeCameraError(e) });
    }
  }

  async function submitPunch(kind: PresenceKind, selfie: Blob | null) {
    setBusy(true);
    setNotice(null);
    const id = crypto.randomUUID();
    const ts = new Date().toISOString();
    // Breaks get a shorter best-effort window UNLESS location is mandated --
    // then they deserve the same full budget as a check-in, since a timeout
    // now means a rejected punch instead of a tolerated blank.
    const isBreak = kind === "break_start" || kind === "break_end";
    const geo = await getGeo(isBreak && !me?.require_location ? 5000 : 10_000);
    try {
      const res = await fetch("/api/wfm/punch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, kind, ts, geo }),
      });
      const json = await res.json();
      if (!res.ok) { setNotice({ tone: "err", text: json.error ?? "Punch failed" }); return; }
      const where = json.site_name ? `at ${json.site_name}` : json.within_geofence === false ? "— location noted" : "";
      setNotice({ tone: json.within_geofence === false ? "warn" : "ok", text: `${KIND_LABEL[kind]} recorded at ${fmtTime(ts)} ${where}.` });
      // Full-shift celebration: checked out at/after the shift's scheduled
      // end (tenant-tz wall clock; a night shift's end is "after end and
      // before next start"). Needs a real day behind it (>= 1h on the clock)
      // so a stray in/out pair doesn't throw a party.
      if (celebrateShift && kind === "check_out" && me?.shift && (json.running_minutes ?? 0) >= 60) {
        const hm = (v: string) => { const [h, m] = v.split(":").map(Number); return h * 60 + m; };
        const parts = new Intl.DateTimeFormat("en-GB", { timeZone: me.timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
        const now = hm(parts);
        const start = hm(me.shift.start_time), end = hm(me.shift.end_time);
        const fullShift = start < end ? now >= end : (now >= end && now < start);
        if (fullShift) celebrate("Full shift complete!", `${fmtHM(json.running_minutes)} on the clock — well done. See you tomorrow.`);
      }
      if (selfie) {
        const form = new FormData();
        form.append("event_id", id);
        form.append("file", selfie, "selfie.jpg");
        fetch("/api/wfm/punch/selfie", { method: "POST", body: form }).catch(() => {});
      }
      await reload();
    } catch {
      try {
        await enqueuePunch({ id, kind, ts, geo, selfie, queuedAt: new Date().toISOString() });
        setQueuedCount((await listQueuedPunches()).filter((e) => !e.rejected).length);
        setNotice({ tone: "warn", text: `${KIND_LABEL[kind]} saved offline — will sync automatically when you're back online.` });
        await reload();
      } catch {
        setNotice({ tone: "err", text: "Network error and offline storage failed — punch not recorded. Try again." });
      }
    } finally {
      setBusy(false);
    }
  }

  async function captureAndPunch() {
    if (!videoRef.current || !cameraFor) return;
    const kind = cameraFor;
    const blob = await frameToBlob(videoRef.current);
    stopCamera();
    await submitPunch(kind, blob);
  }

  async function recordConsent() {
    setBusy(true);
    try {
      const res = await fetch("/api/wfm/consent", { method: "POST" });
      if (res.ok) await reload();
      else setNotice({ tone: "err", text: (await res.json()).error ?? "Could not record consent" });
    } finally {
      setBusy(false);
    }
  }

  async function submitCorrection() {
    if (!correctionDraft.reason_text.trim()) { setNotice({ tone: "err", text: "Please describe the issue" }); return; }
    if (correctionDraft.issue !== "other" && !correctionDraft.proposed_ts) { setNotice({ tone: "err", text: "Please give the correct time" }); return; }
    setBusy(true);
    try {
      const proposed_ts = correctionDraft.proposed_ts
        ? new Date(`${correctionDraft.target_date}T${correctionDraft.proposed_ts}:00`).toISOString()
        : undefined;
      const res = await fetch("/api/wfm/corrections", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...correctionDraft, proposed_ts, reason_text: correctionDraft.reason_text.trim(),
          recheck_request_id: correctionFromRecheckId ?? undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) { setNotice({ tone: "err", text: json.error ?? "Could not submit" }); return; }
      setShowCorrectionForm(false);
      setCorrectionDraft({ target_date: todayKey(), issue: "missing_check_out", proposed_ts: "", reason_text: "" });
      setCorrectionFromRecheckId(null);
      setNotice({ tone: "ok", text: "Correction request submitted — your supervisor will review it." });
      await reload();
    } catch {
      setNotice({ tone: "err", text: "Network error" });
    } finally {
      setBusy(false);
    }
  }

  async function respondToRecheck(id: string) {
    if (!recheckResponse.trim()) { setNotice({ tone: "err", text: "Please add a reply first" }); return; }
    setRecheckBusy(true);
    try {
      const res = await fetch(`/api/wfm/recheck-requests/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "respond", employee_response_text: recheckResponse.trim() }),
      });
      const json = await res.json();
      if (!res.ok) { setNotice({ tone: "err", text: json.error ?? "Could not send" }); return; }
      setRespondingTo(null);
      setRecheckResponse("");
      setNotice({ tone: "ok", text: "Reply sent to your supervisor." });
      await reload();
    } catch {
      setNotice({ tone: "err", text: "Network error" });
    } finally {
      setRecheckBusy(false);
    }
  }

  // What each date already carries, so the leave calendar can mark it --
  // holidays and any day already covered by a non-rejected request of this
  // employee's own. (Team-wide availability would need its own endpoint;
  // this is the employee's own view.)
  const leaveDayContext = useMemo(() => {
    const map: Record<string, LeaveDayContext> = {};
    for (const h of holidays) {
      map[h.date] = { ...(map[h.date] ?? {}), holiday: h.name };
    }
    for (const r of leaveRequests) {
      if (r.status === "rejected") continue;
      for (let d = new Date(`${r.date_from}T00:00:00`); d <= new Date(`${r.date_to}T00:00:00`); d.setDate(d.getDate() + 1)) {
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        map[key] = { ...(map[key] ?? {}), existingLeave: r.wfm_leave_types?.name ?? "Leave" };
      }
    }
    return map;
  }, [holidays, leaveRequests]);

  // ── Derived rollups ───────────────────────────────────────────────────────
  // These loop over the month's days / the holiday & leave lists, so without
  // memoisation they re-ran on EVERY render -- including every keystroke in an
  // unrelated search box, and on every tab even when the data isn't shown.
  // Placed above the early returns below so they're unconditional hooks.
  const elapsedDays = useMemo(() => days.filter((d) => d.date <= todayKey()), [days]);

  // Single pass over elapsedDays instead of one filter per status label (was
  // 7 full passes -- ~210 dayLabel() calls -- every render).
  const dayMix = useMemo(() => {
    const order = [
      { label: "Present", color: pillar.green.base },
      { label: "Late", color: pillar.amber.base },
      { label: "Absent", color: pillar.red.base },
      { label: "Leave", color: pillar.purple.base },
      { label: "Holiday", color: pillar.blue.base },
      { label: "Week off", color: pillar.teal.base },
      { label: "Incomplete", color: pillar.red.base },
    ];
    const counts: Record<string, number> = {};
    for (const d of elapsedDays) counts[dayLabel(d)] = (counts[dayLabel(d)] ?? 0) + 1;
    return order.map((s) => ({ ...s, value: counts[s.label] ?? 0 }));
  }, [elapsedDays]);

  const { workedMinutes, breakMinutes, hoursMix } = useMemo(() => {
    const worked = elapsedDays.reduce((s, d) => s + (deductBreaks ? d.net_minutes : d.gross_minutes), 0);
    const brk = elapsedDays.reduce((s, d) => s + d.break_minutes, 0);
    return {
      workedMinutes: worked,
      breakMinutes: brk,
      hoursMix: [
        { label: "Worked", value: Math.round(worked / 60), color: pillar.green.base },
        { label: "Breaks", value: Math.round(brk / 60), color: pillar.amber.base },
      ],
    };
  }, [elapsedDays, deductBreaks]);

  const visibleDays = useMemo(
    () => elapsedDays.filter((d) => !dayFilter || dayLabel(d) === dayFilter).slice().reverse(),
    [elapsedDays, dayFilter]
  );
  const [dayPage, setDayPage] = useState(1);
  useEffect(() => { setDayPage(1); }, [month, dayFilter]);
  const dayPageNow = clampPage(dayPage, visibleDays.length, DAY_PAGE_SIZE);

  const leaveMix = useMemo(
    () => leaveBalance.map((lb, i) => ({
      label: lb.name,
      value: lb.used,
      color: [pillar.purple.base, pillar.blue.base, pillar.teal.base, pillar.amber.base, pillar.green.base][i % 5],
    })),
    [leaveBalance]
  );

  const upcoming = useMemo(
    () => holidays.filter((h) => h.date >= todayKey()).sort((a, b) => a.date.localeCompare(b.date)),
    [holidays]
  );

  const visibleHolidays = useMemo(() => {
    const hq = holidayQuery.trim().toLowerCase();
    return holidays.filter((h) => {
      if (holidayFilter === "upcoming" && h.date < todayKey()) return false;
      return !hq || h.name.toLowerCase().includes(hq);
    });
  }, [holidays, holidayFilter, holidayQuery]);

  const visibleLeaveRequests = useMemo(
    () => (leaveFilter ? leaveRequests.filter((r) => r.status === leaveFilter) : leaveRequests),
    [leaveRequests, leaveFilter]
  );

  const { pendingLeave, pendingCorr } = useMemo(() => ({
    pendingLeave: leaveRequests.filter((r) => r.status === "pending").length,
    pendingCorr: corrections.filter((r) => r.status === "pending").length,
  }), [leaveRequests, corrections]);

  const pendingAdvance = useMemo(() => advanceRequests.filter((r) => r.status === "pending").length, [advanceRequests]);
  const openClarifications = useMemo(() => clarificationThreads.filter((t) => t.status === "open").length, [clarificationThreads]);

  // MUST stay above the early returns below (loading / no-profile / consent /
  // camera): a hook that renders only on some paths trips React's
  // "rendered fewer hooks than expected" the moment one of them is taken —
  // which crashed the whole punch screen when the face camera opened.
  const loadBroadcasts = useCallback(async () => {
    try {
      const res = await fetch("/api/wfm/broadcasts");
      if (!res.ok) return;
      const json = await res.json();
      setBcList(json.broadcasts ?? []);
      setBcUnread(json.unread ?? 0);
      setBcCanCompose(json.can_compose === true);
    } catch { /* tile just stays empty */ }
  }, []);
  useEffect(() => { if (me?.employee) void loadBroadcasts(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.employee?.id]);

  async function submitLeaveRequest() {
    if (!leaveDraft.date_from || !leaveDraft.date_to) { setNotice({ tone: "err", text: "Please pick the dates on the calendar" }); return; }
    if (!leaveDraft.leave_type_id) { setNotice({ tone: "err", text: "Please choose a leave type" }); return; }
    if (!leaveDraft.reason_text.trim()) { setNotice({ tone: "err", text: "Please give a reason" }); return; }
    if (leaveDraft.date_to < leaveDraft.date_from) { setNotice({ tone: "err", text: "End date can't be before start date" }); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/wfm/leave-requests", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...leaveDraft, reason_text: leaveDraft.reason_text.trim() }),
      });
      const json = await res.json();
      if (!res.ok) { setNotice({ tone: "err", text: json.error ?? "Could not submit" }); return; }
      setShowLeaveForm(false);
      setLeaveDraft({ leave_type_id: "", date_from: todayKey(), date_to: todayKey(), half_day: false, reason_text: "" });
      setNotice({ tone: "ok", text: "Leave request submitted — your supervisor will review it." });
      await reload();
    } catch {
      setNotice({ tone: "err", text: "Network error" });
    } finally {
      setBusy(false);
    }
  }

  async function submitAdvanceRequest() {
    if (!advanceDraft.reason_text.trim()) { setNotice({ tone: "err", text: "Please give a reason" }); return; }
    if (advanceDraft.date_to < advanceDraft.date_from) { setNotice({ tone: "err", text: "End date can't be before start date" }); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/wfm/advance-requests", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...advanceDraft, reason_text: advanceDraft.reason_text.trim() }),
      });
      const json = await res.json();
      if (!res.ok) { setNotice({ tone: "err", text: json.error ?? "Could not submit" }); return; }
      setShowAdvanceForm(false);
      setAdvanceDraft({ kind: "wfh", date_from: todayKey(), date_to: todayKey(), reason_text: "" });
      setNotice({ tone: "ok", text: `${advanceDraft.kind === "wfh" ? "Work from home" : "Overtime"} request submitted — your supervisor will review it.` });
      await reload();
    } catch {
      setNotice({ tone: "err", text: "Network error" });
    } finally {
      setBusy(false);
    }
  }

  // Own OT sessions, for the "About an OT session" anchor picker only --
  // loaded once, lazily, the first time that anchor type is chosen.
  async function loadOwnOtSessions() {
    if (ownOtSessions.length > 0) return;
    try {
      const res = await fetch("/api/wfm/ot-sessions");
      if (res.ok) setOwnOtSessions(await res.json());
    } catch { /* picker just stays empty */ }
  }

  async function submitClarification() {
    if (clarificationDraft.anchor_type !== "general" && !clarificationDraft.target_id) {
      setNotice({ tone: "err", text: "Please pick what this is about" }); return;
    }
    if (!clarificationDraft.body.trim()) { setNotice({ tone: "err", text: "Please write your question" }); return; }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        anchor_type: clarificationDraft.anchor_type,
        subject: clarificationDraft.subject.trim() || undefined,
        body: clarificationDraft.body.trim(),
      };
      if (clarificationDraft.anchor_type === "punch") payload.target_event_id = clarificationDraft.target_id;
      if (clarificationDraft.anchor_type === "correction") payload.target_correction_id = clarificationDraft.target_id;
      if (clarificationDraft.anchor_type === "ot_session") payload.target_ot_session_id = clarificationDraft.target_id;

      const res = await fetch("/api/wfm/clarifications", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) { setNotice({ tone: "err", text: json.error ?? "Could not start the conversation" }); return; }
      setShowClarificationForm(false);
      setClarificationDraft({ anchor_type: "general", target_id: "", subject: "", body: "" });
      setNotice({ tone: "ok", text: "Sent — you'll hear back here." });
      await reload();
    } catch {
      setNotice({ tone: "err", text: "Network error" });
    } finally {
      setBusy(false);
    }
  }

  async function toggleThread(id: string) {
    if (expandedThreadId === id) { setExpandedThreadId(null); return; }
    setExpandedThreadId(id);
    setExpandedMessages([]);
    setReplyText("");
    setExpandedLoading(true);
    try {
      const res = await fetch(`/api/wfm/clarifications/${id}`);
      const json = await res.json();
      if (res.ok) setExpandedMessages(json.messages ?? []);
    } catch { /* leave empty, reply still works */ }
    finally { setExpandedLoading(false); }
  }

  async function submitReply(id: string, resolve?: boolean) {
    if (!replyText.trim() && resolve === undefined) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/wfm/clarifications/${id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(replyText.trim() ? { message: replyText.trim() } : {}), ...(resolve !== undefined ? { resolve } : {}) }),
      });
      const json = await res.json();
      if (!res.ok) { setNotice({ tone: "err", text: json.error ?? "Could not send" }); return; }
      setReplyText("");
      const msgRes = await fetch(`/api/wfm/clarifications/${id}`);
      if (msgRes.ok) setExpandedMessages((await msgRes.json()).messages ?? []);
      setClarificationThreads((list) => list.map((t) => (t.id === id ? { ...t, ...json } : t)));
    } catch {
      setNotice({ tone: "err", text: "Network error" });
    } finally {
      setBusy(false);
    }
  }

  // Only hard-stop when there's genuinely nothing to show. Offline WITH a
  // cached snapshot keeps loadError empty and renders the punch UI instead.
  if (loadError && !me) return <div style={{ ...cardStyle, color: statusInk.bad, fontSize: 13 }}>{loadError}</div>;
  if (!me) return <div style={{ ...cardStyle, color: c.hint, fontSize: 13 }}>Loading…</div>;

  if (!me.employee) {
    return (
      <div style={cardStyle}>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6, color: c.ink }}>No employee profile</div>
        <div style={{ fontSize: 12.5, color: c.muted }}>
          Your login isn&apos;t linked to an employee record yet. Ask your supervisor to add you in Workforce → Employees.
        </div>
      </div>
    );
  }

  if (!me.employee.consent_recorded_at) {
    return (
      <div style={cardStyle}>
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 10, color: c.ink }}>Before you start</div>
        <div style={{ fontSize: 13, color: c.muted, whiteSpace: "pre-wrap", lineHeight: 1.55 }}>{CONSENT_TEXT}</div>
        <button style={{ ...btnPrimary, marginTop: 16 }} disabled={busy} onClick={recordConsent}>I agree</button>
      </div>
    );
  }

  if (cameraFor) {
    return (
      <div style={{ ...cardStyle, maxWidth: 440 }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, textAlign: "center", color: c.ink }}>
          {KIND_LABEL[cameraFor]} — take a selfie
        </div>
        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
        <video ref={videoRef} playsInline muted style={{ width: "100%", borderRadius: 12, transform: "scaleX(-1)", background: "#000", aspectRatio: "3/4", objectFit: "cover" }} />
        <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
          <button style={{ ...btn, flex: 1 }} onClick={stopCamera}>Cancel</button>
          <button style={{ ...btnPrimary, flex: 2 }} disabled={busy} onClick={captureAndPunch}>{busy ? "Recording…" : "Capture & punch"}</button>
        </div>
      </div>
    );
  }

  const toneColor = { ok: statusInk.good, warn: statusInk.warn, err: statusInk.bad };
  const nextHoliday = upcoming[0] ?? null;

  // Which punch types are offered right now: the state machine decides what
  // is legal from the current state (this is also what stops OT from being
  // punched between a check-in and a check-out -- `ot` is only reachable
  // from `out`), and the tenant's punch_types config decides which optional
  // groups are visible at all.
  const enabledPunchTypes = me.punch_types ?? { ot: false, mobile_work: false, business_trip: false };
  const punchOptions = allowedKinds(me.state as PunchState).filter((k) => {
    const group = PUNCH_KIND_GROUP[k];
    if (group && !enabledPunchTypes[group]) return false;
    // WFH needs advance approval, not just the tenant switch above (owner
    // decision 2026-09-09) -- the punch route enforces this too; this just
    // stops the dropdown from offering something it would reject.
    if (k === "mobile_work_start" && !me.wfh_approved_today) return false;
    // A supervisor limited this phone to certain punches (Work from home /
    // Site visit). The punch route refuses the rest, so do not offer them.
    if (me.phone_kinds && !me.phone_kinds.includes(k)) return false;
    // 2nd Saturday is a full holiday under the Saturday rule -- starting a
    // normal session is blocked, only OT (not a "session start" in this
    // sense) stays offered.
    if (me.is_second_saturday_today && (k === "check_in" || k === "mobile_work_start" || k === "business_trip_start")) return false;
    return true;
  });
  // The four everyday punches get their own big buttons, and all four are
  // ALWAYS on screen -- client decision 2026-09-10 (BIM): a button that
  // appears and disappears with the state machine makes people hunt for the
  // one they need, so instead the shape of the tile never changes and only
  // the ENABLED ones are lit. The state machine still decides what is legal
  // (types.ts TRANSITIONS): out -> check in; in -> break start or check out;
  // break -> break end or check out. A dimmed button is not merely styled
  // off -- it is `disabled`, so the illegal punch cannot be fired.
  //
  // Everything rarer -- OT, work from home, site visit -- stays in the small
  // "Other" dropdown rather than competing with these for attention.
  const canCheckIn = punchOptions.includes("check_in");
  const canCheckOut = punchOptions.includes("check_out");
  const canBreakStart = punchOptions.includes("break_start");
  const canBreakEnd = punchOptions.includes("break_end");
  type BigPunch = { kind: PresenceKind; label: string; tone: string; can: boolean };
  const breakButtons: BigPunch[] = [
    { kind: "break_start", label: "Break start", tone: "#f59e0b", can: canBreakStart },
    { kind: "break_end", label: "Break end", tone: "#3b82f6", can: canBreakEnd },
  ];
  // Someone a supervisor allowed to work from home or on a site visit gets
  // THEIR punches on the big buttons instead of a plain check in / out, so a
  // remote day is labelled as one (BIM, 2026-10-11). "Both" is six buttons in
  // the same two columns; the tile still never changes shape with the state,
  // only which buttons are lit -- the 2026-09-10 rule above still holds.
  const remoteButtons = (): BigPunch[] => [
    ...(me.remote_mode === "wfh" || me.remote_mode === "both" ? [
      { kind: "mobile_work_start" as PresenceKind, label: "Work from home start", tone: "#10b981", can: punchOptions.includes("mobile_work_start") },
      { kind: "mobile_work_end" as PresenceKind, label: "Work from home end", tone: "#ef4444", can: punchOptions.includes("mobile_work_end") },
    ] : []),
    ...(me.remote_mode === "site" || me.remote_mode === "both" ? [
      { kind: "business_trip_start" as PresenceKind, label: "Site visit start", tone: "#10b981", can: punchOptions.includes("business_trip_start") },
      { kind: "business_trip_end" as PresenceKind, label: "Site visit end", tone: "#ef4444", can: punchOptions.includes("business_trip_end") },
    ] : []),
    ...breakButtons,
  ];
  const BIG_PUNCHES: BigPunch[] = me.remote_mode
    ? remoteButtons()
    : [
        { kind: "check_in", label: "Check in", tone: "#10b981", can: canCheckIn },
        { kind: "check_out", label: "Check out", tone: "#ef4444", can: canCheckOut },
        ...breakButtons,
      ];
  const otherOptions: PresenceKind[] = punchOptions.filter(
    (k) => !BIG_PUNCHES.some((b) => b.kind === k)
  );
  // Deliberately NOT auto-selected (production incident, BIM 2026-09-09):
  // when OT was the only "other" option, the dropdown pre-armed "OT in" the
  // moment the page loaded, so one stray/habitual tap on "Go" recorded a real
  // OT punch nobody meant to make. Nothing is active here until the employee
  // has actually opened the dropdown and picked something themselves.
  const activeOther = selectedKind && otherOptions.includes(selectedKind) ? selectedKind : null;

  // Supervisor-managed workforce (client decision 2026-08-21): when a tenant
  // turns employee self-service off, employees no longer punch from their
  // own phone or self-enroll their face -- attendance is captured at the
  // office kiosk by face, and a supervisor enrolls them. The Me page still
  // shows their hours and today's shape (read-only), and Leave/Correction
  // stay available. Defaults on, so every existing tenant is unchanged.
  const selfService = me.employee_self_service !== false;

  async function changePassword() {
    if (!pwCur || pwNew.length < 8) return;
    setPwBusy(true);
    setPwMsg(null);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: pwCur, new_password: pwNew }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setPwMsg({ tone: "err", text: json.error ?? "Could not change your password." }); return; }
      setPwMsg({ tone: "ok", text: "Password changed." });
      setPwCur("");
      setPwNew("");
    } finally {
      setPwBusy(false);
    }
  }

  function openBroadcasts() {
    setTab("profile");
    setOpenTile("broadcasts");
    // Mark everything unread as read -- fire and forget; the badge clears now.
    const unreadIds = bcList.filter((b) => !b.read).map((b) => b.id);
    if (unreadIds.length > 0) {
      setBcList((l) => l.map((b) => ({ ...b, read: true })));
      setBcUnread(0);
      unreadIds.forEach((id) => { fetch(`/api/wfm/broadcasts/${id}`, { method: "POST" }).catch(() => {}); });
    }
  }

  async function postBroadcast() {
    if (!bcTitle.trim()) return;
    setBcBusy(true);
    setBcMsg(null);
    try {
      const res = await fetch("/api/wfm/broadcasts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: bcTitle, body: bcBody }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setBcMsg({ tone: "err", text: json.error ?? "Could not post." }); return; }
      setBcTitle("");
      setBcBody("");
      setBcMsg({ tone: "ok", text: "Posted to everyone." });
      await loadBroadcasts();
    } finally {
      setBcBusy(false);
    }
  }

  async function loadApprovals() {
    try {
      const res = await fetch("/api/wfm/approvals");
      if (res.ok) setApprovals(await res.json());
    } catch { /* tile shows a dash */ }
  }

  async function loadBank() {
    if (bankLoaded) return;
    try {
      const res = await fetch("/api/wfm/me/bank");
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.bank) {
        setBank({
          account_holder: json.bank.account_holder ?? "",
          bank_name: json.bank.bank_name ?? "",
          account_number: json.bank.account_number ?? "",
          ifsc: json.bank.ifsc ?? "",
          upi_id: json.bank.upi_id ?? "",
        });
      } else if (!res.ok) {
        setBankMsg({ tone: "err", text: json.error ?? "Could not load your bank details." });
      }
    } catch { /* form stays editable; save will surface errors */ }
    setBankLoaded(true);
  }

  async function saveBank() {
    setBankBusy(true);
    setBankMsg(null);
    try {
      const res = await fetch("/api/wfm/me/bank", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bank),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setBankMsg({ tone: "err", text: json.error ?? "Could not save." }); return; }
      setBankMsg({ tone: "ok", text: "Saved." });
    } catch {
      setBankMsg({ tone: "err", text: "Network error — try again." });
    } finally {
      setBankBusy(false);
    }
  }

  async function addPasskey() {
    setPkBusy(true);
    setPkMsg(null);
    try {
      const optRes = await fetch("/api/auth/passkey/register-options", { method: "POST" });
      const options = await optRes.json();
      if (!optRes.ok) { setPkMsg({ tone: "err", text: options.error ?? "Passkeys aren't available." }); return; }

      const { startRegistration } = await import("@simplewebauthn/browser");
      let attestation;
      try {
        attestation = await startRegistration({ optionsJSON: options });
      } catch (e) {
        const name = (e as { name?: string }).name;
        if (name === "InvalidStateError") {
          setPkMsg({ tone: "ok", text: "This device already has a passkey for your account." });
        } else if (name !== "NotAllowedError" && name !== "AbortError") {
          setPkMsg({ tone: "err", text: "This device or browser doesn't support passkeys." });
        }
        return;
      }

      const ua = navigator.userAgent;
      const label = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : "This device";
      const verRes = await fetch("/api/auth/passkey/register-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response: attestation, device_label: label }),
      });
      const json = await verRes.json().catch(() => ({}));
      if (!verRes.ok) { setPkMsg({ tone: "err", text: json.error ?? "Could not save the passkey." }); return; }
      setPkMsg({ tone: "ok", text: "Passkey added — next time, sign in with Face ID / fingerprint from the login screen." });
    } catch {
      setPkMsg({ tone: "err", text: "Network error — try again." });
    } finally {
      setPkBusy(false);
    }
  }

  async function logout() {
    await createBrowserSupabase().auth.signOut().catch(() => {});
    window.location.href = "/login";
  }

  function punchTone(kind: PresenceKind | null): string {
    if (!kind) return c.accent;
    if (kind === "check_in") return "#10b981";
    if (kind === "check_out") return "#ef4444";
    if (isOtKind(kind)) return "#7f77dd";
    return c.accent;
  }

  async function startPunch(kind: PresenceKind, opts?: { ask?: boolean }) {
    setPendingKind(kind);
    // Location is checked BEFORE the camera opens. Doing it the other way
    // round means taking a selfie and only then being told the punch can't
    // happen -- and the punch route rejects it anyway, so the camera step
    // would have been wasted. A denied permission needs a browser-settings
    // change, so the message says that rather than just "try again".
    // Which kinds the mandate covers (shift punches + breaks) is the shared
    // rule the punch route enforces -- lib/wfm/punchRules.
    if (locationRequiredFor(kind) && me?.require_location) {
      // Never fire the browser prompt cold. A reflexive "Deny" here is
      // permanent and costs an OS-settings trip plus a reload to undo, so
      // the first ask is always preceded by one line explaining it -- and
      // if they aren't ready, dismissing OUR panel records no refusal.
      if (!opts?.ask && (await geoPermissionState()) === "prompt") {
        setNotice(null);
        setLocationFailure(null);
        setLocationCheckedAt(null);
        setLocationBlocked(kind);
        return;
      }
      setBusy(true);
      const { geo, failure } = await getGeoResult(10_000);
      setBusy(false);
      if (!geo) {
        setLocationFailure(failure);
        setLocationCheckedAt(new Date());
        // The panel below explains how to turn it back on for THIS device
        // and retries the same punch, so the worker never has to remember
        // which button they were on.
        setNotice(null);
        setLocationBlocked(kind);
        return;
      }
      setLocationBlocked(null);
      setLocationCheckedAt(null);
    }

    // Which kinds need a selfie is the tenant's setting now, not a
    // hardcoded list -- and it is shared with the punch route rather than
    // duplicated (lib/wfm/punchRules).
    if (selfieRequiredFor(kind, me?.selfie_mode ?? "shift")) {
      openCamera(kind);
    } else {
      submitPunch(kind, null);
    }
  }

  // The punch card is one tile among several, and check in/out happens
  // straight from it -- no separate punch screen (the ADP pattern the
  // client asked for).
  const punchTile = (
    <section className="stat-tile" style={{ ...cardStyle, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
      <div>
        <div style={capStyle}>Punch</div>
        <div style={{ fontSize: 32, fontWeight: 800, letterSpacing: -1, color: c.ink, fontVariantNumeric: "tabular-nums" }}>{fmtHM(liveWorked)}</div>
        <div style={{ fontSize: 12, color: c.muted, marginTop: 2 }}>
          {me.state === "out" && me.today.length === 0 && (me.is_second_saturday_today ? "2nd Saturday — company holiday" : "Not checked in yet")}
          {me.state === "out" && me.today.length > 0 && "Checked out for today"}
          {me.state === "in" && "You're checked in"}
          {me.state === "break" && "On break"}
          {me.state === "ot" && "On overtime"}
          {liveBreak > 0 && ` · breaks ${fmtHM(liveBreak)}`}
        </div>
      </div>
      <div style={{ marginTop: 14 }}>
        {!selfService ? (
          <span style={{ fontSize: 12, color: c.hint, lineHeight: 1.5 }}>
            Punch in and out at the office kiosk — it recognises you by face, no phone needed. Your hours here update automatically.
          </span>
        ) : (
          <>
            {/* Always four, always in the same places -- see BIG_PUNCHES. */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              {BIG_PUNCHES.map((b) => {
                // The one being submitted says so on its own face. Previously
                // `opacity` keyed off `can` and never off `busy`, so a tapped
                // button looked completely unchanged -- the only signal was an
                // 11.5px "Working…" underneath. BIM's people pressed again,
                // and again (client report 2026-10-03).
                const pressed = busy && pendingKind === b.kind;
                const dimmed = !b.can || (busy && !pressed);
                return (
                  <button
                    key={b.kind}
                    style={{
                      // ~72px tall: a gloved thumb on a phone, not a mouse.
                      minHeight: 72, padding: "20px 12px", fontSize: 17, fontWeight: 700,
                      borderRadius: 14, border: "none",
                      background: b.can ? b.tone : c.panel2, color: b.can ? "#fff" : c.hint,
                      cursor: b.can && !busy ? "pointer" : "not-allowed",
                      opacity: dimmed ? 0.45 : 1,
                      transform: pressed ? "scale(0.97)" : "none",
                      boxShadow: pressed ? "inset 0 0 0 3px rgba(255,255,255,.65)" : "none",
                      transition: "opacity .15s, transform .12s, box-shadow .12s",
                    }}
                    disabled={!b.can || busy}
                    onClick={() => startPunch(b.kind)}
                    aria-disabled={!b.can}
                    aria-busy={pressed}
                  >
                    {pressed ? "Recording…" : b.label}
                  </button>
                );
              })}
            </div>

            {/* Everything that isn't the common case: breaks, OT, business
                trip, work from home -- one small dropdown, not four extra
                buttons fighting the two above for attention. */}
            {otherOptions.length > 0 && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
                <select
                  value={activeOther ?? ""}
                  onChange={(e) => setSelectedKind(e.target.value as PresenceKind)}
                  disabled={busy}
                  style={{
                    flex: 1, minWidth: 140, padding: "8px 10px", borderRadius: 8, border: `1px solid ${c.line}`,
                    background: c.panel, color: c.ink, fontSize: 12.5, fontWeight: 600, outline: "none", cursor: "pointer",
                  }}
                >
                  <option value="" disabled>Other…</option>
                  {otherOptions.map((k) => (
                    <option key={k} value={k}>{PUNCH_KIND_LABEL[k]}</option>
                  ))}
                </select>
                <button
                  style={{ ...btn, background: punchTone(activeOther), borderColor: "transparent", color: "#fff", padding: "8px 16px", fontSize: 12.5 }}
                  disabled={busy || !activeOther}
                  onClick={() => activeOther && startPunch(activeOther)}
                >
                  Go
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );

  return (
    <>
      {/* The one link off the punch screen. Everything else about this person
          lives on My Details, which loads nothing until a tab is opened. */}
      <div style={{ display: "flex", justifyContent: isDetails ? "flex-start" : "flex-end", marginBottom: 12 }}>
        <a
          href={isDetails ? ROUTES.wfmMe : ROUTES.wfmMyDetails}
          style={{
            display: "inline-flex", alignItems: "center", gap: 6,
            padding: "9px 14px", borderRadius: 10, border: `1px solid ${c.line}`,
            background: c.panel, color: c.ink, fontSize: 13, fontWeight: 600, textDecoration: "none",
          }}
        >
          {isDetails ? "← Back to punch" : "My Details →"}
        </a>
      </div>

      {isDetails && (
        <div style={{ marginBottom: 14 }}>
          {/* "home" is the punch screen's own route now, so it is not a tab here. */}
          <Tabs
            label="My details sections"
            value={tab}
            onChange={(id) => setTab(id as Tab)}
            tabs={TABS.filter((t) => t.key !== "home").map((t) => ({
              id: t.key,
              label: t.label,
              count: t.key === "requests"
                ? (requestListsShown ? pendingLeave + pendingAdvance + openClarifications
                  : requestCounts ? requestCounts.leave + requestCounts.advance + requestCounts.clarifications : undefined)
                : undefined,
            }))}
          />
        </div>
      )}

      {offline && (
        <div style={{ ...cardStyle, marginBottom: 14, fontSize: 12.5, color: statusInk.warn, display: "flex", gap: 8, alignItems: "center" }}>
          <span aria-hidden>●</span>
          <span>
            You&apos;re offline — showing your last synced status. You can still punch;
            it&apos;s saved on this device and syncs automatically when you&apos;re back online
            {queuedCount > 0 ? ` (${queuedCount} waiting)` : ""}.
          </span>
        </div>
      )}

      {/* Global feedback for actions from ANY tab (punch, correction, leave
          request, recheck reply) -- this used to live inside the Home tab's
          punch tile only, so a leave-request error/success on the Leave tab
          was set but never rendered anywhere the user could see it. */}
      {notice && (
        <div style={{ ...cardStyle, marginBottom: 14, fontSize: 12.5, color: toneColor[notice.tone] }}>{notice.text}</div>
      )}

      {locationBlocked && (
        <div style={{ marginBottom: 14 }}>
          <LocationHelp
            failure={locationFailure}
            checkedAt={locationCheckedAt}
            retrying={busy}
            onDismiss={() => { setLocationBlocked(null); setLocationCheckedAt(null); }}
            onRetry={() => { void startPunch(locationBlocked, { ask: true }); }}
          />
        </div>
      )}

      {queuedCount > 0 && (
        <div style={{ ...cardStyle, marginBottom: 14, color: statusInk.warn, fontSize: 12.5 }}>{queuedCount} punch(es) pending sync</div>
      )}

      {rejectedPunches.length > 0 && (
        <div style={{ ...cardStyle, marginBottom: 14, borderLeft: `3px solid ${statusInk.bad}` }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: statusInk.bad, marginBottom: 6 }}>
            {rejectedPunches.length} offline punch{rejectedPunches.length === 1 ? "" : "es"} could not be recorded
          </div>
          {rejectedPunches.map((rp) => (
            <div key={rp.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 12, color: c.ink, padding: "4px 0" }}>
              <span>
                <strong>{KIND_LABEL[rp.kind] ?? rp.kind}</strong>{" "}
                <span style={{ color: c.muted }}>
                  {new Date(rp.ts).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                  {" — "}{rp.rejected?.reason}
                </span>
              </span>
              <button
                style={{ ...btn, fontSize: 11.5, padding: "5px 10px" }}
                onClick={async () => { await discardRejectedPunch(rp.id); setRejectedPunches(await listRejectedPunches()); }}
              >Dismiss</button>
            </div>
          ))}
          <div style={{ fontSize: 11, color: c.hint, marginTop: 6 }}>
            These were captured offline but the server declined them (usually too old to accept). File a correction from the Time tab if you need them counted.
          </div>
        </div>
      )}

      {me.pending_rechecks.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
          {me.pending_rechecks.map((rq) => (
            <section key={rq.id} style={{ ...cardStyle, borderLeft: `3px solid ${statusInk.warn}` }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: c.ink }}>
                    ⚑ Your supervisor flagged your {rq.recheck_type === "both" ? "time and selfie" : rq.recheck_type} for {rq.target_date} — please review
                  </div>
                  <div style={{ fontSize: 12.5, color: c.muted, marginTop: 4 }}>&ldquo;{rq.message}&rdquo;</div>
                </div>
              </div>
              {respondingTo === rq.id ? (
                <div style={{ marginTop: 12 }}>
                  <textarea
                    value={recheckResponse}
                    onChange={(e) => setRecheckResponse(e.target.value)}
                    rows={2}
                    placeholder="Reply to your supervisor…"
                    style={{ width: "100%", padding: "8px 11px", fontSize: 13, border: `1px solid ${c.line}`, borderRadius: 8, background: c.panel, color: c.ink, resize: "vertical", boxSizing: "border-box" }}
                  />
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button style={{ ...btn, background: "var(--tenant-accent, #378ADD)", color: "#fff", borderColor: "transparent" }} disabled={recheckBusy} onClick={() => respondToRecheck(rq.id)}>
                      {recheckBusy ? "Sending…" : "Send reply"}
                    </button>
                    <button
                      style={btn}
                      onClick={() => {
                        setRespondingTo(null);
                        setShowCorrectionForm(true);
                        setCorrectionDraft((d) => ({ ...d, target_date: rq.target_date }));
                        setCorrectionFromRecheckId(rq.id);
                        setTab("time");
                      }}
                    >
                      File a correction instead
                    </button>
                    <button style={btn} onClick={() => { setRespondingTo(null); setRecheckResponse(""); }}>Cancel</button>
                  </div>
                </div>
              ) : (
                <button style={{ ...btn, marginTop: 12 }} onClick={() => { setRespondingTo(rq.id); setRecheckResponse(""); }}>
                  Respond
                </button>
              )}
            </section>
          ))}
        </div>
      )}

      {tab === "profile" && me?.employee && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 640 }}>
          {/* Identity header — name, avatar, and the employee-ID badge. */}
          <section style={{ ...cardStyle, display: "flex", gap: 14, alignItems: "center" }}>
            <div style={{
              width: 54, height: 54, borderRadius: "50%", flexShrink: 0,
              background: "var(--tenant-accent, #378ADD)", color: "#fff",
              display: "flex", alignItems: "center", justifyContent: "center", fontSize: 19, fontWeight: 700,
            }}>
              {initials(me.employee.full_name)}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 17, fontWeight: 700, color: c.ink }}>{me.employee.full_name}</div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 5, flexWrap: "wrap" }}>
                {me.employee.employee_code && (
                  <span style={{
                    fontSize: 11.5, fontWeight: 700, color: "var(--tenant-accent, #378ADD)",
                    background: "color-mix(in srgb, var(--tenant-accent, #378ADD) 13%, transparent)",
                    padding: "2px 10px", borderRadius: 999,
                  }}>
                    #ID {me.employee.employee_code}
                  </span>
                )}
                {me.employee.wfm_role === "supervisor" && <Pill label="Supervisor" tone="purple" />}
              </div>
            </div>
          </section>

          {me.is_supervisor && (
            <ProfileTile
              title="My Approvals"
              subtitle="Corrections, leave, overtime, OT/WFH requests and open conversations waiting on you"
              open={openTile === "approvals"}
              onToggle={() => {
                const opening = openTile !== "approvals";
                setOpenTile(opening ? "approvals" : null);
                if (opening) void loadApprovals();
              }}
            >
              <div style={{ borderTop: `1px solid ${c.line}`, paddingTop: 4 }}>
                {!approvals ? (
                  <div style={{ fontSize: 12.5, color: c.hint, padding: "8px 0" }}>Loading…</div>
                ) : (
                  ([
                    ["Corrections", approvals.corrections, "/wfm/corrections"],
                    ["Leave requests", approvals.leave, "/wfm/leave"],
                    ["Overtime", approvals.overtime, "/wfm/corrections"],
                    ["OT/WFH requests", approvals.advance_requests, null],
                    ["Clarifications", approvals.clarifications, null],
                  ] as const).map(([label, q, href]) => {
                    const row = (
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: c.ink }}>{label}</span>
                        <span style={{
                          fontSize: 12, fontWeight: 700, minWidth: 22, textAlign: "center", padding: "2px 8px", borderRadius: 999,
                          background: q.count > 0 ? "var(--tenant-accent, #378ADD)" : c.line, color: q.count > 0 ? "#fff" : c.muted,
                        }}>{q.count}</span>
                      </div>
                    );
                    const detail = q.items.length > 0 && (
                      <div style={{ fontSize: 11.5, color: c.muted, marginTop: 3 }}>
                        {q.items.map((it) => `${it.who} · ${it.when}`).join("  ·  ")}
                      </div>
                    );
                    // The two new queues live on THIS page's own Requests tab,
                    // not a separate route -- a same-page tab switch, not a link.
                    return href ? (
                      <a key={label} href={href} style={{ display: "block", padding: "9px 0", borderBottom: `1px solid ${c.line}`, textDecoration: "none" }}>
                        {row}{detail}
                      </a>
                    ) : (
                      <button
                        key={label}
                        onClick={() => { setTab("requests"); setOpenTile(null); }}
                        style={{ display: "block", width: "100%", textAlign: "left", padding: "9px 0", borderBottom: `1px solid ${c.line}`, border: "none", borderBottomStyle: "solid", background: "transparent", cursor: "pointer" }}
                      >
                        {row}{detail}
                      </button>
                    );
                  })
                )}
                <div style={{ fontSize: 11, color: c.hint, marginTop: 8 }}>Tap a queue to review and approve.</div>
              </div>
            </ProfileTile>
          )}

          <ProfileTile
            title="Broadcast Messages"
            subtitle={bcUnread > 0 ? `${bcUnread} new — from your employer` : "Announcements from your employer"}
            open={openTile === "broadcasts"}
            onToggle={() => (openTile === "broadcasts" ? setOpenTile(null) : openBroadcasts())}
          >
            <div style={{ borderTop: `1px solid ${c.line}`, paddingTop: 12, display: "flex", flexDirection: "column", gap: 12 }}>
              {bcCanCompose && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingBottom: 10, borderBottom: `1px solid ${c.line}` }}>
                  <input
                    value={bcTitle} onChange={(e) => setBcTitle(e.target.value)} placeholder="Announcement title"
                    style={{ width: "100%", padding: "9px 11px", fontSize: 13, border: `1px solid ${c.line}`, borderRadius: 8, background: c.panel, color: c.ink, boxSizing: "border-box", outline: "none" }}
                  />
                  <textarea
                    value={bcBody} onChange={(e) => setBcBody(e.target.value)} rows={3} placeholder="Message to every employee…"
                    style={{ width: "100%", padding: "9px 11px", fontSize: 13, border: `1px solid ${c.line}`, borderRadius: 8, background: c.panel, color: c.ink, boxSizing: "border-box", outline: "none", resize: "vertical" }}
                  />
                  {bcMsg && <div style={{ fontSize: 12.5, color: bcMsg.tone === "ok" ? statusInk.good : statusInk.bad }}>{bcMsg.text}</div>}
                  <div>
                    <button style={btnPrimary} disabled={bcBusy || !bcTitle.trim()} onClick={postBroadcast}>
                      {bcBusy ? "Posting…" : "Post to everyone"}
                    </button>
                  </div>
                </div>
              )}
              {bcList.length === 0 && <div style={{ fontSize: 12.5, color: c.hint }}>No announcements yet.</div>}
              {bcList.map((b) => (
                <div key={b.id} style={{ paddingBottom: 10, borderBottom: `1px solid ${c.line}` }}>
                  <div style={{ fontSize: 13, fontWeight: 650, color: c.ink }}>{b.title}</div>
                  {b.body && <div style={{ fontSize: 12.5, color: c.muted, marginTop: 3, whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{b.body}</div>}
                  <div style={{ fontSize: 11, color: c.hint, marginTop: 4 }}>
                    {b.created_by_name ? `${b.created_by_name} · ` : ""}
                    {new Date(b.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </div>
                </div>
              ))}
            </div>
          </ProfileTile>

          <ProfileTile
            title="Personal Info"
            subtitle="Your contact details"
            open={openTile === "personal"}
            onToggle={() => setOpenTile(openTile === "personal" ? null : "personal")}
          >
            <KV label="Full name" value={me.employee.full_name} />
            <KV label="Employee ID" value={me.employee.employee_code ?? "—"} />
            <KV label="Phone" value={me.employee.phone || "—"} />
          </ProfileTile>

          <ProfileTile
            title="Your Bank Details"
            subtitle="For salary — only you and your employer can see these"
            open={openTile === "bank"}
            onToggle={() => {
              const opening = openTile !== "bank";
              setOpenTile(opening ? "bank" : null);
              if (opening) void loadBank();
            }}
          >
            <div style={{ borderTop: `1px solid ${c.line}`, paddingTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
              {([
                ["Account holder name", "account_holder", "As per your bank records", "text"],
                ["Bank name", "bank_name", "e.g. HDFC Bank", "text"],
                ["Account number", "account_number", "9–18 digits", "text"],
                ["IFSC", "ifsc", "e.g. HDFC0001234", "text"],
                ["UPI ID (optional)", "upi_id", "name@bank", "text"],
              ] as const).map(([label, key, ph]) => (
                <div key={key}>
                  <label style={{ ...capStyle, marginBottom: 5 }}>{label}</label>
                  <input
                    type="text"
                    inputMode={key === "account_number" ? "numeric" : undefined}
                    value={bank[key]}
                    onChange={(e) => setBank({ ...bank, [key]: e.target.value })}
                    placeholder={ph}
                    autoCapitalize={key === "ifsc" ? "characters" : "none"}
                    autoCorrect="off"
                    spellCheck={false}
                    style={{ width: "100%", padding: "9px 11px", fontSize: 13, border: `1px solid ${c.line}`, borderRadius: 8, background: c.panel, color: c.ink, boxSizing: "border-box", outline: "none" }}
                  />
                </div>
              ))}
              {bankMsg && (
                <div style={{ fontSize: 12.5, color: bankMsg.tone === "ok" ? statusInk.good : statusInk.bad }}>{bankMsg.text}</div>
              )}
              <div>
                <button style={btnPrimary} disabled={bankBusy || !bankLoaded} onClick={saveBank}>
                  {bankBusy ? "Saving…" : "Save bank details"}
                </button>
              </div>
              <div style={{ fontSize: 11, color: c.hint, lineHeight: 1.5 }}>
                Your account number and UPI ID are stored encrypted.
              </div>
            </div>
          </ProfileTile>

          <ProfileTile
            title="Employment Information"
            subtitle="Role, shift and site"
            open={openTile === "employment"}
            onToggle={() => setOpenTile(openTile === "employment" ? null : "employment")}
          >
            <KV label="Role" value={me.employee.wfm_role === "supervisor" ? "Supervisor" : "Employee"} />
            <KV label="Employment type" value={me.employee.employment_type ? me.employee.employment_type.replace(/_/g, " ") : "—"} />
            <KV label="Shift" value={me.shift ? `${me.shift.name} (${me.shift.start_time.slice(0, 5)}–${me.shift.end_time.slice(0, 5)})` : "—"} />
            <KV label="Site" value={me.home_site?.name ?? "—"} />
          </ProfileTile>

          <ProfileTile
            title="Account Settings"
            subtitle="Change your password or sign out"
            open={openTile === "account"}
            onToggle={() => setOpenTile(openTile === "account" ? null : "account")}
          >
            <div style={{ borderTop: `1px solid ${c.line}`, paddingTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
              <div>
                <label style={{ ...capStyle, marginBottom: 5 }}>Current password</label>
                <input
                  type="password" value={pwCur} onChange={(e) => setPwCur(e.target.value)}
                  placeholder="Current password" autoComplete="current-password"
                  style={{ width: "100%", padding: "9px 11px", fontSize: 13, border: `1px solid ${c.line}`, borderRadius: 8, background: c.panel, color: c.ink, boxSizing: "border-box", outline: "none" }}
                />
              </div>
              <div>
                <label style={{ ...capStyle, marginBottom: 5 }}>New password</label>
                <input
                  type="password" value={pwNew} onChange={(e) => setPwNew(e.target.value)}
                  placeholder="At least 8 characters" autoComplete="new-password"
                  style={{ width: "100%", padding: "9px 11px", fontSize: 13, border: `1px solid ${c.line}`, borderRadius: 8, background: c.panel, color: c.ink, boxSizing: "border-box", outline: "none" }}
                />
              </div>
              {pwMsg && (
                <div style={{ fontSize: 12.5, color: pwMsg.tone === "ok" ? statusInk.good : statusInk.bad }}>{pwMsg.text}</div>
              )}
              <div>
                <button style={{ ...btnPrimary }} disabled={pwBusy || !pwCur || pwNew.length < 8} onClick={changePassword}>
                  {pwBusy ? "Saving…" : "Change password"}
                </button>
              </div>
              {me.passkey_login && (
                <div style={{ borderTop: `1px solid ${c.line}`, paddingTop: 12, marginTop: 2 }}>
                  <div style={{ fontSize: 12, color: c.muted, marginBottom: 8, lineHeight: 1.5 }}>
                    Add a passkey to sign in with this phone&apos;s Face ID or fingerprint — no password to type.
                  </div>
                  <button style={btn} disabled={pkBusy} onClick={addPasskey}>
                    {pkBusy ? "Waiting for your device…" : "✦ Add a passkey"}
                  </button>
                  {pkMsg && (
                    <div style={{ fontSize: 12.5, color: pkMsg.tone === "ok" ? statusInk.good : statusInk.bad, marginTop: 8 }}>{pkMsg.text}</div>
                  )}
                </div>
              )}
              <div style={{ borderTop: `1px solid ${c.line}`, paddingTop: 12, marginTop: 2 }}>
                <button style={{ ...btn, color: statusInk.bad, borderColor: "transparent" }} onClick={logout}>
                  Sign out
                </button>
              </div>
            </div>
          </ProfileTile>
        </div>
      )}

      {/* Offers notifications for THIS phone. Self-removing: nothing renders
          unless push is supported, configured on the server, and not already
          enabled here. */}
      {tab === "home" && <PushOptIn />}

      {tab === "home" && bcUnread > 0 && (
        <section
          onClick={openBroadcasts}
          style={{ ...cardStyle, marginBottom: 14, display: "flex", gap: 10, alignItems: "center", cursor: "pointer" }}
        >
          <span aria-hidden>📢</span>
          <span style={{ flex: 1, fontSize: 12.5, color: c.ink }}>
            {bcUnread} new announcement{bcUnread === 1 ? "" : "s"} from your employer
          </span>
          <span style={{ fontSize: 12.5, fontWeight: 650, color: "var(--tenant-accent, #378ADD)" }}>View</span>
        </section>
      )}

      {tab === "home" && me?.employee && (
        <DeviceSetupCard needsLocation={me.require_location === true} />
      )}

      {/* Self-service face enrollment (client decision 2026-08-20):
          employees with logins set up their own face here; the door kiosk
          then recognizes them from this same enrollment. Disappears once
          enrolled. */}
      {tab === "home" && selfService && me?.employee && me.face_punch === "kiosk" && !me.face_enrolled && (
        <section style={{ ...cardStyle, marginBottom: 14, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: c.ink }}>Set up face punch</div>
            <div style={{ fontSize: 12, color: c.muted, marginTop: 3, lineHeight: 1.5 }}>
              Enroll your face once from your own login, and you can punch in and out on the office kiosk — no phone needed at the door.
            </div>
          </div>
          <button
            style={{
              padding: "9px 16px", fontSize: 12.5, fontWeight: 650, borderRadius: 8, border: "none",
              background: "var(--tenant-accent, #378ADD)", color: "#fff", cursor: "pointer",
            }}
            onClick={() => setFaceEnrollOpen(true)}
          >
            Set up
          </button>
        </section>
      )}

      {faceEnrollOpen && me?.employee && (
        <FaceEnrollModal
          self
          employeeId={me.employee.id}
          employeeName={me.employee.full_name}
          onClose={() => setFaceEnrollOpen(false)}
          onDone={() => void reload()}
        />
      )}

      {tab === "home" && (
        <>
          {/* Home is deliberately just the two things you came here to do and
              see: punch, and today's shape. Month totals, leave, holidays and
              the roster live on their own tabs (and the Analytics tab carries
              the at-a-glance summary). Punch and the day column sit side by
              side on desktop and stack on a phone. */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14, marginBottom: 14, alignItems: "stretch" }}>
            {punchTile}

            {me.today.length > 0 && (
              <section style={cardStyle}>
                <div style={capStyle}>Your day</div>
                <div style={{ marginTop: 16, paddingBottom: 6 }}>
                  <DayColumn events={me.today} now={liveNow} workedMinutes={liveWorked} breakMinutes={liveBreak} />
                </div>
              </section>
            )}
          </div>

          {me.today.length > 0 && (
            <section style={{ ...cardStyle, marginBottom: 14 }}>
              <div style={capStyle}>Today&apos;s punches</div>
              {/* Selfie + location for each punch -- the employee can see
                  exactly what was recorded about them, which is a DPDP
                  transparency expectation, not just a nicety. */}
              <PunchAudit employeeId={me.employee.id} />
              <div style={{ fontSize: 11.5, color: c.hint, marginTop: 10 }}>
                {me.employee.employee_code}
                {me.shift && <> · {me.shift.name} ({me.shift.start_time.slice(0, 5)}–{me.shift.end_time.slice(0, 5)})</>}
                {me.home_site && <> · {me.home_site.name}</>}
                {me.today_project && (
                  <> · Project: <strong style={{ color: c.ink }}>{me.today_project.name}</strong></>
                )}
              </div>
            </section>
          )}
        </>
      )}

      {tab === "timeline" && (
        <>
          <div style={{ display: "flex", gap: 7, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
            <input style={{ ...inp, width: "auto" }} type="month" max={thisMonth()} value={month} onChange={(e) => setMonth(e.target.value)} />
            <span style={{ fontSize: 11.5, color: c.hint }}>
              One row per day on a 24-hour axis. Click any day for its punches, or to raise a correction.
            </span>
          </div>
          <section style={{ ...cardStyle, overflowX: "auto" }}>
            <MonthTimeline
              days={days}
              month={month}
              employeeId={me.employee.id}
              pendingCorrectionDates={corrections.filter((cr) => cr.status === "pending").map((cr) => cr.target_date)}
              onRequestCorrection={(date) => {
                setCorrectionDraft({ target_date: date, issue: "missing_check_out", proposed_ts: "", reason_text: "" });
                setShowCorrectionForm(true);
                setTab("time");
              }}
            />
          </section>
        </>
      )}

      {tab === "time" && (
        <>
          <div style={{ display: "flex", gap: 7, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
            <button style={timeView === "daily" ? { ...btn, background: "var(--tenant-accent, #378ADD)", color: "#fff", borderColor: "transparent" } : btn} onClick={() => setTimeView("daily")}>{isMobile ? "Daily" : "Daily — detailed"}</button>
            <button style={timeView === "monthly" ? { ...btn, background: "var(--tenant-accent, #378ADD)", color: "#fff", borderColor: "transparent" } : btn} onClick={() => setTimeView("monthly")}>{isMobile ? "Monthly" : "Monthly summary"}</button>
            <input style={{ ...inp, width: "auto" }} type="month" max={thisMonth()} value={month} onChange={(e) => setMonth(e.target.value)} />
            {isMobile && (
              <button style={btn} onClick={() => setShowCharts((v) => !v)} aria-expanded={showCharts}>
                {showCharts ? "Hide charts" : "Charts ▾"}
              </button>
            )}
          </div>

          {/* Phone: the two donuts are half a screen each -- behind a toggle,
              so the actual daily record is the first thing on the tab. */}
          {(!isMobile || showCharts) && (
            <div style={{ ...grid(300), marginBottom: 14 }}>
              <section style={cardStyle}>
                <Donut slices={dayMix} title="How your month is going" centerLabel="days" selected={dayFilter} onSelect={setDayFilter} />
              </section>
              <section style={cardStyle}>
                <Donut slices={hoursMix} title={`Hours split — ${deductBreaks ? "breaks deducted" : "breaks included"}`} centerLabel="hours" />
              </section>
            </div>
          )}

          {timeView === "daily" && (
            <section style={{ ...cardStyle, padding: 0, marginBottom: 14, overflowX: "auto" }}>
              <div style={{ padding: "10px 12px", borderBottom: `1px solid ${c.line}`, display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: c.ink }}>Daily record — {fmtMonth(month)}</div>
                  <div style={{ fontSize: 11.5, color: c.hint, marginTop: 3 }}>
                    Every punch as booked. Total worked ={" "}
                    {deductBreaks ? "check-out − check-in − breaks" : "check-out − check-in (breaks not deducted)"}.
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <select style={{ ...inp, width: "auto" }} value={dayFilter ?? ""} onChange={(e) => setDayFilter(e.target.value || null)}>
                    <option value="">All days</option>
                    {dayMix.filter((s) => s.value > 0).map((s) => <option key={s.label} value={s.label}>{s.label}</option>)}
                  </select>
                  <span style={{ fontSize: 11.5, color: c.hint, whiteSpace: "nowrap" }}>{visibleDays.length} of {elapsedDays.length}</span>
                </div>
              </div>
              {/* Phone: 8 columns forced a sideways scroll. Club to four --
                  Date, In–Out (sessions on one line each), Worked, Status;
                  break detail stays on desktop and in the charts. */}
              <table className="data-table" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    {isMobile ? (
                      <>
                        <th style={th}>Date</th><th style={th}>In – Out</th>
                        <th style={th}>Worked</th><th style={th}>Status</th>
                      </>
                    ) : (
                      <>
                        <th style={th}>Date</th><th style={th}>In</th><th style={th}>Out</th>
                        <th style={th}>Breaks taken</th><th style={th}>Break total</th>
                        <th style={th}>Gross</th><th style={th}>Total worked</th><th style={th}>Status</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {paginate(visibleDays, dayPageNow, DAY_PAGE_SIZE).map((d) => {
                    const statusCell = (
                      <td style={{ ...td, verticalAlign: "top" }}>
                        {d.holiday ? <Pill label={d.holiday} tone="blue" />
                          : d.on_leave ? <Pill label={d.on_leave.name} tone="purple" />
                          : d.is_week_off ? <span style={{ color: c.hint }}>Week off</span>
                          : d.incomplete ? <Pill label="Incomplete" tone="red" />
                          : d.absent ? <Pill label="Absent" tone="red" />
                          : d.late ? <Pill label="Late" tone="amber" />
                          : d.punches > 0 ? <Pill label="Present" tone="green" />
                          : <span style={{ color: c.hint }}>—</span>}
                      </td>
                    );
                    if (isMobile) {
                      return (
                        <tr key={d.date}>
                          <td style={{ ...td, color: c.ink, fontWeight: 600, whiteSpace: "nowrap", verticalAlign: "top" }}>{fmtDate(d.date)}</td>
                          <td style={{ ...td, whiteSpace: "nowrap", verticalAlign: "top", fontSize: 12 }}>
                            {d.sessions.length === 0 ? "—" : (
                              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                                {d.sessions.map((s) => (
                                  <span key={s.in}>
                                    {fmtTime(s.in)} – {s.out ? fmtTime(s.out) : <span style={{ color: statusInk.bad }}>missing</span>}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td style={{ ...td, whiteSpace: "nowrap", fontWeight: 700, color: c.ink, verticalAlign: "top" }}>
                            {d.punches > 0 ? fmtHM(deductBreaks ? d.net_minutes : d.gross_minutes) : "—"}
                          </td>
                          {statusCell}
                        </tr>
                      );
                    }
                    return (
                    <tr key={d.date}>
                      <td style={{ ...td, color: c.ink, fontWeight: 600, whiteSpace: "nowrap", verticalAlign: "top" }}>{fmtDate(d.date)}</td>
                      <td style={{ ...td, whiteSpace: "nowrap", verticalAlign: "top" }}>
                        {d.sessions.length === 0 ? "—" : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                            {d.sessions.map((s, i) => (
                              <span key={s.in}>{d.sessions.length > 1 && <span style={{ color: c.hint }}>{i + 1}. </span>}{fmtTime(s.in)}</span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ ...td, whiteSpace: "nowrap", verticalAlign: "top" }}>
                        {d.sessions.length === 0 ? "—" : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                            {d.sessions.map((s) => (
                              <span key={s.in}>{s.out ? fmtTime(s.out) : <span style={{ color: statusInk.bad }}>missing</span>}</span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ ...td, verticalAlign: "top" }}>
                        {d.breaks.length === 0 ? <span style={{ color: c.hint }}>—</span> : (
                          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                            {d.breaks.map((b, i) => (
                              <span key={b.start} style={{ whiteSpace: "nowrap", fontSize: 12 }}>
                                <span style={{ color: c.hint }}>{i + 1}.</span>{" "}
                                {fmtTime(b.start)} – {b.end ? fmtTime(b.end) : <span style={{ color: statusInk.warn }}>running</span>}
                                <span style={{ color: c.hint }}> ({b.minutes}m)</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ ...td, whiteSpace: "nowrap", verticalAlign: "top" }}>{d.break_minutes > 0 ? fmtHM(d.break_minutes) : "—"}</td>
                      <td style={{ ...td, whiteSpace: "nowrap", color: c.muted, verticalAlign: "top" }}>{d.punches > 0 ? fmtHM(d.gross_minutes) : "—"}</td>
                      <td style={{ ...td, whiteSpace: "nowrap", fontWeight: 700, color: c.ink, verticalAlign: "top" }}>
                        {d.punches > 0 ? fmtHM(deductBreaks ? d.net_minutes : d.gross_minutes) : "—"}
                      </td>
                      {statusCell}
                    </tr>
                    );
                  })}
                  {visibleDays.length === 0 && <tr><td style={{ ...td, color: c.hint }} colSpan={isMobile ? 4 : 8}>{dayFilter ? `No "${dayFilter}" days this month.` : "No records this month."}</td></tr>}
                </tbody>
                {monthTotals && (
                  <tfoot>
                    <tr>
                      {isMobile ? (
                        <>
                          <td style={{ ...td, fontWeight: 700, color: c.ink }} colSpan={2}>Month total</td>
                          <td style={{ ...td, fontWeight: 700, color: c.ink }}>{fmtHM(monthTotals.working_minutes)}</td>
                          <td style={td}></td>
                        </>
                      ) : (
                        <>
                          <td style={{ ...td, fontWeight: 700, color: c.ink }} colSpan={4}>Month total</td>
                          <td style={{ ...td, fontWeight: 700 }}>{fmtHM(days.reduce((s, d) => s + d.break_minutes, 0))}</td>
                          <td style={{ ...td, fontWeight: 700, color: c.muted }}>{fmtHM(days.reduce((s, d) => s + d.gross_minutes, 0))}</td>
                          <td style={{ ...td, fontWeight: 700, color: c.ink }}>{fmtHM(monthTotals.working_minutes)}</td>
                          <td style={td}></td>
                        </>
                      )}
                    </tr>
                  </tfoot>
                )}
              </table>
              <div style={{ padding: "0 12px 10px" }}>
                <Pager page={dayPageNow} total={visibleDays.length} pageSize={DAY_PAGE_SIZE} onPage={setDayPage} />
              </div>
            </section>
          )}

          {timeView === "monthly" && (
            <>
            {/* Plain-language month summary (client request, BIM 2026-09-10:
                employees couldn't tell what the month's numbers meant or which
                ones they still had to do something about). The tiles below
                stay -- this says the same figures in sentences, states the
                rule each one follows, and separates "for information" from
                "this needs you to act". */}
            <section style={{ ...cardStyle, marginBottom: 14 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: c.ink, marginBottom: 8 }}>
                How {fmtMonthName(month)} adds up
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
                <li style={{ fontSize: 12.5, color: c.ink }}>
                  You worked <strong>{fmtHM(monthTotals?.working_minutes ?? 0)}</strong> across{" "}
                  <strong>{monthTotals?.days_present ?? 0}</strong> day(s) you punched in.
                  {" "}That&apos;s each day&apos;s check-out minus its check-in
                  {deductBreaks ? ", with break time taken off" : ", with break time left in"}.
                </li>
                {(monthTotals?.ot_minutes ?? 0) > 0 && (
                  <li style={{ fontSize: 12.5, color: c.ink }}>
                    <strong>{fmtHM(monthTotals?.ot_minutes ?? 0)}</strong> of approved overtime is counted
                    separately from the hours above
                    {(monthTotals?.ot_amount ?? 0) > 0 ? ` (${formatMoney(monthTotals?.ot_amount ?? 0, cur, {})})` : ""}.
                  </li>
                )}
                <li style={{ fontSize: 12.5, color: c.ink }}>
                  Days you weren&apos;t expected in aren&apos;t counted against you:{" "}
                  <strong>{monthTotals?.holiday_days ?? 0}</strong> holiday(s) and your weekly off days.
                </li>
                <li style={{ fontSize: 12.5, color: c.ink }}>
                  Leave taken: <strong>{monthTotals?.paid_leave_days ?? 0}</strong> paid and{" "}
                  <strong>{monthTotals?.unpaid_leave_days ?? 0}</strong> unpaid.
                  {(monthTotals?.unpaid_leave_days ?? 0) > 0 ? " Unpaid days are not paid for." : ""}
                </li>
                <li style={{ fontSize: 12.5, color: c.ink }}>
                  <strong>{monthTotals?.late_marks ?? 0}</strong> late arrival(s)
                  {(monthTotals?.half_day_deductions ?? 0) > 0
                    ? ` — enough to make ${monthTotals?.half_day_deductions} half-day deduction(s) this month.`
                    : ". Not enough to cost you a half day."}
                </li>
              </ul>

              {((monthTotals?.incomplete_days ?? 0) > 0 || (monthTotals?.ot_pending_minutes ?? 0) > 0) && (
                <div style={{
                  marginTop: 12, paddingTop: 12, borderTop: `1px solid ${c.line}`,
                  fontSize: 12.5, color: c.ink,
                }}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}>Still needs sorting out</div>
                  <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
                    {(monthTotals?.incomplete_days ?? 0) > 0 && (
                      <li>
                        <strong>{monthTotals?.incomplete_days}</strong> day(s) have no check-out, so those
                        hours aren&apos;t counted yet. Use <em>Request correction</em> below to have them fixed.
                      </li>
                    )}
                    {(monthTotals?.ot_pending_minutes ?? 0) > 0 && (
                      <li>
                        <strong>{fmtHM(monthTotals?.ot_pending_minutes ?? 0)}</strong> of overtime is waiting
                        on your supervisor&apos;s approval. It only counts toward pay once approved.
                      </li>
                    )}
                  </ul>
                </div>
              )}
            </section>

            {/* Phone: minmax(200px) stacked these one per row -- eight tall
               cards. 140px puts two per row. */}
            <div style={{ ...grid(isMobile ? 140 : 200), marginBottom: 14 }}>
              <section className="stat-tile" style={cardStyle}><div style={capStyle}>Total worked</div><Stat value={fmtHM(monthTotals?.working_minutes ?? 0)} label={deductBreaks ? "breaks deducted" : "breaks not deducted"} /></section>
              <section className="stat-tile" style={cardStyle}><div style={capStyle}>Days present</div><Stat value={String(monthTotals?.days_present ?? 0)} label="days with a punch" /></section>
              <section className="stat-tile" style={cardStyle}><div style={capStyle}>Break time</div><Stat value={fmtHM(days.reduce((s, d) => s + d.break_minutes, 0))} label="total this month" /></section>
              <section className="stat-tile" style={cardStyle}><div style={capStyle}>Late marks</div><Stat value={String(monthTotals?.late_marks ?? 0)} label={`${monthTotals?.half_day_deductions ?? 0} half-day deduction(s)`} tone={(monthTotals?.late_marks ?? 0) > 0 ? statusInk.warn : undefined} /></section>
              <section className="stat-tile" style={cardStyle}><div style={capStyle}>Leave</div><Stat value={String((monthTotals?.paid_leave_days ?? 0) + (monthTotals?.unpaid_leave_days ?? 0))} label={`${monthTotals?.paid_leave_days ?? 0} paid · ${monthTotals?.unpaid_leave_days ?? 0} unpaid`} /></section>
              <section className="stat-tile" style={cardStyle}><div style={capStyle}>Holidays</div><Stat value={String(monthTotals?.holiday_days ?? 0)} label="this month" /></section>
              <section className="stat-tile" style={cardStyle}><div style={capStyle}>Night shifts</div><Stat value={String(monthTotals?.night_shifts ?? 0)} label={monthTotals?.night_allowance_total ? `${formatMoney(monthTotals.night_allowance_total, cur, {})} allowance` : "no allowance"} /></section>
              <section className="stat-tile" style={cardStyle}><div style={capStyle}>Incomplete</div><Stat value={String(monthTotals?.incomplete_days ?? 0)} label="days missing a check-out" tone={(monthTotals?.incomplete_days ?? 0) > 0 ? statusInk.bad : undefined} /></section>
              <section className="stat-tile" style={cardStyle}>
                <div style={capStyle}>Overtime</div>
                <Stat
                  value={fmtHM(monthTotals?.ot_minutes ?? 0)}
                  label={
                    (monthTotals?.ot_pending_minutes ?? 0) > 0
                      ? `approved · ${fmtHM(monthTotals?.ot_pending_minutes ?? 0)} awaiting approval`
                      : "approved this month"
                  }
                  tone={(monthTotals?.ot_pending_minutes ?? 0) > 0 ? statusInk.warn : undefined}
                />
              </section>
            </div>
            </>
          )}

          <section style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: c.ink }}>Correction requests{pendingCorr > 0 && <span style={{ color: statusInk.warn, fontWeight: 500 }}> · {pendingCorr} pending</span>}</div>
              <button style={btn} onClick={() => setShowCorrectionForm(true)}>+ Request correction</button>
            </div>

            {/* A dialog rather than an inline block: it can be opened from the
                Timeline day-detail and from a review flag, both of which land
                the user at the top of the Time tab -- an inline form then sits
                below the whole daily table, off-screen, and looks like nothing
                happened. Centered, it's always in view. */}
            {showCorrectionForm && (
              <div
                onClick={() => setShowCorrectionForm(false)}
                style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  role="dialog"
                  aria-modal="true"
                  style={{ background: c.panel, borderRadius: 12, width: 460, maxWidth: "100%", maxHeight: "88vh", overflowY: "auto", boxShadow: "0 20px 60px rgba(0,0,0,.35)", padding: 20 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <div style={{ fontSize: 15, fontWeight: 700, color: c.ink }}>Request a correction</div>
                    <button style={{ border: "none", background: "none", color: c.hint, fontSize: 20, cursor: "pointer", lineHeight: 1 }} onClick={() => setShowCorrectionForm(false)} aria-label="Close">×</button>
                  </div>
                  <div style={{ fontSize: 12, color: c.muted, marginBottom: 14 }}>
                    Your supervisor reviews it — nothing changes until they approve.
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                      <div style={{ flex: "1 1 130px" }}>
                        <label style={lbl}>Date</label>
                        <input style={inp} type="date" max={todayKey()} value={correctionDraft.target_date} onChange={(e) => setCorrectionDraft({ ...correctionDraft, target_date: e.target.value })} />
                      </div>
                      {correctionDraft.issue !== "other" && (
                        <div style={{ flex: "1 1 110px" }}>
                          <label style={lbl}>Correct time</label>
                          <input style={inp} type="time" value={correctionDraft.proposed_ts} onChange={(e) => setCorrectionDraft({ ...correctionDraft, proposed_ts: e.target.value })} />
                        </div>
                      )}
                    </div>
                    <div>
                      <label style={lbl}>Issue</label>
                      <select style={inp} value={correctionDraft.issue} onChange={(e) => setCorrectionDraft({ ...correctionDraft, issue: e.target.value })}>
                        {Object.entries(ISSUE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={lbl}>Reason</label>
                      <input style={inp} value={correctionDraft.reason_text} onChange={(e) => setCorrectionDraft({ ...correctionDraft, reason_text: e.target.value })} placeholder="e.g. Phone died before I could check out" />
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                      <button style={btn} disabled={busy} onClick={() => setShowCorrectionForm(false)}>Cancel</button>
                      <button style={btnPrimary} disabled={busy} onClick={submitCorrection}>Submit</button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {corrections.length === 0 && <div style={{ fontSize: 12, color: c.hint }}>No requests yet.</div>}
            {corrections.map((r) => (
              <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 0", borderBottom: `1px solid ${c.line}`, fontSize: 12.5 }}>
                <div>
                  <span style={{ color: c.ink, fontWeight: 600 }}>{fmtDate(r.target_date)}</span>
                  <span style={{ color: c.muted, marginLeft: 8 }}>{ISSUE_LABEL[r.requested_change.issue] ?? r.requested_change.issue}</span>
                  {/* A change the supervisor made themselves, not one this person
                      filed: say so, show the time it now reads, and label the
                      reason, so it is not mistaken for a remark on a request. */}
                  {r.requested_change.by === "supervisor" && (
                    <div style={{ fontSize: 11, color: c.muted, marginTop: 2 }}>
                      Changed by your supervisor{r.requested_change.proposed_ts ? ` · now ${new Date(r.requested_change.proposed_ts).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : ""}
                    </div>
                  )}
                  {r.supervisor_remark && <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>{r.requested_change.by === "supervisor" ? "Reason: " : ""}{r.supervisor_remark}</div>}
                </div>
                <Pill label={r.status} tone={STATUS_TONE[r.status]} />
              </div>
            ))}
            <ShowOlder shown={meOlder} onShow={() => setMeOlder(true)} />
          </section>
        </>
      )}

      {tab === "requests" && (
        <>
          {/* Leave, moved here from its own former tab (workspace was
              crowded -- one Requests place beats a tab per request type). */}
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
            <button
              type="button"
              onClick={toggleLeaveInsights}
              style={{
                display: "inline-flex", alignItems: "center", gap: 7,
                padding: "7px 12px", borderRadius: 7, fontSize: 12.5, fontWeight: 600, cursor: "pointer",
                border: `1px solid ${leaveInsightsOpen ? `var(--modern-accent, ${c.accent})` : c.line}`,
                background: "var(--panel)", color: leaveInsightsOpen ? `var(--modern-accent, ${c.accent})` : c.muted,
              }}
            >
              ▦ Leave balance
              <span style={{ fontSize: 10, color: c.hint }}>{leaveInsightsOpen ? "▲" : "▼"}</span>
            </button>

            {!leaveInsightsOpen && leaveBalance.length > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 12, color: c.muted }}>
                {leaveBalance.map((lb) => (
                  <span key={lb.leave_type_id} style={{ display: "inline-flex", alignItems: "baseline", gap: 5 }}>
                    <strong style={{ fontSize: 13.5, color: lb.balance <= 0 ? statusInk.bad : c.ink }}>{lb.balance}</strong>
                    <span>{lb.name} left</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {leaveInsightsOpen && (
            <>
              {leaveMix.some((s) => s.value > 0) && (
                <section style={{ ...cardStyle, marginBottom: 14 }}>
                  <Donut slices={leaveMix} title="Leave used this year" centerLabel="days" />
                </section>
              )}

              <div style={{ ...grid(isMobile ? 140 : 200), marginBottom: 14 }}>
                {leaveBalance.map((lb) => (
                  <section key={lb.leave_type_id} style={cardStyle}>
                    <div style={capStyle}>{lb.name}</div>
                    <Stat value={String(lb.balance)} label={`of ${lb.quota} days left${lb.period === "month" ? " this month" : ""} · ${lb.used} used`} tone={lb.balance <= 0 ? statusInk.bad : undefined} />
                    <div style={{ fontSize: 11, color: c.hint, marginTop: 6 }}>{lb.category}</div>
                  </section>
                ))}
              </div>
            </>
          )}

          {leaveBalance.length === 0 && (
            <section style={{ ...cardStyle, marginBottom: 14 }}>
              <div style={{ fontSize: 12, color: c.hint }}>No leave types configured yet — ask your admin to set them up in Settings → Workforce → Leave Types.</div>
            </section>
          )}

          {typeNotes.active && (typeNotes.weekOff || typeNotes.notOffered.length > 0) && (
            <div style={{ fontSize: 12, color: c.muted, marginBottom: 12, display: "flex", flexDirection: "column", gap: 4 }}>
              {typeNotes.weekOff && (
                <span>
                  Weekly off: {typeNotes.weekOff.length === 0 ? "none" : formatWeekOff(typeNotes.weekOff)}
                  <InfoTip label="Weekly off">{TYPE_RULE_TIPS.employeeWeekOff}</InfoTip>
                </span>
              )}
              {typeNotes.notOffered.length > 0 && (
                <span>
                  Not offered for {typeNotes.typeLabel}: {typeNotes.notOffered.join(", ")}
                  <InfoTip label="Not offered">{TYPE_RULE_TIPS.employeeNotOffered}</InfoTip>
                </span>
              )}
            </div>
          )}

          <section style={{ ...cardStyle, marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, gap: 10, flexWrap: "wrap" }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: c.ink }}>
                Leave
                {pendingLeave > 0 && <span style={{ color: statusInk.warn, fontWeight: 500 }}> · {pendingLeave} pending</span>}
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {leaveRequests.length > 0 && (
                  <select style={{ ...inp, width: "auto" }} value={leaveFilter} onChange={(e) => setLeaveFilter(e.target.value)}>
                    <option value="">All statuses</option>
                    <option value="pending">Pending</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                )}
                <button style={leaveBalance.length === 0 ? { ...btn, opacity: 0.5 } : btnPrimary} disabled={leaveBalance.length === 0} onClick={() => setShowLeaveForm((s) => !s)}>
                  {showLeaveForm ? "Cancel" : "+ Request leave"}
                </button>
              </div>
            </div>

            {showLeaveForm && (
              <div style={{
                display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 20,
                alignItems: "flex-start", padding: "12px 0", borderBottom: `1px solid ${c.line}`, marginBottom: 10,
              }}>
                {/* Pick the dates by dragging on the calendar (the ADP
                    gesture), or just type them -- dragging alone was hard to
                    use both on touch (no hover events) and on a trackpad. */}
                <LeaveRangePicker
                  from={leaveDraft.date_from || null}
                  to={leaveDraft.date_to || null}
                  context={leaveDayContext}
                  onChange={(f, t) => setLeaveDraft({ ...leaveDraft, date_from: f ?? "", date_to: t ?? "" })}
                />

                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div>
                    <label style={lbl}>Leave type</label>
                    <select style={inp} value={leaveDraft.leave_type_id} onChange={(e) => setLeaveDraft({ ...leaveDraft, leave_type_id: e.target.value })}>
                      <option value="">— select —</option>
                      {leaveBalance.map((lb) => (
                        <option key={lb.leave_type_id} value={lb.leave_type_id}>
                          {lb.name} ({lb.balance} left{lb.period === "month" ? " this month" : ""}{lb.monthly_limit && lb.period !== "month" ? `, max ${lb.monthly_limit}/month` : ""}{typeNotes.active && lb.rule && (lb.pay_source === "type" || lb.category === "unpaid")
                            ? ` · ${leavePayLabel(lb.rule, lb.category, typeNotes.typeLabel).short ?? "paid"}`
                            : lb.paid_days_per_month !== null && lb.paid_days_per_month !== undefined ? `, ${lb.paid_days_per_month} paid/month` : ""})
                        </option>
                      ))}
                    </select>
                  </div>
                  {typeNotes.active && (() => {
                    const lb = leaveBalance.find((x) => x.leave_type_id === leaveDraft.leave_type_id);
                    return lb?.rule?.unpaid ? (
                      <div role="status" style={{ fontSize: 12.5, color: statusInk.warn }}>This leave will be unpaid. It is recorded only once your supervisor approves it.</div>
                    ) : null;
                  })()}
                  {/* Half-day only makes sense for a single-day request. */}
                  {leaveDraft.date_from && leaveDraft.date_from === leaveDraft.date_to && (
                    <div>
                      <label style={lbl}>Half-day</label>
                      <select style={inp} value={leaveDraft.half_day ? "yes" : "no"} onChange={(e) => setLeaveDraft({ ...leaveDraft, half_day: e.target.value === "yes" })}>
                        <option value="no">No — full day</option><option value="yes">Yes — half day</option>
                      </select>
                    </div>
                  )}
                  <div>
                    <label style={lbl}>Reason</label>
                    <input style={inp} value={leaveDraft.reason_text} onChange={(e) => setLeaveDraft({ ...leaveDraft, reason_text: e.target.value })} placeholder="e.g. Family function" />
                  </div>
                  <button
                    style={{ ...btnPrimary, opacity: !leaveDraft.date_from ? 0.6 : 1 }}
                    disabled={busy || !leaveDraft.date_from}
                    onClick={submitLeaveRequest}
                  >
                    {leaveDraft.date_from ? "Submit request" : "Pick dates first"}
                  </button>
                </div>
              </div>
            )}

            {visibleLeaveRequests.length === 0 && !showLeaveForm && (
              <div style={{ fontSize: 12, color: c.hint }}>{leaveFilter ? `No ${leaveFilter} requests.` : "No leave requests yet."}</div>
            )}
            {visibleLeaveRequests.map((r) => (
              <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: `1px solid ${c.line}`, fontSize: 12.5, gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <span style={{ color: c.ink, fontWeight: 600 }}>{r.wfm_leave_types?.name ?? "Leave"}</span>
                  <span style={{ color: c.muted, marginLeft: 8 }}>
                    {fmtDate(r.date_from)}{r.date_to !== r.date_from && ` – ${fmtDate(r.date_to)}`}{r.half_day && " (half-day)"}
                  </span>
                  <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>{r.reason_text}</div>
                  {r.supervisor_remark && <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>Supervisor: {r.supervisor_remark}</div>}
                </div>
                <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
                  {typeNotes.active && leaveBalance.find((x) => x.leave_type_id === r.leave_type_id)?.rule?.unpaid && <Pill label="Unpaid" tone="amber" />}
                  <Pill label={r.status} tone={STATUS_TONE[r.status]} />
                </span>
              </div>
            ))}
            <ShowOlder shown={meOlder} onShow={() => setMeOlder(true)} />
          </section>

          {/* OT / WFH advance requests. */}
          <section style={{ ...cardStyle, marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: c.ink }}>
                Overtime / Work from home
                {pendingAdvance > 0 && <span style={{ color: statusInk.warn, fontWeight: 500 }}> · {pendingAdvance} pending</span>}
              </div>
              <button style={btn} onClick={() => setShowAdvanceForm(true)}>+ OT / WFH</button>
            </div>

            {showAdvanceForm && (
              <div
                onClick={() => setShowAdvanceForm(false)}
                style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  role="dialog" aria-modal="true"
                  style={{ background: c.panel, borderRadius: 12, width: 440, maxWidth: "100%", maxHeight: "88vh", overflowY: "auto", boxShadow: "0 20px 60px rgba(0,0,0,.35)", padding: 20 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <div style={{ fontSize: 15, fontWeight: 700, color: c.ink }}>Request OT or work from home</div>
                    <button style={{ border: "none", background: "none", color: c.hint, fontSize: 20, cursor: "pointer", lineHeight: 1 }} onClick={() => setShowAdvanceForm(false)} aria-label="Close">×</button>
                  </div>
                  <div style={{ fontSize: 12, color: c.muted, marginBottom: 14 }}>
                    {advanceDraft.kind === "wfh"
                      ? "Your supervisor must approve this before you can punch work-from-home on these dates."
                      : "Advance notice only — your supervisor still approves the actual overtime after you punch it."}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div>
                      <label style={lbl}>Type</label>
                      <select style={inp} value={advanceDraft.kind} onChange={(e) => setAdvanceDraft({ ...advanceDraft, kind: e.target.value as AdvanceRequestKind })}>
                        <option value="wfh">Work from home</option>
                        <option value="ot">Overtime (advance notice)</option>
                      </select>
                    </div>
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                      <div style={{ flex: "1 1 130px" }}>
                        <label style={lbl}>From</label>
                        <input
                          style={inp} type="date" value={advanceDraft.date_from}
                          onChange={(e) => setAdvanceDraft({ ...advanceDraft, date_from: e.target.value, date_to: advanceDraft.date_to < e.target.value ? e.target.value : advanceDraft.date_to })}
                        />
                      </div>
                      <div style={{ flex: "1 1 130px" }}>
                        <label style={lbl}>To</label>
                        <input style={inp} type="date" min={advanceDraft.date_from} value={advanceDraft.date_to} onChange={(e) => setAdvanceDraft({ ...advanceDraft, date_to: e.target.value })} />
                      </div>
                    </div>
                    <div>
                      <label style={lbl}>Reason</label>
                      <input
                        style={inp} value={advanceDraft.reason_text}
                        onChange={(e) => setAdvanceDraft({ ...advanceDraft, reason_text: e.target.value })}
                        placeholder={advanceDraft.kind === "wfh" ? "e.g. Internet installation at home" : "e.g. Month-end close"}
                      />
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                      <button style={btn} disabled={busy} onClick={() => setShowAdvanceForm(false)}>Cancel</button>
                      <button style={btnPrimary} disabled={busy} onClick={submitAdvanceRequest}>Submit</button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {advanceRequests.length === 0 && <div style={{ fontSize: 12, color: c.hint }}>No requests yet.</div>}
            {advanceRequests.map((r) => (
              <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: `1px solid ${c.line}`, fontSize: 12.5, gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <span style={{ color: c.ink, fontWeight: 600 }}>{r.kind === "wfh" ? "Work from home" : "Overtime"}</span>
                  <span style={{ color: c.muted, marginLeft: 8 }}>{fmtDate(r.date_from)}{r.date_to !== r.date_from && ` – ${fmtDate(r.date_to)}`}</span>
                  <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>{r.reason_text}</div>
                  {r.supervisor_remark && <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>Supervisor: {r.supervisor_remark}</div>}
                </div>
                <Pill label={r.status} tone={STATUS_TONE[r.status]} />
              </div>
            ))}
            <ShowOlder shown={meOlder} onShow={() => setMeOlder(true)} />
          </section>

          {/* Clarifications: per-event threads (a punch, a correction, an OT
              session, or a plain question), all listed in one place instead
              of scattered across the pages those events live on. */}
          <section style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: c.ink }}>
                Clarifications
                {openClarifications > 0 && <span style={{ color: statusInk.warn, fontWeight: 500 }}> · {openClarifications} open</span>}
              </div>
              <button style={btn} onClick={() => setShowClarificationForm(true)}>+ Ask a question</button>
            </div>

            {showClarificationForm && (
              <div
                onClick={() => setShowClarificationForm(false)}
                style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  role="dialog" aria-modal="true"
                  style={{ background: c.panel, borderRadius: 12, width: 460, maxWidth: "100%", maxHeight: "88vh", overflowY: "auto", boxShadow: "0 20px 60px rgba(0,0,0,.35)", padding: 20 }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <div style={{ fontSize: 15, fontWeight: 700, color: c.ink }}>Ask a question</div>
                    <button style={{ border: "none", background: "none", color: c.hint, fontSize: 20, cursor: "pointer", lineHeight: 1 }} onClick={() => setShowClarificationForm(false)} aria-label="Close">×</button>
                  </div>
                  <div style={{ fontSize: 12, color: c.muted, marginBottom: 14 }}>Goes straight to your supervisor.</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div>
                      <label style={lbl}>What&apos;s this about?</label>
                      <select
                        style={inp} value={clarificationDraft.anchor_type}
                        onChange={(e) => {
                          const v = e.target.value as ClarificationAnchorType;
                          setClarificationDraft({ ...clarificationDraft, anchor_type: v, target_id: "" });
                          if (v === "ot_session") void loadOwnOtSessions();
                        }}
                      >
                        <option value="general">Something else</option>
                        <option value="punch">A punch today</option>
                        <option value="correction">A correction I filed</option>
                        <option value="ot_session">An OT session</option>
                      </select>
                    </div>
                    {clarificationDraft.anchor_type === "punch" && (
                      <div>
                        <label style={lbl}>Which punch</label>
                        <select style={inp} value={clarificationDraft.target_id} onChange={(e) => setClarificationDraft({ ...clarificationDraft, target_id: e.target.value })}>
                          <option value="">Choose…</option>
                          {me.today.map((ev) => <option key={ev.id} value={ev.id}>{KIND_LABEL[ev.kind]} — {fmtTime(ev.ts)}</option>)}
                        </select>
                      </div>
                    )}
                    {clarificationDraft.anchor_type === "correction" && (
                      <div>
                        <label style={lbl}>Which correction</label>
                        <select style={inp} value={clarificationDraft.target_id} onChange={(e) => setClarificationDraft({ ...clarificationDraft, target_id: e.target.value })}>
                          <option value="">Choose…</option>
                          {corrections.map((cr) => <option key={cr.id} value={cr.id}>{fmtDate(cr.target_date)} — {ISSUE_LABEL[cr.requested_change.issue] ?? cr.requested_change.issue}</option>)}
                        </select>
                      </div>
                    )}
                    {clarificationDraft.anchor_type === "ot_session" && (
                      <div>
                        <label style={lbl}>Which OT session</label>
                        <select style={inp} value={clarificationDraft.target_id} onChange={(e) => setClarificationDraft({ ...clarificationDraft, target_id: e.target.value })}>
                          <option value="">Choose…</option>
                          {ownOtSessions.map((ot) => <option key={ot.id} value={ot.id}>{ot.ot_date} — {Math.round(ot.minutes / 6) / 10}h</option>)}
                        </select>
                      </div>
                    )}
                    <div>
                      <label style={lbl}>Subject (optional)</label>
                      <input style={inp} value={clarificationDraft.subject} onChange={(e) => setClarificationDraft({ ...clarificationDraft, subject: e.target.value })} placeholder="Short summary" />
                    </div>
                    <div>
                      <label style={lbl}>Your question</label>
                      <textarea
                        style={{ ...inp, resize: "vertical" }} rows={3} value={clarificationDraft.body}
                        onChange={(e) => setClarificationDraft({ ...clarificationDraft, body: e.target.value })}
                      />
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                      <button style={btn} disabled={busy} onClick={() => setShowClarificationForm(false)}>Cancel</button>
                      <button style={btnPrimary} disabled={busy} onClick={submitClarification}>Send</button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {clarificationThreads.length === 0 && <div style={{ fontSize: 12, color: c.hint }}>No conversations yet.</div>}
            {clarificationThreads.map((t) => {
              const open = expandedThreadId === t.id;
              return (
                <div key={t.id} style={{ borderBottom: `1px solid ${c.line}` }}>
                  <button
                    onClick={() => toggleThread(t.id)}
                    style={{ display: "flex", width: "100%", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "9px 0", background: "transparent", border: "none", cursor: "pointer", textAlign: "left" }}
                  >
                    <span style={{ minWidth: 0 }}>
                      <span style={{ fontSize: 13, fontWeight: 600, color: c.ink }}>{t.subject}</span>
                      <span style={{ fontSize: 11, color: c.hint, marginLeft: 8 }}>
                        {new Date(t.updated_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </span>
                    <Pill label={t.status} tone={t.status === "open" ? "amber" : "green"} />
                  </button>
                  {open && (
                    <div style={{ paddingBottom: 14 }}>
                      {expandedLoading ? (
                        <div style={{ fontSize: 12, color: c.hint }}>Loading…</div>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
                          {expandedMessages.map((m) => (
                            <div
                              key={m.id}
                              style={{
                                alignSelf: m.sender_role === "supervisor" ? "flex-start" : "flex-end",
                                maxWidth: "85%",
                                background: m.sender_role === "supervisor" ? c.panel2 : "var(--tenant-accent, #378ADD)",
                                color: m.sender_role === "supervisor" ? c.ink : "#fff",
                                borderRadius: 10, padding: "7px 11px", fontSize: 12.5,
                              }}
                            >
                              <div>{m.body}</div>
                              <div style={{ fontSize: 10, opacity: 0.75, marginTop: 3 }}>
                                {m.sender_role === "supervisor" ? "Supervisor" : "You"} · {new Date(m.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      <div style={{ display: "flex", gap: 8 }}>
                        <input style={{ ...inp, flex: 1 }} value={replyText} onChange={(e) => setReplyText(e.target.value)} placeholder="Reply…" />
                        <button style={btn} disabled={busy || !replyText.trim()} onClick={() => submitReply(t.id)}>Send</button>
                      </div>
                      <div style={{ marginTop: 8 }}>
                        <button style={{ ...btn, fontSize: 11.5 }} disabled={busy} onClick={() => submitReply(t.id, t.status === "open")}>
                          {t.status === "open" ? "Mark resolved" : "Reopen"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            <ShowOlder shown={meOlder} onShow={() => setMeOlder(true)} />
          </section>
        </>
      )}

      {tab === "calendar" && (
        <div style={{ ...grid(340), alignItems: "flex-start" }}>
          <section style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "10px 12px", borderBottom: `1px solid ${c.line}` }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: c.ink }}>My shifts</div>
              <div style={{ fontSize: 11, color: c.hint, marginTop: 2 }}>Next {me.upcoming.length} days · set by your supervisor</div>
            </div>
            <div style={{ maxHeight: 460, overflowY: "auto" }}>
              {me.upcoming.map((u) => {
                const isToday = u.date === todayKey();
                return (
                  <div
                    key={u.date}
                    style={{
                      display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10,
                      padding: "9px 12px", borderBottom: `1px solid ${c.line}`,
                      borderLeft: `3px solid ${u.is_day_off ? statusInk.bad : isToday ? "var(--tenant-accent, #378ADD)" : "transparent"}`,
                      background: isToday ? "var(--panel2)" : "transparent",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: c.ink, whiteSpace: "nowrap" }}>
                        {new Date(u.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" })}
                      </span>
                      {isToday && <Pill label="Today" tone="green" />}
                    </div>
                    <div style={{ fontSize: 12.5, textAlign: "right", whiteSpace: "nowrap" }}>
                      {u.is_day_off ? (
                        <Pill label="Day off" tone="red" />
                      ) : u.shift_name ? (
                        <>
                          <span style={{ color: c.ink, fontWeight: 600 }}>{u.shift_name}</span>
                          <span style={{ color: c.muted, marginLeft: 6 }}>{u.start_time?.slice(0, 5)}–{u.end_time?.slice(0, 5)}</span>
                          {u.is_night_shift && <span style={{ marginLeft: 6 }}><Pill label="Night" tone="purple" /></span>}
                        </>
                      ) : (
                        <span style={{ color: c.hint }}>No shift assigned</span>
                      )}
                    </div>
                  </div>
                );
              })}
              {me.upcoming.length === 0 && (
                <div style={{ padding: 14, fontSize: 12, color: c.hint }}>No shift assigned yet — ask your supervisor.</div>
              )}
            </div>
          </section>

          <section style={{ ...cardStyle, padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "10px 12px", borderBottom: `1px solid ${c.line}`, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: c.ink }}>Company holidays</div>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input style={{ ...inp, width: 150 }} placeholder="Search holiday…" value={holidayQuery} onChange={(e) => setHolidayQuery(e.target.value)} />
                <select style={{ ...inp, width: "auto" }} value={holidayFilter} onChange={(e) => setHolidayFilter(e.target.value as "upcoming" | "all")}>
                  <option value="upcoming">Upcoming only</option>
                  <option value="all">Whole year</option>
                </select>
              </div>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="data-table" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th style={th}>Date</th><th style={th}>Holiday</th><th style={th}>Applies to</th><th style={th}></th></tr></thead>
                <tbody>
                  {visibleHolidays.map((h) => {
                    const past = h.date < todayKey();
                    return (
                      <tr key={h.id} style={{ opacity: past ? 0.5 : 1 }}>
                        <td style={{ ...td, color: c.ink, fontWeight: 600 }}>{new Date(h.date + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</td>
                        <td style={td}>{h.name}</td>
                        <td style={{ ...td, color: c.muted }}>{h.applies_to === "all" ? "Everyone" : (h.applies_to_label ?? h.applies_to)}</td>
                        <td style={td}>{h.date === todayKey() ? <Pill label="Today" tone="green" /> : past ? <span style={{ color: c.hint, fontSize: 11 }}>past</span> : <span style={{ color: c.hint, fontSize: 11 }}>upcoming</span>}</td>
                      </tr>
                    );
                  })}
                  {visibleHolidays.length === 0 && <tr><td style={{ ...td, color: c.hint }} colSpan={4}>{holidays.length === 0 ? "No holidays configured." : "No holidays match."}</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

    </>
  );
}
