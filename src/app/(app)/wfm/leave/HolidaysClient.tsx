"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { c, statusInk } from "@/lib/theme";
import { cardStyle } from "@/components/Shell";
import { parseImportFile, ImportParseError } from "@/lib/import/parse";
import type { ParsedSheet } from "@/lib/import/types";

type Holiday = { id: string; date: string; name: string; applies_to: string; applies_to_label?: string };
type TypeOpt = { code: string; label: string };
type UploadResult = { applied: number; skipped: { row: number; reason: string }[] };

const HOLIDAY_ALIASES: Record<"date" | "name" | "applies_to", string[]> = {
  date: ["date"],
  name: ["name", "holiday", "holiday name"],
  applies_to: ["applies to", "applies_to", "audience"],
};

function colIndex(headers: string[], aliases: string[]): number {
  const norm = headers.map((h) => h.trim().toLowerCase());
  return aliases.reduce((found, a) => (found !== -1 ? found : norm.indexOf(a)), -1);
}

function sheetToHolidayRows(sheet: ParsedSheet): { date: string; name: string; applies_to: string }[] {
  const dateIdx = colIndex(sheet.headers, HOLIDAY_ALIASES.date);
  const nameIdx = colIndex(sheet.headers, HOLIDAY_ALIASES.name);
  if (dateIdx === -1 || nameIdx === -1) {
    throw new Error('The file needs at least "Date" and "Name" columns.');
  }
  const appliesIdx = colIndex(sheet.headers, HOLIDAY_ALIASES.applies_to);
  return sheet.rows.map((cells) => ({
    date: cells[dateIdx] ?? "",
    name: cells[nameIdx] ?? "",
    applies_to: appliesIdx !== -1 ? cells[appliesIdx] ?? "" : "",
  }));
}

function downloadHolidayTemplate() {
  const csv = ["Date,Name,Applies To", "2027-01-26,Republic Day,all"].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "holidays-template.csv";
  a.click();
  URL.revokeObjectURL(url);
}

