"use client";

import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlanBoard } from "@/lib/productionPlan/types";
import Edges from "./Edges";
import GroupView from "./GroupView";
import LinesView from "./LinesView";
import PlanFly, { type FlyHandle } from "./PlanFly";
import { PlanContext } from "./planStore";
import TopBar from "./TopBar";
import { usePlanPointer } from "./usePlanPointer";
import { usePlanState } from "./usePlanState";
import WallView from "./WallView";
import s from "./PlanScreen.module.css";

// The Production plan screen: one page, four views, closed edges. It owns the state (usePlanState), the one pointer controller, full screen and the
// message line. Three.js is loaded only when a view or the lens needs it.

const Skeleton = () => <div className={s.skeleton} aria-busy="true" />;
const Lens = dynamic(() => import("./Lens"), { ssr: false });
const PiecePanel = dynamic(() => import("./PiecePanel"), { ssr: false });
const DashboardView = dynamic(() => import("./DashboardView"), { ssr: false, loading: Skeleton });
const NeedView = dynamic(() => import("./NeedView"), { ssr: false, loading: Skeleton });

export default function PlanScreen({ initial, projectId }: { initial: PlanBoard; projectId: string | null }) {
  const { store, msg, dismiss, undoLast, placeMany } = usePlanState(initial, projectId);
  const { ui, setUi } = store;
  const root = useRef<HTMLDivElement>(null), tip = useRef<HTMLDivElement>(null), fly = useRef<FlyHandle>(null);
  const [peekOn, setPeek] = useState(false);
  const peek = peekOn && ui.folded;
  usePlanPointer({ root, tip, fly, store, placeMany, undoLast, peek, setPeek });

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    if (ui.full) { if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {}); }
    else if (document.fullscreenElement === el) document.exitFullscreen().catch(() => {});
  }, [ui.full]);
  useEffect(() => {
    const left = () => { if (!document.fullscreenElement && ui.full) setUi({ full: false }); };
    document.addEventListener("fullscreenchange", left);
    return () => document.removeEventListener("fullscreenchange", left);
  }, [ui.full, setUi]);

  // The page box (made by the page) reaches from where the shell puts it to the bottom of the window, whatever bars the theme has above it.
  useLayoutEffect(() => {
    const box = root.current?.parentElement;
    if (!box || !box.hasAttribute("data-plan-frame")) return;
    const fit = () => {
      if (window.innerWidth <= 860) { box.style.height = ""; return; }
      // offsetTop, not the drawn position: the shell slides a new page in.
      let top = 0;
      for (let el: HTMLElement | null = box; el; el = el.offsetParent as HTMLElement | null) top += el.offsetTop;
      box.style.height = `calc(100dvh - ${top + 12}px)`;
    };
    fit();
    window.addEventListener("resize", fit);
    const ro = typeof ResizeObserver !== "undefined" && box.parentElement ? new ResizeObserver(fit) : null;
    if (box.parentElement) ro?.observe(box.parentElement);
    return () => { window.removeEventListener("resize", fit); ro?.disconnect(); };
  }, []);

  if (store.data.pending) {
    return (
      <div className={s.root}>
        <div className={s.card} role="alert">
          <h2>A database update is needed</h2>
          <p className={s.note}>The production plan cannot be used until it is applied. Ask your administrator.</p>
        </div>
      </div>
    );
  }

  const page = ui.view === "plan" ? (ui.board === "hollow_core" ? <LinesView /> : <WallView />)
    : ui.view === "dashboard" ? <DashboardView /> : ui.view === "need" ? <NeedView /> : <GroupView />;

  return (
    <PlanContext.Provider value={store}>
      <div ref={root} className={`${s.root} ${ui.folded ? s.folded : ""} ${ui.full ? s.full : ""}`} data-guide="plan.root" aria-busy={store.busy}>
        <TopBar peek={peek} setPeek={setPeek} />
        <Edges peek={peek}>{page}</Edges>
        <div className={`${s.say} ${ui.drawer ? s.sayUp : ""} ${ui.drawer === "ask" || ui.drawer === "filters" || ui.drawer === "colours" ? s.sayTop : ""} ${msg ? s.sayOn : ""} ${msg?.bad ? s.sayBad : ""}`} role={msg?.bad ? "alert" : "status"} data-guide="plan.say">
          {msg && <>
            <span>{msg.text}</span>
            {msg.actions.map((a, i) => <button key={a.label} type="button" className={i ? s.quiet : undefined} data-guide={`plan.say.${i}`} onClick={() => { dismiss(); a.run(); }}>{a.label}</button>)}
          </>}
        </div>
        <div ref={tip} className={s.tip} role="tooltip" />
        <PlanFly ref={fly} />
        <Lens />
        <PiecePanel />
      </div>
    </PlanContext.Provider>
  );
}
