"use client";

import { useEffect } from "react";

/** Scrolled this far into the page, the record header folds to its slim line; back near the top, it opens again. */
const FOLD_AT = 96;
const OPEN_AT = 8;
/** Under this width the Rich header dissolves into rows (rich-record-header.css) and only its slim row and tabs stay. */
const PHONE = "(max-width: 780px)";
/** A move shorter than this is a finger settling, not a change of direction. */
const TURN = 12;

/** The box that scrolls the page under a record header: the nearest scrolling ancestor, else the document. */
function scrollerOf(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** What folding takes away: back link, subtitle, facts and the external line. */
const foldedHeight = (head: HTMLElement) =>
  [".bpm-record-back", ".bpm-page-header-sub", ".bpm-record-facts", ".bpm-record-extra"]
    .reduce((sum, sel) => sum + ((head.querySelector(sel) as HTMLElement | null)?.offsetHeight ?? 0), 0);

/** Where the phone's top bar ends: the slim row and the tabs stop there. */
const barEnd = () => document.querySelector(".bpm-m-topbar")?.getBoundingClientRect().bottom ?? 64;

/**
 * The Rich header on a phone. Its title row scrolls away like any content; once it has gone under the top bar it returns as the slim row.
 * What the row lost in height goes into --rh-gone as its margin, so the page under it does not move and folding can never loop.
 */
function foldRichPhone(head: HTMLElement, y: number) {
  const top = head.querySelector<HTMLElement>(".rich-rh__top");
  if (!top) return;
  if (head.dataset.compact === "true") {
    if (y < Number(head.dataset.foldAt ?? 0)) { delete head.dataset.compact; top.style.removeProperty("--rh-gone"); }
    return;
  }
  const box = top.getBoundingClientRect();
  const past = barEnd() - box.bottom;
  if (box.height === 0 || past <= 0 || y <= 0) return;
  head.dataset.foldAt = String(Math.max(1, Math.round(y - past)));
  head.dataset.compact = "true";
  top.style.setProperty("--rh-gone", `${Math.max(0, Math.round(box.height - top.getBoundingClientRect().height))}px`);
}

/**
 * The work area comes first (owner, 2026-12-13): once the user scrolls into a record's content, its pinned header keeps only
 * the title, the actions and the tabs. One listener for every record page, mounted by the shell. A page too short to stay
 * scrolled once the header folds is left open, or folding would shorten it, scroll it back up and open it again in a loop.
 */
export function useRecordHeadCompact() {
  useEffect(() => {
    let frame = 0;
    const phone = window.matchMedia(PHONE);
    let lastY = window.scrollY;
    const root = document.documentElement;
    const update = () => {
      frame = 0;
      // Which way the page is being read: the assistant's button steps aside on the way down (phone, Rich).
      const now = window.scrollY;
      if (!phone.matches || now < FOLD_AT || now < lastY - TURN) { delete root.dataset.reading; lastY = now; }
      else if (now > lastY + TURN) { root.dataset.reading = "down"; lastY = now; }
      document.querySelectorAll<HTMLElement>(".bpm-record-head").forEach((head) => {
        const scroller = scrollerOf(head);
        const y = scroller.scrollTop;
        if (head.dataset.richRecord === "true" && phone.matches) { foldRichPhone(head, y); return; }
        const folded = head.dataset.compact === "true";
        // Folding shrinks the page by `gone`, and scroll anchoring may take that off scrollTop: fold only when the
        // position left afterwards is still past the open line, or the header would flip back and forth.
        const gone = folded ? 0 : foldedHeight(head);
        if (!folded && y > FOLD_AT + gone) {
          const room = scroller.scrollHeight - scroller.clientHeight - gone;
          if (room > FOLD_AT + 40) head.dataset.compact = "true";
        } else if (folded && y < OPEN_AT) {
          delete head.dataset.compact;
        }
      });
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    update();
    return () => { window.removeEventListener("scroll", onScroll, { capture: true }); if (frame) cancelAnimationFrame(frame); delete root.dataset.reading; };
  }, []);
}
