"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { c, statusInk } from "@/lib/theme";
import { cardStyle } from "@/components/Shell";
import Pager from "@/components/Pager";
import InfoTip from "@/components/ui/InfoTip";
import EmployeeAvatar from "@/components/wfm/EmployeeAvatar";
import { useIsMobile } from "@/lib/useIsMobile";
import { extraShortTip, TIMESHEET_TIPS } from "@/lib/wfm/timesheetTips";
import type { TimesheetListRow } from "@/lib/wfm/timesheetModel";
import TimesheetSheet from "./TimesheetSheet";

const PAGE_SIZE = 20;

type ListRow = TimesheetListRow & { photo_v?: number | null };
type ListPayload = {
  rows: ListRow[];
  total: number;
  page: number;
  page_size: number;
  label: string;
  min_minutes: number;
  self_id: string | null;
  filters: { sites: { id: string; name: string }[]; types: { code: string; label: string }[] };
};

const th: React.CSSProperties = { textAlign: "left", color: c.hint, fontWeight: 500, padding: "9px 10px", borderBottom: `1px solid ${c.line}`, fontSize: 11, whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "9px 10px", borderBottom: `1px solid ${c.line}`, fontSize: 12, verticalAlign: "middle", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
const inp: React.CSSProperties = { padding: "8px 11px", fontSize: 13, minHeight: 40, border: `1px solid ${c.line}`, borderRadius: 8, background: c.panel, color: c.ink, outline: "none" };
const btnPrimary: React.CSSProperties = { padding: "9px 16px", fontSize: 12.5, fontWeight: 600, minHeight: 40, borderRadius: 8, border: "none", background: "var(--tenant-accent, #378ADD)", color: "#fff", cursor: "pointer", textDecoration: "none", display: "inline-flex", alignItems: "center" };

const btnSecondary: React.CSSProperties = { ...btnPrimary, border: `1px solid ${c.line}`, background: c.panel, color: c.ink };

const netInk = (n: number) => (n > 0 ? statusInk.good : n < 0 ? statusInk.bad : c.muted);

/** Keeps month and the open person in the URL (?month=&emp=), so a reload or a shared link opens the same sheet. */
function writeParam(key: string, value: string | null) {
  try {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  } catch { /* URL state is a convenience */ }
}

/**
 * Time Summary > Timesheets: the monthly timesheet workbook on screen. The server pages the people (20 at a time)
 * and works out hours for that page only; one person's sheet loads when their row is opened.
 */
export default function TimesheetsView({ month, onMonth }: { month: string; onMonth: (m: string) => void }) {
  const params = useSearchParams();
  const isMobile = useIsMobile();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [siteId, setSiteId] = useState("");
  const [type, setType] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListPayload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(params.get("emp"));

  useEffect(() => { const t = setTimeout(() => setDebounced(query.trim()), 300); return () => clearTimeout(t); }, [query]);
  useEffect(() => { setPage(1); }, [month, debounced, siteId, type]);

  const filterQs = `${debounced ? `&q=${encodeURIComponent(debounced)}` : ""}${siteId ? `&site_id=${encodeURIComponent(siteId)}` : ""}${type ? `&type=${encodeURIComponent(type)}` : ""}`;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const res = await fetch(`/api/wfm/summary/timesheet/list?month=${month}&page=${page}&page_size=${PAGE_SIZE}${filterQs}`);
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) { setError(json.error ?? "Failed to load"); return; }
        setData(json);
      } catch {
        if (!cancelled) setError("Network error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [month, page, filterQs]);

  useEffect(() => { writeParam("month", month); }, [month]);
  const open = useCallback((id: string | null) => { setOpenId(id); writeParam("emp", id); }, []);

  const rows = data?.rows ?? [];
  return (
    <>
      <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
        <input style={inp} type="month" aria-label="Month" value={month} onChange={(e) => e.target.value && onMonth(e.target.value)} />
        <input style={{ ...inp, flex: "1 1 200px", maxWidth: 300 }} placeholder="Search name or code…" aria-label="Search name or code" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select style={inp} aria-label="Site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">All sites</option>
          {(data?.filters.sites ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select style={inp} aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>
          {(data?.filters.types ?? []).map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
        </select>
        {data?.self_id && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <button type="button" style={btnSecondary} onClick={() => open(data.self_id)}>My timesheet</button>
            <InfoTip label="My timesheet">{TIMESHEET_TIPS.myTimesheet}</InfoTip>
          </span>
        )}
        <a style={btnPrimary} href={`/api/wfm/summary/timesheet?month=${month}`}>Download all</a>
        {loading && <span style={{ fontSize: 12, color: c.hint }}>Loading…</span>}
      </div>

      {error && <div style={{ ...cardStyle, marginBottom: 14, color: statusInk.bad, fontSize: 12.5 }}>{error}</div>}

      <section style={{ ...cardStyle, padding: 0, overflowX: "auto" }}>
        {isMobile ? (
          <div>
            {rows.map((r) => (
              <button
                key={r.employee_id}
                type="button"
                onClick={() => open(r.employee_id)}
                style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", minHeight: 56, padding: "10px 12px", background: "none", border: "none", borderBottom: `1px solid ${c.line}`, cursor: "pointer", font: "inherit", textAlign: "left" }}
              >
                <EmployeeAvatar employeeId={r.employee_id} name={r.full_name} photoV={r.photo_v} size={34} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 13, fontWeight: 600, color: c.ink, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.full_name}</span>
                  <span style={{ fontSize: 11.5, color: c.hint }}>
                    {[r.employee_code, r.worked].filter(Boolean).join(" · ")}
                    {r.to_check > 0 && <span style={{ color: statusInk.warn }}> · {r.to_check} to check</span>}
                  </span>
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, color: netInk(r.net_minutes), whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{r.net}</span>
              </button>
            ))}
          </div>
        ) : (
          <table className="data-table" style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>Code</th><th style={th}>Name</th><th style={th}>Type</th><th style={th}>Site</th>
                <th style={th}>Days worked</th><th style={th}>Leave</th><th style={th}>Absent</th><th style={th}>To check</th>
                <th style={th}>Worked hours</th><th style={th}>Extra</th><th style={th}>Short</th>
                <th style={th}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    Net {data && <InfoTip label="Extra / Short">{extraShortTip(data.min_minutes)}</InfoTip>}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.employee_id}
                  tabIndex={0}
                  onClick={() => open(r.employee_id)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(r.employee_id); } }}
                  style={{ cursor: "pointer" }}
                >
                  <td style={{ ...td, fontFamily: "monospace" }}>{r.employee_code || "—"}</td>
                  <td style={{ ...td, fontWeight: 600, color: c.ink }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <EmployeeAvatar employeeId={r.employee_id} name={r.full_name} photoV={r.photo_v} size={26} />
                      {r.full_name}
                    </span>
                  </td>
                  <td style={td}>{r.type_label}</td>
                  <td style={td}>{r.site_name || "—"}</td>
                  <td style={td}>{r.days_worked}</td>
                  <td style={td}>{r.leave || "—"}</td>
                  <td style={{ ...td, color: r.absent > 0 ? statusInk.bad : undefined }}>{r.absent || "—"}</td>
                  <td style={{ ...td, color: r.to_check > 0 ? statusInk.warn : undefined }}>{r.to_check || "—"}</td>
                  <td style={{ ...td, fontWeight: 700, color: c.ink }}>{r.worked}</td>
                  <td style={{ ...td, color: statusInk.good }}>{r.extra}</td>
                  <td style={{ ...td, color: statusInk.bad }}>{r.short}</td>
                  <td style={{ ...td, fontWeight: 700, color: netInk(r.net_minutes) }}>{r.net}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && rows.length === 0 && !loading && (
          <div style={{ padding: "14px 12px", fontSize: 12.5, color: c.hint }}>{filterQs ? "Nobody matches these filters." : "No employees this month."}</div>
        )}
        <div style={{ padding: "0 12px 10px" }}>
          <Pager page={data?.page ?? page} total={data?.total ?? 0} pageSize={PAGE_SIZE} onPage={setPage} />
        </div>
      </section>

      {openId && (
        <TimesheetSheet
          month={month}
          employeeId={openId}
          filterQs={filterQs}
          onClose={() => open(null)}
          onOpen={(id) => open(id)}
          isSelf={openId === data?.self_id && !rows.some((r) => r.employee_id === openId)}
        />
      )}
    </>
  );
}
