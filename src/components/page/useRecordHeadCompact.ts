"use client";

import { useEffect } from "react";

/** Scrolled this far into the page, the record header folds to its slim line; back near the top, it opens again. */
const FOLD_AT = 96;
const OPEN_AT = 8;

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

/**
 * The work area comes first (owner, 2026-12-13): once the user scrolls into a record's content, its pinned header keeps only
 * the title, the actions and the tabs. One listener for every record page, mounted by the shell. A page too short to stay
 * scrolled once the header folds is left open, or folding would shorten it, scroll it back up and open it again in a loop.
 */
export function useRecordHeadCompact() {
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      document.querySelectorAll<HTMLElement>(".bpm-record-head").forEach((head) => {
        const scroller = scrollerOf(head);
        const y = scroller.scrollTop;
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
    return () => { window.removeEventListener("scroll", onScroll, { capture: true }); if (frame) cancelAnimationFrame(frame); };
  }, []);
}
