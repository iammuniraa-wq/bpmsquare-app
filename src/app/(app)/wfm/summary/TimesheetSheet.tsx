"use client";

import { useEffect, useState } from "react";
import { c, pillar, statusInk } from "@/lib/theme";
import SidePanel from "@/components/ui/SidePanel";
import InfoTip from "@/components/ui/InfoTip";
import EmployeeAvatar from "@/components/wfm/EmployeeAvatar";
import { useIsMobile } from "@/lib/useIsMobile";
import { extraShortTip } from "@/lib/wfm/timesheetTips";
import type { TimesheetPersonView } from "@/lib/wfm/timesheetModel";

export type PersonPayload = TimesheetPersonView & {
  label: string;
  min_minutes: number;
  photo_v?: number | null;
  prev_id: string | null;
  next_id: string | null;
};

const th: React.CSSProperties = { textAlign: "center", color: c.hint, fontWeight: 600, padding: "7px 6px", borderBottom: `1px solid ${c.line}`, fontSize: 11, whiteSpace: "nowrap" };
const td: React.CSSProperties = { textAlign: "center", padding: "6px 6px", borderBottom: `1px solid ${c.line}`, fontSize: 12, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };
const btn: React.CSSProperties = { minHeight: 36, minWidth: 36, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, borderRadius: 8, border: `1px solid ${c.line}`, background: c.panel, color: c.ink, cursor: "pointer", textDecoration: "none", display: "inline-flex", alignItems: "center", justifyContent: "center" };

/** The workbook's row colours, as theme tokens: week off and holiday green, absent and leave red, missing yellow. */
function rowTone(status: TimesheetPersonView["days"][number]["status"]): { bg?: string; ink?: string } {
  if (status === "off" || status === "holiday") return { bg: pillar.green.bg };
  if (status === "absent" || status === "leave") return { bg: pillar.red.bg, ink: statusInk.bad };
  if (status === "missing") return { bg: pillar.amber.bg, ink: statusInk.warn };
  return {};
}

const diffInk = (n: number) => (n > 0 ? statusInk.good : n < 0 ? statusInk.bad : c.muted);

/**
 * One person's monthly timesheet in a side panel: the workbook's grid on a PC, one card per day on a phone. Every
 * string comes from timesheetPersonView, the function that fills the Excel cells.
 */
