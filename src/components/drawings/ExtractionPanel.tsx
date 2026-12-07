"use client";

import { useCallback, useEffect, useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import EmptyState from "@/components/ui/EmptyState";
import StatTile from "@/components/ui/StatTile";
import StatusPill from "@/components/ui/StatusPill";
import { Input, Select } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";
import { CAD_TIPS, type CadTipKey } from "@/lib/cad/tips";
import { EXTRACT_GROUPS, GROUP_LABEL, type ExtractGroup, type Confidence } from "@/lib/cad/types";
import { EXPORT_INSTRUCTION, cadKindOfName } from "@/lib/cad/sniff";
import type { ExtractionAnswer, ItemView } from "@/lib/cad/view";
import { STATUS_LABEL } from "@/lib/drawings/types";
import { call } from "./api";
import { fmtBytes, fmtDate, type RevisionView } from "./view";
import s from "./Extraction.module.css";

// The Extraction tab, view "Everything read" (docs/design/pcbs-cad-extraction.md section 4). The other two views of the design (Review, Send)
// are not shown until their slices exist. The headline says what file was read, how much of it, and what was not; the groups below list every
// row with its source and confidence, searchable, paged, and they remember which of them are open.

const PAGE = 50;
const OPEN_KEY = "bpm.cad.open";
const TONE: Record<Confidence, "green" | "amber" | "red"> = { high: "green", medium: "amber", low: "red" };
const TIP_OF: Partial<Record<ExtractGroup, CadTipKey>> = {
  sheet: "sheets", title: "title", layer: "layers", block: "blocks", attribute: "attributes", text: "text", dimension: "dimensions", table: "tables", xref: "xrefs", geometry: "geometry", not_read: "notRead",
};
type GroupData = { items: ItemView[]; total: number; loading: boolean };

function sourceLine(it: ItemView): string {
  const x = it.source;
  return [x.handle ? `handle ${x.handle}` : null, x.layer ? `layer ${x.layer}` : null, x.layout ? `sheet ${x.layout}` : null, x.block ? `block ${x.block}` : null].filter(Boolean).join(", ");
}

export default function ExtractionPanel({ drawingId, revisions }: { drawingId: string; revisions: RevisionView[] }) {
  const feel = useFeel();
  const candidates = [...revisions].filter((r) => cadKindOfName(r.file_name)).sort((a, b) => b.rev_no - a.rev_no);
  const initial = candidates.find((r) => r.status === "released") ?? candidates[0];
  const [revId, setRevId] = useState(initial?.id ?? "");
  const rev = candidates.find((r) => r.id === revId) ?? initial;
  const [answer, setAnswer] = useState<ExtractionAnswer | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [data, setData] = useState<Record<string, GroupData>>({});
  const base = `/api/drawings/${drawingId}/revisions/${revId}/extraction`;

  useEffect(() => { try { setOpen(JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}")); } catch { /* a stored value that is not JSON is ignored */ } }, []);
  const toggle = (g: string, force?: boolean) => setOpen((o) => { const next = { ...o, [g]: force ?? !o[g] }; try { localStorage.setItem(OPEN_KEY, JSON.stringify(next)); } catch { /* storage may be unavailable */ } return next; });

  const loadSummary = useCallback(async (search: string) => {
    if (!revId) return;
    const r = await call<ExtractionAnswer>(`${base}${search ? `?q=${encodeURIComponent(search)}` : ""}`, "GET");
    if (!r.ok) { setError(r.error); return; }
    setError(""); setAnswer(r.data); setData({});
  }, [base, revId]);

  useEffect(() => {
    const t = setTimeout(() => { void loadSummary(q.trim()); }, q.trim() ? 300 : 0);
    return () => clearTimeout(t);
  }, [q, loadSummary]);

  const loadGroup = useCallback(async (g: string, offset: number) => {
    setData((d) => ({ ...d, [g]: { items: offset ? d[g]?.items ?? [] : [], total: d[g]?.total ?? 0, loading: true } }));
    const r = await call<ExtractionAnswer>(`${base}?group=${g}&offset=${offset}&limit=${PAGE}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`, "GET");
    if (!r.ok) { setData((d) => ({ ...d, [g]: { items: d[g]?.items ?? [], total: d[g]?.total ?? 0, loading: false } })); return; }
    setData((d) => ({ ...d, [g]: { items: [...(offset ? d[g]?.items ?? [] : []), ...(r.data.items ?? [])], total: r.data.total ?? 0, loading: false } }));
  }, [base, q]);

  // Open groups load their first page (again after a new summary or a new search).
  useEffect(() => {
    if (!answer?.extraction) return;
    for (const g of EXTRACT_GROUPS) if (open[g] && !data[g]) void loadGroup(g, 0);
  }, [open, data, answer, loadGroup]);

  async function run(force: boolean) {
    setBusy(true); setError("");
    const r = await call<{ unchanged: boolean }>(base, "POST", force ? { force: true } : {});
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    feel.toast({ text: r.data.unchanged ? "Same file, nothing changed" : "The file was read", tone: "success" });
    await loadSummary(q.trim());
  }

  if (!rev) return <EmptyState title="No CAD file yet" text="Attach a DXF to a revision to read it here. DWG and Revit files are kept as they are." />;
  const select = (
    <div className={s.toolbar}>
      <label className="bpm-t-label" htmlFor="cad-rev">Revision</label>
      <Select id="cad-rev" value={revId} onChange={(e) => { setRevId(e.target.value); setQ(""); setAnswer(null); setData({}); }} style={{ maxWidth: 260 }} data-guide="drawings.extraction_revision">
        {candidates.map((r) => <option key={r.id} value={r.id}>{r.rev_label} ({STATUS_LABEL[r.status]}) {r.file_name}</option>)}
      </Select>
      <InfoTip label="Extraction">{CAD_TIPS.tab}</InfoTip>
    </div>
  );

  const kind = cadKindOfName(rev.file_name);
  if (kind && kind !== "dxf") {
    return (
      <div style={{ display: "grid", gap: 12 }}>
        {select}
        <EmptyState title={`${rev.file_name} is a ${kind.toUpperCase()} file`} text={EXPORT_INSTRUCTION} />
      </div>
    );
  }
  if (!answer) return <div style={{ display: "grid", gap: 12 }}>{select}{error ? <div role="alert" className={s.alert}>{error}</div> : <div className={s.quiet}>Loading</div>}</div>;
  if (!answer.available) return <div style={{ display: "grid", gap: 12 }}>{select}<EmptyState title="Extraction not available yet" text="A database update is needed first. Ask your administrator to apply migration 0268." /></div>;

  const ex = answer.extraction;
  const capMb = Math.round(answer.file.cap / 1024 / 1024);
  if (!ex) {
    return (
      <div style={{ display: "grid", gap: 12 }}>
        {select}
        <Card title="Read this file" info={CAD_TIPS.reader} padding={14}>
          <div className={s.toolbar}>
            <span>{rev.file_name} <span className={s.quiet}>{fmtBytes(answer.file.size)}</span></span>
            {answer.canRun && <Button size="sm" variant="primary" loading={busy} disabled={answer.file.tooLarge} onClick={() => run(false)} data-guide="drawings.extraction_read">Read the file</Button>}
            <span className={s.quiet}>Up to {capMb} MB</span><InfoTip label="File size">{CAD_TIPS.size}</InfoTip>
          </div>
          {answer.file.tooLarge && <div role="alert" className={s.alert} style={{ marginTop: 10 }}>This file is larger than {capMb} MB, so it is kept as it is and not read here.</div>}
          {!answer.canRun && <div className={s.quiet} style={{ marginTop: 8 }}>You can view drawings but not read files.</div>}
          {error && <div role="alert" className={s.alert} style={{ marginTop: 10 }}>{error}</div>}
        </Card>
      </div>
    );
  }

  const cov = ex.coverage;
  const total = cov.total ?? 0;
  const read = (cov.read ?? 0) + (cov.counted ?? 0);
  const notRead = cov.notRead ?? 0;
  const units = ex.header.units;
  const counts = answer.counts ?? {};
  const failed = ex.status === "unreadable" || ex.status === "unsupported";

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {select}
      {error && <div role="alert" className={s.alert}>{error}</div>}
      <div className={s.strip} data-guide="drawings.extraction_headline">
        <StatTile label="File" value={ex.file_name ?? rev.file_name ?? ""} sub={`${ex.header.versionName ?? "DXF"}, ${fmtBytes(ex.file_size)}, reader ${ex.reader_version}`} info={CAD_TIPS.reader} />
        {!failed && <StatTile label="Coverage" value={`${read} of ${total}`} sub={`entities read${cov.counted ? `, ${cov.counted} counted only` : ""}`} info={CAD_TIPS.coverage} tone={notRead === 0 ? "good" : "neutral"} />}
        {!failed && (
          <StatTile label="Not read" value={notRead} tone={notRead > 0 ? "warn" : "good"} info={CAD_TIPS.notRead}
            sub={<Button size="sm" variant="quiet" onClick={() => { toggle("not_read", true); setTimeout(() => document.getElementById("cad-group-not_read")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }} data-guide="drawings.extraction_not_read">Show the list</Button>} />
        )}
        {!failed && units && <StatTile label="Units" value={units.name ?? ""} sub={units.assumed ? "not stated in the file" : "stated in the file"} info={CAD_TIPS.units} tone={units.assumed ? "warn" : "neutral"} />}
      </div>

      {failed && <div role="alert" className={s.alert}>{ex.message}</div>}
      {ex.status === "partial" && <div role="alert" className={s.warn}>The file ends early, so only the part before that point was read.</div>}
      {ex.warnings.length > 0 && !failed && (
        <div className={s.warn}>
          <ul>{ex.warnings.slice(0, 5).map((w, i) => <li key={i}>{w}</li>)}{ex.warnings.length > 5 && <li>and {ex.warnings.length - 5} more</li>}</ul>
        </div>
      )}

      <div className={s.toolbar}>
        <div className={s.grow}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names, values, layers, handles" aria-label="Search the extraction" data-guide="drawings.extraction_search" />
        </div>
        <InfoTip label="Search">{CAD_TIPS.search}</InfoTip>
        {answer.canRun && <Button size="sm" loading={busy} onClick={() => run(true)} data-guide="drawings.extraction_again">Read again</Button>}
        <InfoTip label="Read again">{CAD_TIPS.readAgain}</InfoTip>
        <span className={s.quiet}>Read {fmtDate(ex.updated_at)}</span>
        <span className="bpm-t-label">Source <InfoTip label="Source">{CAD_TIPS.source}</InfoTip></span>
        <span className="bpm-t-label">Confidence <InfoTip label="Confidence">{CAD_TIPS.confidence}</InfoTip></span>
      </div>

      {!failed && (
        <div className={s.groups}>
          {EXTRACT_GROUPS.map((g) => {
            const n = counts[g] ?? 0;
            if (!q.trim() && n === 0) return null;
            const d = data[g];
            const isOpen = !!open[g];
            const tip = TIP_OF[g];
            return (
              <section key={g} className={s.group} id={`cad-group-${g}`}>
                <div className={s.groupHead}>
                  <button type="button" className={s.toggle} aria-expanded={isOpen} aria-controls={`cad-rows-${g}`} onClick={() => toggle(g)} data-guide={`drawings.extraction_group_${g}`}>
                    <span className={s.chev} aria-hidden="true">&#9656;</span>
                    <span>{GROUP_LABEL[g]}</span>
                    <span className={s.count}>{n}</span>
                  </button>
                  {tip && <InfoTip label={GROUP_LABEL[g]}>{CAD_TIPS[tip]}</InfoTip>}
                </div>
                {isOpen && (
                  <div id={`cad-rows-${g}`}>
                    {d && d.items.length > 0 && (
                      <ul className={s.rows}>
                        <li className={`${s.row} ${s.head}`} aria-hidden="true"><span>Name</span><span>Value</span><span>Source</span><span>Confidence</span></li>
                        {d.items.map((it) => (
                          <li key={it.id} className={s.row}>
                            <span className={s.key}>{it.key}</span>
                            <span className={s.val}>{it.text_value || "(empty)"}</span>
                            <span className={`${s.src} ${s.mono}`}>{sourceLine(it) || "-"}</span>
                            <span title={it.confidence_reason}><StatusPill label={it.confidence} tone={TONE[it.confidence]} /><span className="bpm-sr-only"> {it.confidence_reason}</span></span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {d && !d.loading && d.items.length === 0 && <div className={s.empty}>Nothing matches.</div>}
                    {(!d || d.loading) && <div className={s.empty}>Loading</div>}
                    {d && d.items.length < d.total && (
                      <div className={s.more}>
                        <Button size="sm" loading={d.loading} onClick={() => loadGroup(g, d.items.length)}>Show {Math.min(PAGE, d.total - d.items.length)} more</Button>
                        <span className={s.quiet}>{d.items.length} of {d.total}</span>
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}
          {Object.values(counts).every((v) => !v) && <EmptyState title={q.trim() ? "Nothing matches" : "No rows were read"} text={q.trim() ? "Try another word, a layer name or a handle." : "The file was read but holds nothing this reader lists."} />}
        </div>
      )}
    </div>
  );
}
