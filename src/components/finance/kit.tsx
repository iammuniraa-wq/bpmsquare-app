"use client";

export { money } from "@/lib/finance/money";
import { c } from "@/lib/theme";
import Button from "@/components/ui/Button";

export { DataList, ErrorLine, Pager, day, send, useLoad, type Col, type Json } from "@/components/logistics/kit";

export const FinPending = () => (
  <div role="alert" style={{ fontSize: 13, color: c.muted, padding: 12 }}>A database update is needed before Finance can be used.</div>
);

export const STATUS_TONE: Record<string, "blue" | "amber" | "green" | "red" | "purple" | "teal"> = {
  draft: "blue", submitted: "amber", posted: "green", rejected: "red", reversed: "purple", open: "green", closed: "amber", locked: "red",
  pending: "amber", failed: "red", done: "green", skipped: "purple", settled: "green", void: "purple", cancelled: "purple",
  matched: "green", mismatch: "red", overridden: "amber", none: "blue",
};
export const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll("_", " ");

/** A row of small filters that lives above a list: from/to dates and free text. */
export function RangeBar({ from, to, onChange, children }: { from: string; to: string; onChange: (from: string, to: string) => void; children?: React.ReactNode }) {
  const input: React.CSSProperties = { height: 34, border: "1px solid var(--line)", borderRadius: 8, padding: "0 8px", background: "var(--panel)", color: "var(--ink)", fontSize: 13 };
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
      <label style={{ fontSize: 12, color: c.hint }}>From <input data-guide="finance.filter.from" type="date" value={from} onChange={(e) => onChange(e.target.value, to)} style={input} /></label>
      <label style={{ fontSize: 12, color: c.hint }}>To <input data-guide="finance.filter.to" type="date" value={to} onChange={(e) => onChange(from, e.target.value)} style={input} /></label>
      {children}
    </div>
  );
}

export const CsvButton = ({ href }: { href: string }) => <Button size="sm" href={href} download data-guide="finance.export.csv">CSV</Button>;

export const today = () => new Date().toISOString().slice(0, 10);
export const monthStart = () => today().slice(0, 8) + "01";

/** One figure of a record header: small label over a large value. */
export const Figure = ({ label: l, value, tone }: { label: string; value: React.ReactNode; tone?: "bad" | "good" }) => (
  <div><div style={{ fontSize: 11.5, color: c.hint }}>{l}</div><div style={{ fontSize: 17, fontWeight: 800, color: tone === "bad" ? "var(--err-ink)" : tone === "good" ? "var(--greenink)" : "var(--ink)" }}>{value}</div></div>
);