export default function TimesheetSheet({ month, employeeId, filterQs, onClose, onOpen, isSelf = false }: {
  month: string;
  employeeId: string;
  /** The list's filters, so previous / next follow the same order. */
  filterQs: string;
  onClose: () => void;
  onOpen: (id: string) => void;
  isSelf?: boolean;
}) {
  const isMobile = useIsMobile(780);
  const [data, setData] = useState<PersonPayload | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError("");
    (async () => {
      try {
        const res = await fetch(`/api/wfm/summary/timesheet/person?month=${month}&employee_id=${encodeURIComponent(employeeId)}${filterQs}`);
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) { setError(json.error ?? "Could not load"); return; }
        setData(json);
      } catch {
        if (!cancelled) setError("Network error");
      }
    })();
    return () => { cancelled = true; };
  }, [month, employeeId, filterQs]);

  const title = data?.full_name ?? "Timesheet";
  const totals = data ? ([
    ["Total worked", data.totals.worked, c.ink],
    ["Extra", data.totals.extra, statusInk.good],
    ["Short", data.totals.short, statusInk.bad],
    ["Net", data.totals.net, diffInk(data.totals.net_minutes)],
  ] as const) : [];

  return (
    <SidePanel
      wide
      title={title}
      label={`Timesheet: ${title}`}
      subtitle={data ? <>{data.code_line}<br />{data.counts_line}</> : undefined}
      onClose={onClose}
    >
      {error && <div style={{ color: statusInk.bad, fontSize: 12.5 }}>{error}</div>}
      {!data && !error && <div style={{ color: c.hint, fontSize: 12.5 }}>Loading…</div>}
      {data && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <EmployeeAvatar employeeId={data.employee_id} name={data.full_name} photoV={data.photo_v} size={44} />
            <span style={{ fontSize: 12.5, color: c.muted }}>{data.label}</span>
            <span style={{ flex: 1 }} />
            {!isSelf && (
              <>
                <button type="button" style={btn} aria-label="Previous person" disabled={!data.prev_id} onClick={() => data.prev_id && onOpen(data.prev_id)}>‹</button>
                <button type="button" style={btn} aria-label="Next person" disabled={!data.next_id} onClick={() => data.next_id && onOpen(data.next_id)}>›</button>
              </>
            )}
            <a style={btn} href={`/api/wfm/summary/timesheet?month=${month}&employee_id=${encodeURIComponent(data.employee_id)}`}>Download this employee</a>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 8 }}>
            {totals.map(([label, value, ink]) => (
              <div key={label} style={{ border: `1px solid ${c.line}`, borderRadius: 10, padding: "8px 10px" }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase", color: c.hint, display: "flex", alignItems: "center", gap: 4 }}>
                  {label}
                  {label === "Net" && <InfoTip label="Extra / Short">{extraShortTip(data.min_minutes)}</InfoTip>}
                </div>
                <div style={{ fontSize: 15, fontWeight: 700, color: ink, fontVariantNumeric: "tabular-nums" }}>{value}</div>
              </div>
            ))}
          </div>

          {isMobile ? (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {data.days.map((d) => {
                const tone = rowTone(d.status);
                return (
                  <div key={d.date} style={{ padding: "9px 10px", borderBottom: `1px solid ${c.line}`, background: tone.bg }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12.5 }}>
                      <span style={{ fontWeight: 600, color: c.ink, minWidth: 0 }}>
                        {d.weekday.slice(0, 3)} {d.day_label.slice(0, 6)}
                        {d.remark && <span style={{ fontWeight: 500, color: tone.ink ?? c.muted }}> · {d.remark}</span>}
                        {!d.remark && d.status === "off" && <span style={{ fontWeight: 500, color: c.muted }}> · Week off</span>}
                      </span>
                      {d.status === "worked" && (
                        <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                          <strong style={{ color: c.ink }}>{d.worked}</strong>
                          {d.diff_text && <span style={{ color: diffInk(d.diff) }}> {d.diff_text}</span>}
                        </span>
                      )}
                    </div>
                    {d.stretches.length > 0 && (
                      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 12, color: c.muted, marginTop: 3, fontVariantNumeric: "tabular-nums" }}>
                        {d.stretches.map((s, i) => (
                          <span key={i}>{s.in} – {s.out}{s.time && <span style={{ color: c.hint }}> {s.time}</span>}</span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="data-table" style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={th}>Date</th><th style={th}>Day</th><th style={{ ...th, textAlign: "left" }}>Project</th>
                    {Array.from({ length: data.pairs }, (_, p) => (
                      <PairHead key={p} />
                    ))}
                    <th style={th}>Total</th>
                    <th style={th}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        Extra / Short <InfoTip label="Extra / Short">{extraShortTip(data.min_minutes)}</InfoTip>
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.days.map((d) => {
                    const tone = rowTone(d.status);
                    return (
                      <tr key={d.date} style={{ background: tone.bg }}>
                        <td style={td}>{d.day_label}</td>
                        <td style={td}>{d.weekday}</td>
                        <td style={{ ...td, textAlign: "left", color: tone.ink ?? c.ink, whiteSpace: "normal", minWidth: 120 }}>{d.remark}</td>
                        {Array.from({ length: data.pairs }, (_, p) => {
                          const s = d.stretches[p];
                          return [
                            <td key={`i${p}`} style={td}>{s?.in ?? ""}</td>,
                            <td key={`o${p}`} style={td}>{s?.out ?? ""}</td>,
                            <td key={`t${p}`} style={{ ...td, color: c.muted }}>{s?.time ?? ""}</td>,
                          ];
                        })}
                        <td style={{ ...td, fontWeight: 700, color: c.ink }}>{d.worked}</td>
                        <td style={{ ...td, color: diffInk(d.diff) }}>{d.diff_text}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </SidePanel>
  );
}

function PairHead() {
  return (
    <>
      <th style={th}>In</th><th style={th}>Out</th><th style={th}>Time</th>
    </>
  );
}
