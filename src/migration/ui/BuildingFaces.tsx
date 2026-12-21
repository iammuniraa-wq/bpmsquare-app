"use client";

// The cards of the building that are not questions: reading, loading, hold to build, a failed reading, a missing update, loading itself. Same frame as a question.
import type { BuildingView } from "../modules/buildingView";
import { FLOOR_BY_ID } from "../modules/floors";
import { Button, InfoTip } from "../host/ui";
import { Dots, Title } from "./QuestionCard";
import HoldButton from "./HoldButton";
import { waitLine } from "./buildingLogic";
import { TIPS } from "./tips";
import { num, when } from "./words";
import s from "./building.module.css";

export function SkeletonCard() {
  return (
    <section className={s.card} aria-busy="true" aria-label="Loading">
      <div className={s.skel} role="status"><i /><i /><i /><i /></div>
    </section>
  );
}

export function UpdateCard({ code }: { code: string }) {
  return (
    <section className={`${s.card} ${s.in}`} aria-live="polite">
      <Title>A database update is needed ({code}).</Title>
      <p className={s.why}>Your administrator has to run it first. This screen opens as soon as that is done.</p>
    </section>
  );
}

export function ReadingCard({ reading, source, onStop, busy }: { reading: BuildingView["reading"]; source: BuildingView["source"]; onStop: () => void; busy: boolean }) {
  const wait = waitLine(reading.wait_s);
  const pct = reading.lists > 0 ? Math.min(100, Math.round((reading.done / reading.lists) * 100)) : 0;
  return (
    <section className={`${s.card} ${s.in}`} aria-live="polite" data-face="reading">
      <Title>Reading {source ? source.name || source.code : "the company"} in D365</Title>
      <p className={s.why}>{reading.lists > 0 ? `${num(reading.done)} of ${num(reading.lists)} lists` : "Starting"}{wait ? <><br />{wait}</> : null}</p>
      <div className={`${s.meter} ${reading.lists > 0 ? "" : s.meterWait}`} role="progressbar" aria-label="Lists read" aria-valuemin={0} aria-valuemax={reading.lists || undefined} aria-valuenow={reading.lists ? reading.done : undefined}>
        <i style={reading.lists > 0 ? { width: `${pct}%` } : undefined} />
      </div>
      <div className={s.foot}><button type="button" className={s.lnk} disabled={busy} onClick={onStop}>Stop reading</button></div>
    </section>
  );
}

export function FailedCard({ reading, onConnection, onRetry, busy }: { reading: BuildingView["reading"]; onConnection: () => void; onRetry: () => void; busy: boolean }) {
  return (
    <section className={`${s.card} ${s.in}`} aria-live="polite" data-face="failed">
      <Title>D365 could not be read.</Title>
      <p className={s.why}>{reading.message ?? "D365 did not answer."}{reading.at ? ` Last read ${when(reading.at)}.` : ""}</p>
      <div className={s.opts}>
        <button type="button" className={`${s.opt} ${s.rec}`} onClick={onConnection}><span className={s.optMain}><b>Open the connection</b></span></button>
        <button type="button" className={s.opt} disabled={busy} onClick={onRetry}><span className={s.optMain}><b>Try again</b></span></button>
      </div>
    </section>
  );
}

export function LoadingCard({ run, onStop, busy }: { run: NonNullable<BuildingView["run"]>; onStop: () => void; busy: boolean }) {
  const floor = run.floor ? FLOOR_BY_ID[run.floor]?.label : null;
  const wait = run.state === "waiting" ? waitLine(run.wait_s) : null;
  return (
    <section className={`${s.card} ${s.in}`} aria-live="polite" data-face="loading">
      <Title>{floor ? `Loading ${floor}` : "Loading"}</Title>
      {run.item ? <p className={s.itemNow}>{run.item}</p> : null}
      <p className={s.why}>Floor by floor. It stops by itself if D365 refuses something.{wait ? <><br />{wait}</> : null}</p>
      <div className={`${s.meter} ${s.meterWait}`} role="progressbar" aria-label="Loading" />
      <div className={s.foot}><button type="button" className={s.lnk} disabled={busy} onClick={onStop}>Stop</button></div>
    </section>
  );
}

export function HoldCard({ view, address, busy, onHold, onUndo }: { view: BuildingView; /** The host of the system the load goes into, when it is known. */ address: string | null; busy: boolean; onHold: () => void; onUndo: () => void }) {
  const company = view.company ?? "";
  const live = view.system === "live";
  const title = `Everything is ready for ${company || "the company"}.`;
  const sentence = live ? "Loads into the live system, as you signed it off." : "Loads into the test system first. Live comes only after your sign-off.";
  return (
    <section className={`${s.card} ${s.in}`} aria-live="polite" data-face="hold">
      <Dots dots={view.dots} />
      <Title>{title}</Title>
      <p className={s.why}>{sentence}<InfoTip label="loading">{TIPS.buildLoad}</InfoTip></p>
      {address ? <p className={s.addr}>{address}</p> : null}
      <HoldButton company={company} system={view.system} disabled={!view.may_load || !company} reason={view.may_load ? null : view.why_not} busy={busy} onComplete={onHold} />
      {view.undo ? <div className={s.foot}><button type="button" className={s.lnk} disabled={busy} onClick={onUndo}>Undo: {view.undo.label}</button></div> : null}
    </section>
  );
}

export function FloorLoading({ error, onBack, onRetry }: { error: string | null; onBack: () => void; onRetry: () => void }) {
  return (
    <section className={s.card} aria-live="polite" aria-busy={!error}>
      {error ? (
        <>
          <Title>The floor could not be opened.</Title>
          <p className={s.why}>{error}</p>
          <div className={s.foot}><Button size="sm" onClick={onRetry}>Try again</Button><button type="button" className={s.lnk} onClick={onBack}>Back</button></div>
        </>
      ) : <div className={s.skel} role="status" aria-label="Loading"><i /><i /><i /></div>}
    </section>
  );
}
