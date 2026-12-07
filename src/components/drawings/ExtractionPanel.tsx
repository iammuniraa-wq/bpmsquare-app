"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import EmptyState from "@/components/ui/EmptyState";
import StatusPill from "@/components/ui/StatusPill";
import Tabs from "@/components/ui/Tabs";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { Input } from "@/components/ui/Input";
import { CAD_TIPS, type CadTipKey } from "@/lib/cad/tips";
import { EXTRACT_GROUPS, GROUP_LABEL, type ExtractGroup, type Confidence } from "@/lib/cad/types";
import type { ExtractionAnswer, ItemView } from "@/lib/cad/view";
import { call } from "./api";
import DrawingViewer, { type Focus } from "./DrawingViewer";
import { useUrlParam } from "./useUrlParam";
import { fmtDate } from "./view";
import s from "./Extraction.module.css";

// The Extraction tab (docs/design/pcbs-cad-extraction.md section 4): "Everything read" and "Drawing". The other two views of the design (Review,
// Send) are not shown until their slices exist. The two views share one selection, a DXF handle kept in the address (?h=): a shape picked on the
// drawing selects the rows read from it, and a row's "Show" finds it on the drawing. The headline says what file was read, how much of it, and what was not; the groups below list every
// row with its source and confidence, searchable, paged, and they remember which of them are open.

const PAGE = 50;
const OPEN_KEY = "bpm.cad.open";
const VIEWS = ["read", "drawing"] as const;
const HANDLE_OK = /^[0-9A-Za-z]{1,32}$/;
const TONE: Record<Confidence, "green" | "amber" | "red"> = { high: "green", medium: "amber", low: "red" };
const TIP_OF: Partial<Record<ExtractGroup, CadTipKey>> = {
  sheet: "sheets", title: "title", layer: "layers", block: "blocks", attribute: "attributes", text: "text", dimension: "dimensions", table: "tables", xref: "xrefs", geometry: "geometry", not_read: "notRead",
};
type GroupData = { items: ItemView[]; total: number; loading: boolean };

function sourceLine(it: ItemView): string {
  const x = it.source;
  return [x.handle ? `handle ${x.handle}` : null, x.layer ? `layer ${x.layer}` : null, x.layout ? `sheet ${x.layout}` : null, x.block ? `block ${x.block}` : null].filter(Boolean).join(", ");
}

const sameHandle = (it: ItemView, h: string | null): boolean => !!h && [it.source.handle, it.source.parent].some((x) => x?.toUpperCase() === h.toUpperCase());

function Row({ it, hit, onShow }: { it: ItemView; hit: boolean; onShow: (it: ItemView) => void }) {
  const shown = it.source.handle ?? it.source.parent;
  return (
    <li className={`${s.row}${hit ? ` ${s.hit}` : ""}`} aria-current={hit ? "true" : undefined}>
      <span className={s.key}>{it.key}</span>
      <span className={s.val}>{it.text_value || "(empty)"}</span>
      <span className={`${s.src} ${s.mono}`}>{sourceLine(it) || "-"}</span>
      <span title={it.confidence_reason}><StatusPill label={it.confidence} tone={TONE[it.confidence]} /><span className="bpm-sr-only"> {it.confidence_reason}</span></span>
      <span>{shown && <Button size="sm" variant="quiet" onClick={() => onShow(it)} aria-label={`Show ${it.key} on the drawing`} data-guide="drawings.extraction_show">Show</Button>}</span>
    </li>
  );
}

