"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboard, type PointerEvent as ReactPointer } from "react";
import InfoTip from "@/components/ui/InfoTip";
import { ROUTES } from "@/lib/constants";
import { PLAN_TIPS } from "@/lib/productionPlan/tips";
import type { DetailField, DetailSource, Opening, PlanItem } from "@/lib/productionPlan/types";
import type { PieceOrder } from "@/lib/productionPlan/orderPlacesServer";
import { api } from "./planApi";
import PieceDrawing, { UnknownPlate } from "./PieceDrawing";
import { lookOf, STATE_LABEL, usePlan, type ItemPatch, type PieceLook } from "./planStore";
import { knownShape } from "./three/shapes";
import { useEngine } from "./three/useEngine";
import QualityPieceChip from "@/components/quality/QualityPieceChip";
import { useTenantFeature } from "@/lib/tenant-context";
import css from "./PiecePanel.module.css";

const mm = (n: number) => Math.round(n).toLocaleString("en");
const SOURCE: Record<DetailSource, string> = { drawing: "from drawing", ai: "read by AI", user: "typed" };
const dayLong = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function Src({ item, field }: { item: PlanItem; field: DetailField }) {
  const s = item.sources[field];
  return s ? <span className={css.src}>{SOURCE[s]}</span> : null;
}

export default function PiecePanel() {
  const { opened } = usePlan();
  return opened ? <Panel key={`${opened.itemId}|${opened.pieceNo ?? ""}|${opened.entryId ?? ""}|${opened.suggestionKey ?? ""}`} /> : null;
}

