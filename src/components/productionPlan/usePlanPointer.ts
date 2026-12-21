"use client";

import { useEffect, useRef, type RefObject } from "react";
import { hideLensNow } from "./lensBridge";
import type { FlyHandle } from "./PlanFly";
import { pickProblem } from "./planPlace";
import type { Pick as Held, PlanStore } from "./planStore";

// The one pointer controller of the screen: dragging a piece onto a cell, a line or a group, the small tooltip, and the closing of an open edge when the
// mouse goes back to the page. Everything is found through data attributes, so the views carry no handlers per cell.

type Options = {
  root: RefObject<HTMLElement | null>;
  tip: RefObject<HTMLElement | null>;
  fly: RefObject<FlyHandle | null>;
  store: PlanStore;
  placeMany: (pick: Held, mouldId: string, day: string, count?: number) => Promise<void>;
  undoLast: () => void;
  peek: boolean;
  setPeek: (v: boolean) => void;
};

type Drag = { src: string; x: number; y: number; started: boolean };

const heldOf = (src: string): Held | null => {
  const [kind, id] = [src.slice(0, src.indexOf(":")), src.slice(src.indexOf(":") + 1)];
  return kind === "entry" ? { kind: "entry", entryId: id } : kind === "item" || kind === "line" ? { kind: "item", itemId: id } : null;
};

