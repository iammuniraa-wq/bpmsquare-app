"use client";

import { useState } from "react";
import { c } from "@/lib/theme";
import InfoTip from "@/components/ui/InfoTip";
import { where2, type LineLanguage } from "@/lib/tender/read/proposal";
import { READ_TIPS } from "@/lib/tender/read/tips";
import type { ReadResult } from "./TenderPackageReader";

const SHOWN = 6;
const qtyText = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 3 });

/**
 * What the reader found, for a person to check before anything is saved: the BOQ lines (each can be left out), which wording names a
 * line, the terms to act on and what the documents do not give. Lists show a few rows plus "show all" (bpmsquarecore 6b).
 */
export default function TenderReadReview({ result, kept, onToggle, language, onLanguage, showTerms = true }: {
  result: ReadResult; kept: ReadonlySet<number>; onToggle: (i: number) => void;
  language: LineLanguage; onLanguage: (l: LineLanguage) => void; showTerms?: boolean;
}) {
  const [allLines, setAllLines] = useState(false);
  const [termsOpen, setTermsOpen] = useState(true);
  const { proposal: p, files } = result;
  const lines = p.boq.lines;
  const read = files.filter((f) => f.status === "read");
  const skipped = files.filter((f) => f.status === "skipped");
  const hasEnglish = lines.some((l) => l.description_en);
  const shownLines = allLines ? lines : lines.slice(0, SHOWN);
  const head = { fontSize: 12, fontWeight: 600, color: c.muted, display: "flex", alignItems: "center", gap: 6, margin: 0 } as const;

  return (
    <div data-guide="tender.read.review" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ fontSize: 12.5, color: c.hint }}>
        Read {read.length} of {files.length} file{files.length === 1 ? "" : "s"} · {lines.length} BOQ line{lines.length === 1 ? "" : "s"} · {p.terms.length} term{p.terms.length === 1 ? "" : "s"}
      </div>
      {skipped.length > 0 && (
        <div role="status" style={{ fontSize: 12, color: "var(--amberink)" }}>
          Not read: {skipped.map((f) => `${f.name} (${f.note})`).join(" · ")}
        </div>
      )}

      <section aria-label="BOQ lines" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, justifyContent: "space-between" }}>
          <h3 style={head}>BOQ lines <InfoTip label="BOQ lines">{READ_TIPS.lines}</InfoTip></h3>
          {hasEnglish && (
            <div role="radiogroup" aria-label="Line names" data-guide="tender.read.language" style={{ display: "inline-flex", border: `1px solid ${c.line}`, borderRadius: 8, overflow: "hidden" }}>
              {(["original", "english"] as const).map((l) => (
                <button key={l} type="button" role="radio" aria-checked={language === l} onClick={() => onLanguage(l)}
                  style={{ minHeight: 36, padding: "0 12px", border: "none", fontSize: 12.5, cursor: "pointer", background: language === l ? c.accentbg : "transparent", color: language === l ? "var(--blueink)" : c.ink }}>
                  {l === "original" ? (p.language === "en" ? "As written" : "Arabic") : "English"}
                </button>
              ))}
              <span style={{ display: "inline-flex", alignItems: "center", padding: "0 6px" }}><InfoTip label="Line names">{READ_TIPS.language}</InfoTip></span>
            </div>
          )}
        </div>
        {lines.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--amberink)" }}>
            No price schedule was found in these documents.{p.boq.note ? ` ${p.boq.note}` : ""} Add the BOQ later from the deal's Bill of quantities tab.
          </div>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            {shownLines.map((l, idx) => {
              const i = idx;
              const name = language === "english" && l.description_en ? l.description_en : l.description;
              const other = language === "english" && l.description_en ? l.description : l.description_en;
              const src = where2(l.file, l.page);
              return (
                <li key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "8px 10px", border: `1px solid ${c.line}`, borderRadius: 8, opacity: kept.has(i) ? 1 : 0.5 }}>
                  <input type="checkbox" checked={kept.has(i)} onChange={() => onToggle(i)} aria-label={`Keep line ${l.item_no ?? i + 1}`} style={{ width: 20, height: 20, marginTop: 2, flexShrink: 0 }} />
                  <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                      {l.item_no && <span style={{ fontSize: 12, color: c.hint }}>{l.item_no}</span>}
                      <span dir="auto" style={{ fontSize: 13, color: c.ink, fontWeight: 500 }}>{name}</span>
                    </div>
                    {other && <span dir="auto" style={{ fontSize: 12, color: c.muted }}>{other}</span>}
                    {l.details && <span style={{ fontSize: 12, color: c.hint }}>{l.details}</span>}
                    {src && <span style={{ fontSize: 11.5, color: c.hint }}>{src}</span>}
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div style={{ fontSize: 13, color: c.ink, fontWeight: 600 }}>{qtyText(l.qty)}</div>
                    <div dir="auto" style={{ fontSize: 12, color: c.hint }}>{l.uom ?? ""}</div>
                  </div>
                </li>
              );
            })}
            {lines.length > SHOWN && (
              <li><button type="button" onClick={() => setAllLines((v) => !v)} style={{ minHeight: 36, background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--blueink)", fontSize: 12.5 }}>
                {allLines ? "Show fewer" : `Show all ${lines.length} lines`}
              </button></li>
            )}
            {p.boq.truncated && <li style={{ fontSize: 12, color: "var(--amberink)" }}>The schedule is longer than {lines.length} lines. Upload its Excel on the Bill of quantities tab for the rest.</li>}
          </ul>
        )}
      </section>

      {showTerms && p.terms.length > 0 && (
        <section aria-label="Terms" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <button type="button" aria-expanded={termsOpen} onClick={() => setTermsOpen((v) => !v)} style={{ ...head, background: "none", border: "none", padding: 0, cursor: "pointer", minHeight: 32 }}>
            <span aria-hidden>{termsOpen ? "▾" : "▸"}</span> Terms to act on ({p.terms.length}) <InfoTip label="Terms">{READ_TIPS.terms}</InfoTip>
          </button>
          {termsOpen && (
            <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(110px, max-content) 1fr", gap: "4px 12px", fontSize: 12.5 }}>
              {p.terms.map((t, i) => (
                <div key={i} style={{ display: "contents" }}>
                  <dt style={{ color: c.muted }}>{t.label}</dt>
                  <dd style={{ margin: 0, color: c.ink }}>{t.value}{where2(t.file, t.page) ? <span style={{ color: c.hint }}> · {where2(t.file, t.page)}</span> : null}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      {showTerms && p.missing.length > 0 && (
        <section aria-label="Not in the documents" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <h3 style={head}>Not in the documents <InfoTip label="Not in the documents">{READ_TIPS.missing}</InfoTip></h3>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--amberink)" }}>
            {p.missing.map((m, i) => <li key={i}>{m}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