function Panel() {
  const s = usePlan();
  const { opened, itemById, entryById, mouldById, suggestions, data, act, setUi } = s;
  const { engine, version } = useEngine();
  const item = opened ? itemById.get(opened.itemId) : undefined;
  const quality = useTenantFeature("quality");
  const [tab, setTab] = useState<"3d" | "drawing">("3d");
  const [editing, setEditing] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const view = useRef({ yaw: 0, pit: 0 });
  const drag = useRef<{ x: number; y: number; yaw: number; pit: number } | null>(null);
  const [turned, setTurned] = useState(false);

  const close = useCallback(() => act.open(null), [act]);

  const look = useMemo<PieceLook | null>(() => (item ? lookOf(item) : null), [item]);
  const known = look ? knownShape(look) : null;
  const slab = known?.kind === "slab";
  const show3d = !!engine && !!known && tab === "3d";

  useEffect(() => {
    view.current = { yaw: slab ? 0.45 : -0.5, pit: 0.16 };
  }, [slab, item?.id]);

  // Focus goes in, and comes back to where it was.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    closeBtn.current?.focus();
    return () => { if (back && document.contains(back)) back.focus(); };
  }, []);

  const redraw = useCallback(() => {
    const c = canvas.current;
    if (c && engine && look) engine.drawPiece(c, look, { yaw: view.current.yaw, pit: view.current.pit });
  }, [engine, look]);

  useEffect(() => {
    if (!show3d) return;
    const id = requestAnimationFrame(redraw);
    const el = box.current;
    const ro = el && typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => redraw()) : null;
    if (el && ro) ro.observe(el);
    return () => { cancelAnimationFrame(id); ro?.disconnect(); };
  }, [show3d, redraw, version, look?.key]);

  // The production orders D365 holds for a planned piece, asked for when it is opened.
  const openEntry = !opened ? null : opened.entryId ?? (opened.pieceNo ? data.entries.find((e) => e.element_item_id === opened.itemId && e.piece_no === opened.pieceNo)?.id ?? null : null);
  const [orders, setOrders] = useState<{ entry: string; list: PieceOrder[]; open: boolean } | null>(null);
  useEffect(() => {
    if (!openEntry) return;
    let live = true;
    void api<{ orders: PieceOrder[]; open: boolean }>("GET", `/entries/${openEntry}/orders`).then((r) => { if (live) setOrders({ entry: openEntry, list: r.ok ? r.data.orders : [], open: r.ok && r.data.open }); });
    return () => { live = false; };
  }, [openEntry]);

  if (!opened || !item || !look) return null;

  const entry = opened.entryId ? entryById.get(opened.entryId) : opened.pieceNo ? data.entries.find((e) => e.element_item_id === item.id && e.piece_no === opened.pieceNo) : undefined;
  const sug = opened.suggestionKey ? suggestions.find((x) => x.key === opened.suggestionKey) : undefined;
  const mould = entry ? mouldById.get(entry.mould_id) : sug ? mouldById.get(sug.mould_id) : undefined;
  const letter = opened.pieceNo ? item.states[opened.pieceNo - 1] : undefined;
  const stateName = entry ? STATE_LABEL[entry.status] : sug ? STATE_LABEL.suggested : letter === "c" ? STATE_LABEL.cast : letter === "r" ? STATE_LABEL.released : letter === "p" ? STATE_LABEL.planned : letter === "x" ? STATE_LABEL.repair : STATE_LABEL.none;
  const canEdit = data.canEdit;
  const hollow = item.board === "hollow_core";
  const sh = item.shape;
  const pick = (p: { kind: "entry"; entryId: string } | { kind: "item"; itemId: string }) => { setUi({ pick: p }); close(); act.say("Now tap a free place."); };

  const turn = (dy: number, dp: number) => { view.current = { yaw: view.current.yaw + dy, pit: Math.max(0.03, Math.min(1.1, view.current.pit + dp)) }; setTurned(true); redraw(); };
  const down = (e: ReactPointer<HTMLCanvasElement>) => { drag.current = { x: e.clientX, y: e.clientY, yaw: view.current.yaw, pit: view.current.pit }; e.currentTarget.setPointerCapture(e.pointerId); };
  const moveP = (e: ReactPointer<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    view.current = { yaw: d.yaw - (e.clientX - d.x) * 0.009, pit: Math.max(0.03, Math.min(1.1, d.pit + (e.clientY - d.y) * 0.006)) };
    setTurned(true); redraw();
  };
  const key3d = (e: ReactKeyboard) => {
    const k: Record<string, [number, number]> = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, -0.08], ArrowDown: [0, 0.08] };
    if (k[e.key]) { e.preventDefault(); turn(k[e.key][0], k[e.key][1]); }
  };

  const onKey = (e: ReactKeyboard) => {
    if (e.key === "Escape") { e.stopPropagation(); close(); return; }
    if (e.key !== "Tab" || !panel.current) return;
    const list = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
    if (!list.length) return;
    const first = list[0], last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const title = `${item.sku}${opened.pieceNo && item.pieces > 1 ? ` ${opened.pieceNo} of ${item.pieces}` : ""}`;
  const sizeText = !known ? "Size not known"
    : known.kind === "slab" ? `${mm(known.length * 1000)} mm long, ${mm(known.width * 1000)} wide, ${mm(known.t * 1000)} thick`
      : `${mm(known.w * 1000)} × ${mm(known.h * 1000)}${sh.thickness_mm ? ` × ${mm(sh.thickness_mm)}` : ""} mm`;
  const sizeParts = sizeText.split(/(?<=×|,) /);
  const openText = sh.openings === null ? "Not known" : sh.openings.length ? sh.openings.map((o) => `${mm(o.w)} × ${mm(o.h)}`).join(", ") + " mm" : "None";
  const sizeSrc = (["width_mm", "height_mm", "thickness_mm"] as const).find((f) => item.sources[f]);
  const where = [item.building, item.level ? `level ${item.level}` : null, item.side].filter(Boolean).join(", ");
  const d365 = entry?.erp_state === "created" ? (entry.erp_order_ref ?? "Created") : entry?.erp_state === "failed" ? (entry.erp_error ?? "D365 refused it") : entry?.erp_state === "waiting" ? "Waiting for D365" : null;
  const found = orders && orders.entry === openEntry ? orders.list : [];
  const back = canEdit && !!entry && entry.status === "released" && entry.erp_state !== "created";
  const canTakeOff = canEdit && !!entry && (entry.status === "planned" || entry.status === "repair"), canMove = canTakeOff || back;
  const canRead = canEdit && data.aiReady && !!item.drawing_id;

  return (
    <div className={css.shade} onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }} data-guide="plan.piece">
      <div ref={panel} className={css.pan} role="dialog" aria-modal="true" aria-label={`Piece ${title}`} onKeyDown={onKey}>
        <div className={css.row}>
          <h2>{item.sku}{opened.pieceNo && item.pieces > 1 && <span className={css.note}> {opened.pieceNo} of {item.pieces}</span>}</h2>
          <button ref={closeBtn} type="button" className={css.btn} onClick={close} data-guide="plan.piece.close">Close</button>
        </div>

        <div ref={box} className={`${css.big3} ${show3d ? "" : css.flat}`}>
          {!known ? (
            <div className={css.plate}><UnknownPlate width={150} /><span>Size not known</span></div>
          ) : show3d ? (
            <>
              <canvas ref={canvas} tabIndex={0} role="img" aria-label="The piece in 3D. Drag or use the arrow keys to turn it." onPointerDown={down} onPointerMove={moveP} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onKeyDown={key3d} />
              {!turned && <small>Drag to turn</small>}
            </>
          ) : (
            <div className={css.drawing}><PieceDrawing look={look} size={{ width: 330 }} dim /></div>
          )}
        </div>
        {!known && <p className={css.next}>Read the size from the drawing, or type it with Edit.</p>}
        {known && engine && (
          <div className={css.seg} role="group" aria-label="View">
            <button type="button" aria-pressed={tab === "3d"} onClick={() => setTab("3d")} data-guide="plan.piece.3d">3D</button>
            <button type="button" aria-pressed={tab === "drawing"} onClick={() => setTab("drawing")} data-guide="plan.piece.drawing">Drawing</button>
          </div>
        )}

        {item.lock && <p className={css.blocker} role="status">{item.lock_why ?? item.lock}</p>}

        <dl className={css.facts}>
          <dt>Type</dt><dd>{item.type_name ?? item.type_code ?? "Not set"}</dd>
          <dt>Size <InfoTip label="Size">{PLAN_TIPS.size}</InfoTip></dt>
          <dd>{sizeParts.map((p, i) => <span key={i} className={css.keep}>{i ? ` ${p}` : p}</span>)}{sizeSrc && <Src item={item} field={sizeSrc} />}</dd>
          {!hollow && <><dt>Openings <InfoTip label="Openings">{PLAN_TIPS.openings}</InfoTip></dt><dd>{openText}<Src item={item} field="openings" /></dd></>}
          {hollow && <><dt>Strands <InfoTip label="Strands">{PLAN_TIPS.strands}</InfoTip></dt><dd>{sh.strands ?? "Not known"}<Src item={item} field="strands" /></dd></>}
          <dt>Concrete</dt><dd>{(entry?.volume_m3 ?? item.volume_m3) ? `${entry?.volume_m3 ?? item.volume_m3} m³` : "Not known"}</dd>
          <dt>Project</dt><dd>{item.project_name}</dd>
          {quality && !!(opened.pieceNo ?? entry?.piece_no) && <><dt>Quality</dt><dd><QualityPieceChip itemId={item.id} pieceNo={(opened.pieceNo ?? entry?.piece_no)!} label={`${item.sku} #${opened.pieceNo ?? entry?.piece_no}`} /></dd></>}
          <dt>Building <InfoTip label="Building">{PLAN_TIPS.building}</InfoTip></dt><dd>{where || "Not set"}{item.side ? <Src item={item} field="side" /> : null}</dd>
          <dt>Drawing</dt>
          <dd>{item.drawing_id ? <Link href={ROUTES.drawing(item.drawing_id)} data-guide="plan.piece.drawing.open">{item.drawing_no ?? "Open"}{item.rev_label ? ` rev ${item.rev_label}` : ""}</Link> : "No drawing"}</dd>
          {(entry || sug) && <><dt>Mould</dt><dd>{mould?.name ?? "Not found"}{mould?.erp_id && <> ({[mould.erp_id, mould.erp_bay].filter(Boolean).join(", ")} in D365)</>}</dd><dt>Casting day</dt><dd>{dayLong((entry?.plan_date ?? sug?.plan_date) as string)}</dd></>}
          <dt>State</dt><dd>{stateName}</dd>
          {found.length > 0 && <><dt>{found[0].sure ? "D365 order" : "D365 orders"}{!found[0].sure && <> <InfoTip label="D365 orders">{PLAN_TIPS.orders}</InfoTip></>}</dt>
            <dd>{found.slice(0, 4).map((o, i) => <span key={o.id}>{i ? ", " : ""}{orders?.open ? <Link href={`${ROUTES.productionOrders}?tab=list&order=${o.id}`} data-guide="plan.piece.order">{o.order_ref}</Link> : o.order_ref}{o.status ? ` ${o.status}` : ""}</span>)}{found.length > 4 ? ` and ${found.length - 4} more` : ""}</dd></>}
          {d365 && <><dt>D365</dt><dd className={entry?.erp_state === "failed" ? css.bad : ""}>{d365}</dd></>}
        </dl>
        {sug && <p className={css.why}>{sug.why}</p>}
        {entry?.status === "repair" && <p className={css.blocker}>This piece needs repair.</p>}

        {canEdit && (
          <div className={css.actions}>
            {sug ? (
              <>
                <button type="button" className={`${css.btn} ${css.pri}`} onClick={() => { void act.accept([sug.key]); close(); }} data-guide="plan.piece.accept">Accept</button>
                <button type="button" className={css.btn} onClick={() => { act.drop([sug.key]); close(); }} data-guide="plan.piece.leave">Leave out</button>
              </>
            ) : entry ? (
              <>
                {canMove && <button type="button" className={css.btn} onClick={() => pick({ kind: "entry", entryId: entry.id })} data-guide="plan.piece.move">Move</button>}
                {canTakeOff && <button type="button" className={css.btn} onClick={() => { void act.takeOff([entry.id]); close(); }} data-guide="plan.piece.takeoff">Take off</button>}
                {back && <button type="button" className={css.btn} onClick={() => { void act.takeBack([entry.id]); close(); }} data-guide="plan.piece.takeback">Take back</button>}
                {entry.status === "cast"
                  ? <button type="button" className={css.btn} onClick={() => { void act.markCast(entry.id, false); close(); }} data-guide="plan.piece.uncast">Not cast after all</button>
                  : entry.plan_date <= s.data.today && entry.status !== "repair" && <button type="button" className={css.btn} onClick={() => { void act.markCast(entry.id, true); close(); }} data-guide="plan.piece.cast">Mark as cast</button>}
              </>
            ) : !item.lock && item.remaining > 0 && letter !== "c" ? (
              <button type="button" className={`${css.btn} ${css.pri}`} onClick={() => pick({ kind: "item", itemId: item.id })} data-guide="plan.piece.place">Plan it</button>
            ) : null}
            {!editing && <button type="button" className={css.btn} onClick={() => setEditing(true)} data-guide="plan.piece.edit">Edit</button>}
            {canRead && <button type="button" className={css.btn} disabled={s.busy} onClick={() => { void act.readDrawing(item.id); }} data-guide="plan.piece.read">Read from drawing</button>}
          </div>
        )}

        {editing && canEdit && <EditForm item={item} onDone={() => setEditing(false)} />}
      </div>
    </div>
  );
}