export default function ExtractionExplorer({ revId, drawingId, reloadKey }: { drawingId: string; revId: string; reloadKey: number }) {
  const [answer, setAnswer] = useState<ExtractionAnswer | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [data, setData] = useState<Record<string, GroupData>>({});
  const base = `/api/drawings/${drawingId}/revisions/${revId}/extraction`;
  const [viewRaw, setView] = useUrlTab(VIEWS, "view");
  const view = viewRaw === "drawing" ? "drawing" : "read";
  const [handle, setHandle] = useUrlParam("h");
  const [focus, setFocus] = useState<Focus | null>(null);
  const [seen, setSeen] = useState(view === "drawing");
  const [selRows, setSelRows] = useState<ItemView[]>([]);
  const selRef = useRef<HTMLDivElement>(null);
  const focusN = useRef(0);
  useEffect(() => { if (view === "drawing") setSeen(true); }, [view]);
  const selected = handle && HANDLE_OK.test(handle) ? handle : null;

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
  }, [q, loadSummary, reloadKey]);

  // The rows read from the selected shape, across every group.
  useEffect(() => {
    if (!selected || !revId) { setSelRows([]); return; }
    let live = true;
    void call<ExtractionAnswer>(`${base}?handle=${encodeURIComponent(selected)}`, "GET").then((r) => { if (live) setSelRows(r.ok ? r.data.items ?? [] : []); });
    return () => { live = false; };
  }, [selected, base, revId, answer?.extraction?.id]);
  useEffect(() => { if (selected && view === "read") selRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" }); }, [selected, selRows.length, view]);

  const showInDrawing = (it: ItemView) => {
    const handles = [it.source.handle, it.source.parent].filter((x): x is string => !!x && HANDLE_OK.test(x));
    if (handles.length === 0) return;
    focusN.current += 1;
    setFocus({ handles, n: focusN.current });
    setView("drawing");
  };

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

  if (!answer) return <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>{error ? <div role="alert" className={s.alert}>{error}</div> : <div className={s.quiet}>Loading</div>}</div>;
  if (!answer.available) return <EmptyState title="Not available yet" text="A database update is needed first. Ask your administrator to apply migration 0268." />;

  const tabs = [{ id: "read", label: "Everything read", guide: "drawings.extraction_view_read" }, { id: "drawing", label: "Drawing", info: <InfoTip label="Drawing">{CAD_TIPS.drawing}</InfoTip>, guide: "drawings.extraction_view_drawing" }];
  const ex = answer.extraction;
  const counts = answer.counts ?? {};
  const failed = ex?.status === "unreadable" || ex?.status === "unsupported";
  if (!ex) return <EmptyState title="Nothing extracted yet" text={answer.canRun ? "Press Extract again to read the file." : "Nothing has been extracted from this file yet."} />;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 12 }}>
      {error && <div role="alert" className={s.alert}>{error}</div>}
      {failed && <div role="alert" className={s.alert}>{ex.message}</div>}
      {ex.status === "partial" && <div role="alert" className={s.warn}>The file ends early, so only the part before that point was read.</div>}
      {ex.warnings.length > 0 && !failed && (
        <div className={s.warn}>
          <ul>{ex.warnings.slice(0, 5).map((w, i) => <li key={i}>{w}</li>)}{ex.warnings.length > 5 && <li>and {ex.warnings.length - 5} more</li>}</ul>
        </div>
      )}

      {!failed && tabs.length > 1 && <Tabs tabs={tabs} value={view} onChange={setView} label="Extraction views" />}

      {!failed && seen && (
        <div role="tabpanel" hidden={view !== "drawing"}>
          <DrawingViewer base={base} fileHash={ex.file_hash} selected={selected} onSelect={setHandle} focus={focus} />
        </div>
      )}

      <div className={s.toolbar} hidden={view !== "read"}>
        <div className={s.grow}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names, values, layers, handles" aria-label="Search the extraction" data-guide="drawings.extraction_search" />
        </div>
        <InfoTip label="Search">{CAD_TIPS.search}</InfoTip>
        <span className={s.quiet}>Read {fmtDate(ex.updated_at)}</span>
        <span className="bpm-t-label">Source <InfoTip label="Source">{CAD_TIPS.source}</InfoTip></span>
        <span className="bpm-t-label">Confidence <InfoTip label="Confidence">{CAD_TIPS.confidence}</InfoTip></span>
      </div>

      {!failed && view === "read" && selected && (
        <div ref={selRef}>
          <Card title={`Selected on the drawing: ${selected}`} info={CAD_TIPS.selection} padding={0}>
            {selRows.length > 0 ? (
              <ul className={s.rows}>
                <li className={`${s.row} ${s.head}`} aria-hidden="true"><span>Name</span><span>Value</span><span>Source</span><span>Confidence</span><span /></li>
                {selRows.map((it) => <Row key={it.id} it={it} hit onShow={showInDrawing} />)}
              </ul>
            ) : <div className={s.empty}>No row was read from this shape.</div>}
            <div className={s.more}><Button size="sm" onClick={() => setHandle(null)} data-guide="drawings.extraction_clear_selection">Clear selection</Button></div>
          </Card>
        </div>
      )}

      {!failed && view === "read" && (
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
                        <li className={`${s.row} ${s.head}`} aria-hidden="true"><span>Name</span><span>Value</span><span>Source</span><span>Confidence</span><span /></li>
                        {d.items.map((it) => <Row key={it.id} it={it} hit={sameHandle(it, selected)} onShow={showInDrawing} />)}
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