export function usePlanPointer(o: Options): { typed: RefObject<number> } {
  const latest = useRef(o);
  const typed = useRef(0);
  useEffect(() => { latest.current = o; });

  useEffect(() => {
    let drag: Drag | null = null, moved = false, leave: ReturnType<typeof setTimeout> | null = null;
    const L = () => latest.current;
    const inside = (t: EventTarget | null) => t instanceof Element && !!L().root.current?.contains(t);
    const close = () => { const { store, setPeek } = L(); store.setUi({ drawer: null }); setPeek(false); };
    const isOpen = () => !!L().store.ui.drawer || L().peek;
    const clean = () => document.querySelectorAll("[data-over]").forEach((x) => x.removeAttribute("data-over"));

    const targetAt = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y);
      return el instanceof Element ? el.closest<HTMLElement>("[data-cell],[data-line],[data-group]") : null;
    };
    const verdict = (src: string, t: HTMLElement): { ok: boolean } | null => {
      const { store } = L(), held = heldOf(src);
      if (!held) return null;
      const ctx = { data: store.data, itemById: store.itemById, mouldById: store.mouldById, entryById: store.entryById, suggestionsAt: store.suggestionsAt };
      if (t.dataset.cell && src[0] !== "l") { const [m, d] = t.dataset.cell.split("|"); return { ok: pickProblem(ctx, held, m, d) === null }; }
      if (t.dataset.line) return { ok: pickProblem(ctx, held, t.dataset.line, store.ui.day) === null };
      if (t.dataset.group && held.kind === "item") return { ok: true };
      return null;
    };

    const down = (e: PointerEvent) => {
      moved = false;
      if (!inside(e.target) || e.pointerType === "touch" || e.button !== 0) return;
      const hint = L().tip.current;
      if (hint) hint.style.display = "none";
      const b = (e.target as Element).closest<HTMLElement>("[data-drag]");
      if (b?.dataset.drag) drag = { src: b.dataset.drag, x: e.clientX, y: e.clientY, started: false };
    };

    const move = (e: PointerEvent) => {
      const { store, fly, tip } = L();
      if (drag) {
        if (!drag.started && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) {
          drag.started = true; moved = true;
          hideLensNow(); close(); getSelection()?.removeAllRanges();
          const held = heldOf(drag.src);
          const itemId = held?.kind === "entry" ? store.entryById.get(held.entryId)?.element_item_id : held?.itemId;
          if (itemId) fly.current?.show(itemId, e.clientX, e.clientY);
        }
        if (drag.started) {
          fly.current?.move(e.clientX, e.clientY);
          clean();
          const t = targetAt(e.clientX, e.clientY), v = t && verdict(drag.src, t);
          if (t && v) t.dataset.over = v.ok ? "ok" : "no";
        }
        return;
      }
      if (e.pointerType === "touch" || !inside(e.target)) { if (tip.current) tip.current.style.display = "none"; return; }
      const el = e.target as Element, text = el.closest<HTMLElement>("[data-tip]")?.dataset.tip, box = tip.current;
      if (box) {
        if (!text) box.style.display = "none";
        else {
          const [head, ...rest] = text.split("|");
          box.textContent = [head, ...rest].join("\n").replaceAll("<br>", "\n");
          box.style.display = "block";
          const w = box.offsetWidth, h = box.offsetHeight;
          box.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, e.clientX + 16))}px`;
          box.style.top = `${e.clientY - h - 14 < 6 ? e.clientY + 20 : e.clientY - h - 14}px`;
        }
      }
      if (isOpen()) {
        const onPage = !!el.closest("[data-plan-page]");
        if (onPage && !leave && Date.now() - typed.current > 1200) leave = setTimeout(() => { leave = null; close(); }, 260);
        else if (!onPage && leave) { clearTimeout(leave); leave = null; }
      }
    };

    const up = (e: PointerEvent) => {
      const d = drag;
      drag = null;
      if (!d?.started) return;
      L().fly.current?.hide();
      const t = targetAt(e.clientX, e.clientY);
      clean();
      setTimeout(() => { moved = false; }, 0);
      if (!t) return;
      const { store, placeMany } = L(), held = heldOf(d.src);
      if (!held || !verdict(d.src, t)) return;
      if (t.dataset.cell && d.src[0] !== "l") { const [m, day] = t.dataset.cell.split("|"); void placeMany(held, m, day, 1); }
      else if (t.dataset.line) void placeMany(held, t.dataset.line, store.ui.day, held.kind === "item" ? 99 : 1);
      else if (t.dataset.group && held.kind === "item") {
        void store.act.saveItem(held.itemId, { group_key: t.dataset.group }).then((ok) => { if (ok) store.act.say("Moved to that group."); });
      }
    };

    const cancel = () => { drag = null; L().fly.current?.hide(); clean(); };
    const swallow = (e: MouseEvent) => { if (moved && inside(e.target)) { moved = false; e.stopPropagation(); e.preventDefault(); } };
    const press = (e: MouseEvent) => { if (isOpen() && inside(e.target) && (e.target as Element).closest("[data-plan-page]")) close(); };
    const typing = (e: Event) => { if (inside(e.target)) typed.current = Date.now(); };
    const keys = (e: KeyboardEvent) => {
      const { store, undoLast, peek, setPeek } = L();
      if (e.key === "Escape") {
        if (!inside(document.activeElement) && !store.ui.full && !store.ui.drawer && !store.opened && !peek) return;
        if (store.opened) { store.act.open(null); return; }
        if (store.ui.drawer || peek) {
          const id = store.ui.drawer;
          close();
          if (id) L().root.current?.querySelector<HTMLElement>(`[data-guide="plan.dock.${id}"]`)?.focus();
          return;
        }
        if (store.ui.pick) { store.setUi({ pick: null }); return; }
        if (store.ui.full) { store.setUi({ full: false }); setPeek(false); return; }
        return;
      }
      const t = e.target as HTMLElement | null;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey && inside(t) && !t?.closest("input,textarea,select,[contenteditable]")) { e.preventDefault(); undoLast(); }
    };
    const noNative = (e: Event) => { if (inside(e.target)) e.preventDefault(); };
    const leaveWindow = () => { const t = L().tip.current; if (t) t.style.display = "none"; };

    document.addEventListener("pointerdown", down);
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("click", swallow, true);
    document.addEventListener("click", press);
    document.addEventListener("input", typing);
    document.addEventListener("keydown", keys);
    document.addEventListener("dragstart", noNative);
    document.addEventListener("pointerleave", leaveWindow);
    return () => {
      if (leave) clearTimeout(leave);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("click", swallow, true);
      document.removeEventListener("click", press);
      document.removeEventListener("input", typing);
      document.removeEventListener("keydown", keys);
      document.removeEventListener("dragstart", noNative);
      document.removeEventListener("pointerleave", leaveWindow);
    };
  }, []);

  return { typed };
}