type Row = { x: string; y: string; w: string; h: string };
const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
const toNum = (v: string): number | null | "bad" => { const t = v.trim(); if (!t) return null; const n = Number(t); return Number.isFinite(n) && n >= 0 ? n : "bad"; };

function EditForm({ item, onDone }: { item: PlanItem; onDone: () => void }) {
  const { act, data } = usePlan();
  const hollow = item.board === "hollow_core", sh = item.shape;
  const [f, setF] = useState({ w: str(sh.width_mm), h: str(sh.height_mm), t: str(sh.thickness_mm), strands: str(sh.strands), side: item.side ?? "" });
  const [rows, setRows] = useState<Row[]>((sh.openings ?? []).map((o) => ({ x: String(o.x), y: String(o.y), w: String(o.w), h: String(o.h) })));
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const sides = [...new Set(data.items.filter((i) => i.project_id === item.project_id && i.side).map((i) => i.side as string))];

  const save = async () => {
    const patch: ItemPatch = {};
    const nums: [keyof typeof f, "width_mm" | "height_mm" | "thickness_mm" | "strands", number | null | undefined][] = [
      ["w", "width_mm", sh.width_mm], ["h", "height_mm", sh.height_mm], ["t", "thickness_mm", sh.thickness_mm], ["strands", "strands", sh.strands],
    ];
    for (const [k, field, was] of nums) {
      if (field === "strands" && !hollow) continue;
      const v = toNum(f[k]);
      if (v === "bad") { setErr("Sizes are numbers, in millimetres."); return; }
      if ((field === "width_mm" || field === "height_mm") && v === 0) { setErr("A size cannot be zero."); return; }
      if (v !== (was ?? null)) patch[field] = v;
    }
    if (!hollow) {
      const out: Opening[] = [];
      for (const r of rows) {
        const vals = [r.x, r.y, r.w, r.h].map(toNum);
        if (vals.every((v) => v === null)) continue;
        if (vals.some((v) => v === "bad" || v === null) || (vals[2] as number) <= 0 || (vals[3] as number) <= 0) { setErr("Fill all four numbers of an opening, or remove it."); return; }
        out.push({ x: vals[0] as number, y: vals[1] as number, w: vals[2] as number, h: vals[3] as number });
      }
      if (JSON.stringify(out) !== JSON.stringify(sh.openings ?? [])) patch.openings = out;
    }
    const side = f.side.trim() || null;
    if (side !== (item.side ?? null)) patch.side = side;
    if (!Object.keys(patch).length) { onDone(); return; }
    setSaving(true); setErr(null);
    const ok = await act.saveItem(item.id, patch);
    setSaving(false);
    if (ok) onDone();
  };

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const setRow = (i: number, k: keyof Row) => (e: { target: { value: string } }) => setRows((p) => p.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)));
  const first = hollow ? ["Length", "Width", "Thickness"] : ["Width", "Height", "Thickness"];

  return (
    <form className={css.edit} onSubmit={(e) => { e.preventDefault(); void save(); }} data-guide="plan.piece.form">
      <div className={css.formHead}>
        <b>Edit</b>
        <span className={css.spacer} />
        <button type="button" className={css.btn} onClick={onDone} data-guide="plan.piece.form.cancel">Cancel</button>
        <button type="submit" className={`${css.btn} ${css.pri}`} disabled={saving} data-guide="plan.piece.form.save">Save</button>
      </div>
      {err && <p className={css.err} role="alert">{err}</p>}
      <div className={css.grid3}>
        {([["w", first[0], "width_mm"], ["h", first[1], "height_mm"], ["t", first[2], "thickness_mm"]] as const).map(([k, label, field]) => (
          <label key={k}>
            <span>{label} mm <Src item={item} field={field} /></span>
            <input inputMode="numeric" value={f[k]} onChange={set(k)} data-guide={`plan.piece.form.${k}`} />
          </label>
        ))}
      </div>
      {hollow ? (
        <label>
          <span>Strands <InfoTip label="Strands">{PLAN_TIPS.strands}</InfoTip> <Src item={item} field="strands" /></span>
          <input inputMode="numeric" value={f.strands} onChange={set("strands")} data-guide="plan.piece.form.strands" />
        </label>
      ) : (
        <fieldset className={css.openings}>
          <legend>Openings <InfoTip label="Openings">{PLAN_TIPS.openings}</InfoTip> <Src item={item} field="openings" /></legend>
          {rows.length > 0 && <div className={css.oh} aria-hidden="true"><span>From left</span><span>From bottom</span><span>Width</span><span>Height</span><span /></div>}
          {rows.map((r, i) => (
            <div key={i} className={css.or}>
              {(["x", "y", "w", "h"] as const).map((k) => <input key={k} inputMode="numeric" aria-label={`Opening ${i + 1} ${{ x: "from left", y: "from bottom", w: "width", h: "height" }[k]}`} value={r[k]} onChange={setRow(i, k)} />)}
              <button type="button" className={css.x} aria-label={`Remove opening ${i + 1}`} onClick={() => setRows((p) => p.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <button type="button" className={css.btn} onClick={() => setRows((p) => [...p, { x: "", y: "0", w: "", h: "" }])} data-guide="plan.piece.form.addopening">Add an opening</button>
        </fieldset>
      )}
      <label>
        <span>Side <InfoTip label="Side">{PLAN_TIPS.side}</InfoTip> <Src item={item} field="side" /></span>
        <input list="pp-sides" value={f.side} onChange={set("side")} data-guide="plan.piece.form.side" />
        <datalist id="pp-sides">{sides.map((s) => <option key={s} value={s} />)}</datalist>
      </label>
    </form>
  );
}