const lbl: React.CSSProperties = { display: "block", fontSize: 11.5, fontWeight: 600, color: c.muted, textTransform: "uppercase", letterSpacing: 0.4, marginBottom: 5 };
const inp: React.CSSProperties = { width: "100%", padding: "8px 11px", fontSize: 13, border: `1px solid ${c.line}`, borderRadius: 8, background: c.panel, color: c.ink, outline: "none", boxSizing: "border-box" };
const th: React.CSSProperties = { textAlign: "left", color: c.hint, fontWeight: 500, padding: "9px 12px", borderBottom: `1px solid ${c.line}`, fontSize: 11.5, whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "9px 12px", borderBottom: `1px solid ${c.line}`, fontSize: 12.5, verticalAlign: "middle" };
const btn: React.CSSProperties = { padding: "8px 14px", fontSize: 12.5, fontWeight: 600, borderRadius: 8, border: `1px solid ${c.line}`, background: c.panel, color: c.ink, cursor: "pointer" };
const btnPrimary: React.CSSProperties = { ...btn, background: "var(--tenant-accent, #378ADD)", borderColor: "transparent", color: "#fff" };
const fmtDate = (s: string) => new Date(s + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

export default function HolidaysClient({ employmentTypes = [] }: { employmentTypes?: TypeOpt[] }) {
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [query, setQuery] = useState("");
  // One year at a time (the route's ?year=); the calendar otherwise grows by a year's rows every year.
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ date: "", name: "" });
  const [audience, setAudience] = useState<"all" | "types">("all");
  const [pickedTypes, setPickedTypes] = useState<string[]>([]);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/wfm/holidays?year=${year}`);
    if (res.ok) setHolidays(await res.json());
    else setError((await res.json()).error ?? "Failed to load");
  }, [year]);

  useEffect(() => { load(); }, [load]);

  async function addHoliday() {
    if (!form.date || !form.name.trim()) { setError("Date and name are required"); return; }
    if (audience === "types" && pickedTypes.length === 0) { setError("Choose at least one employment type"); return; }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/wfm/holidays", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, applies_to: audience === "types" ? pickedTypes : "all" }),
      });
      const json = await res.json();
      if (!res.ok) { setError(json.error ?? "Request failed"); return; }
      const addedYear = Number(form.date.slice(0, 4));
      setForm({ date: "", name: "" });
      setAudience("all");
      setPickedTypes([]);
      if (addedYear !== year) setYear(addedYear); // the effect loads that year
      else await load();
    } catch {
      setError("Network error");
    } finally {
      setBusy(false);
    }
  }

  async function removeHoliday(id: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/wfm/holidays/${id}`, { method: "DELETE" });
      if (!res.ok) setError((await res.json()).error ?? "Delete failed");
      else await load();
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(file: File) {
    setUploadBusy(true);
    setUploadError("");
    setUploadResult(null);
    try {
      const sheet = await parseImportFile(file);
      const rows = sheetToHolidayRows(sheet);
      if (rows.length === 0) { setUploadError("That file has no data rows."); return; }
      const res = await fetch("/api/wfm/holidays/bulk-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows }),
      });
      const json = await res.json();
      if (!res.ok) { setUploadError(json.error ?? "Upload failed"); return; }
      setUploadResult(json);
      await load();
    } catch (e) {
      setUploadError(e instanceof ImportParseError || e instanceof Error ? e.message : "Could not read that file");
    } finally {
      setUploadBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  const q = query.trim().toLowerCase();
  const visible = holidays.filter((h) => !q || h.name.toLowerCase().includes(q));

  return (
    <>
      {error && <div style={{ ...cardStyle, marginBottom: 14, color: "#ef4444", fontSize: 12.5 }}>{error}</div>}

      <section style={{ ...cardStyle, marginBottom: 14 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: c.ink, marginBottom: 3 }}>Upload a whole year at once</div>
        <div style={{ fontSize: 12, color: c.muted, marginBottom: 10 }}>Columns: Date (YYYY-MM-DD), Name, Applies To (all, or employment type codes such as {employmentTypes.map((t) => t.code).join(", ") || "full_time"}, separated by commas — optional, defaults to everyone).</div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" style={btn} onClick={downloadHolidayTemplate}>Download template</button>
          <input
            ref={fileInputRef} type="file" accept=".xlsx,.xlsm,.csv"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f); }}
            disabled={uploadBusy}
            style={{ fontSize: 12.5 }}
          />
          {uploadBusy && <span style={{ fontSize: 12, color: c.hint }}>Uploading…</span>}
        </div>
        {uploadError && <div style={{ fontSize: 12.5, color: statusInk.bad, marginTop: 8 }}>{uploadError}</div>}
        {uploadResult && (
          <div style={{ fontSize: 12.5, color: c.ink, marginTop: 8 }}>
            Added/updated {uploadResult.applied} holiday(s).
            {uploadResult.skipped.length > 0 && (
              <div style={{ marginTop: 6 }}>
                <div style={{ color: statusInk.warn, fontWeight: 600 }}>{uploadResult.skipped.length} row(s) skipped:</div>
                <ul style={{ margin: "4px 0 0", paddingLeft: 18, color: c.muted }}>
                  {uploadResult.skipped.slice(0, 20).map((s, i) => <li key={i}>Row {s.row}: {s.reason}</li>)}
                </ul>
                {uploadResult.skipped.length > 20 && <div style={{ color: c.hint, marginTop: 4 }}>…and {uploadResult.skipped.length - 20} more.</div>}
              </div>
            )}
          </div>
        )}
      </section>

      <section style={{ ...cardStyle, padding: 0, overflowX: "auto" }}>
        <div style={{ padding: "10px 12px", borderBottom: `1px solid ${c.line}`, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: c.ink }}>Holiday calendar</div>
            <div style={{ fontSize: 12, color: c.muted, marginTop: 3, maxWidth: 620 }}>
              Days nobody is marked late or absent, and which show on every employee&apos;s leave
              calendar. Apply one to everybody, or to a single employment type.
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <select style={{ ...inp, width: "auto" }} aria-label="Year" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[-2, -1, 0, 1, 2].map((d) => { const y = new Date().getFullYear() + d; return <option key={y} value={y}>{y}</option>; })}
            </select>
            <input style={{ ...inp, width: 200 }} placeholder="Search holiday…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
        <table className="data-table" style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Date</th><th style={th}>Name</th><th style={th}>Applies to</th><th style={th}></th></tr></thead>
          <tbody>
            {visible.map((h) => (
              <tr key={h.id}>
                <td style={td}>{fmtDate(h.date)}</td>
                <td style={{ ...td, fontWeight: 600, color: c.ink }}>{h.name}</td>
                <td style={td}>{h.applies_to === "all" ? "Everyone" : (h.applies_to_label ?? employmentTypes.find((t) => t.code === h.applies_to)?.label ?? h.applies_to)}</td>
                <td style={td}><button style={btn} disabled={busy} onClick={() => removeHoliday(h.id)}>Remove</button></td>
              </tr>
            ))}
            {visible.length === 0 && <tr><td style={{ ...td, color: c.hint }} colSpan={4}>No holidays in {year}.</td></tr>}
          </tbody>
        </table>
        <div style={{ padding: 14, borderTop: `1px solid ${c.line}`, background: "var(--panel-2, rgba(127,127,127,0.04))" }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: c.ink, marginBottom: 12 }}>Add a holiday</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12 }}>
            <div><label style={lbl}>Date</label><input style={inp} type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
            <div><label style={lbl}>Name</label><input style={inp} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Independence Day" /></div>
            <div>
              <label style={lbl}>Applies to</label>
              <div role="radiogroup" aria-label="Applies to" style={{ display: "flex", gap: 6 }}>
                <button type="button" role="radio" aria-checked={audience === "all"} style={audience === "all" ? btnPrimary : btn} onClick={() => setAudience("all")}>Everyone</button>
                <button type="button" role="radio" aria-checked={audience === "types"} style={audience === "types" ? btnPrimary : btn} onClick={() => setAudience("types")}>These types</button>
              </div>
              {audience === "types" && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                  {employmentTypes.map((t) => {
                    const on = pickedTypes.includes(t.code);
                    return (
                      <button key={t.code} type="button" aria-pressed={on} style={on ? btnPrimary : btn}
                        onClick={() => setPickedTypes(on ? pickedTypes.filter((x) => x !== t.code) : [...pickedTypes, t.code])}>
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          <button style={{ ...btnPrimary, marginTop: 14 }} disabled={busy} onClick={addHoliday}>Add holiday</button>
        </div>
      </section>
    </>
  );
}
