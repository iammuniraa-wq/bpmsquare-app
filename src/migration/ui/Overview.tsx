"use client";

import { useState } from "react";
import type { ProjectView, WaitingItem } from "../contract";
import { TARGET_INFO } from "../contract";
import { Button, InfoTip } from "../host/ui";
import type { TabProps } from "./api";
import { GROUP_LABEL, GROUP_ORDER, num, pill, plural, recordTotals, sourceLabel, systemChip, type Tone } from "./words";
import { TIPS } from "./tips";
import s from "./migration.module.css";

const FEW = 5;

export function groupBars(view: Pick<ProjectView, "objects">): { id: string; label: string; ready: number; waiting: number; total: number }[] {
  return GROUP_ORDER.map((id) => {
    const rows = view.objects.filter((o) => o.group === id && o.included);
    return {
      id, label: GROUP_LABEL[id],
      ready: rows.reduce((t, o) => t + o.ready + o.loaded, 0), waiting: rows.reduce((t, o) => t + o.waiting, 0), total: rows.reduce((t, o) => t + o.total, 0),
    };
  }).filter((g) => g.total > 0);
}

/** Where a waiting line is decided: the value list when it is about a value, else the records of the object. */
export const waitingAction = (w: WaitingItem): string => `object:${w.object}:${w.list ? "values" : "records"}`;

function noteTone(view: ProjectView): Tone {
  if (view.project.stage === "live") return "ok";
  if (view.project.stage === "cleared") return "neutral";
  return "info";
}

/** How the old and the new system are reached, as the action of the small link in their box; null when there is nothing to open. */
export function systemAction(view: ProjectView, side: "old" | "new"): { label: string; action: string } | null {
  const stage = view.project.stage;
  if (stage === "cleared" || stage === "live") return null;
  if (side === "new") {
    const role = stage === "signed_off" ? "target_live" : "target_test";
    const known = view.systems.some((x) => x.role === role && x.status !== "new");
    const which = role === "target_live" ? "production" : "test";
    return { label: known ? `Change ${which}` : `Connect ${which}`, action: `connect:${role}` };
  }
  if (view.project.access === "files") return { label: "Upload", action: "upload" };
  if (view.project.access === "bridge") return { label: view.bridge ? "Open" : "Set up", action: "bridge" };
  return { label: view.systems.some((x) => x.role === "source" && x.status !== "new") ? "Change" : "Connect", action: "connect:source" };
}

export default function Overview({ view, act }: TabProps) {
  const [all, setAll] = useState(false);
  const totals = recordTotals(view);
  const bars = groupBars(view);
  const oldChip = systemChip(view, "old"), newChip = systemChip(view, "new");
  const oldAct = systemAction(view, "old"), newAct = systemAction(view, "new");
  const next = view.next;
  const waiting = all ? view.waiting : view.waiting.slice(0, FEW);
  const button = next.button && next.action !== "none" ? next.button : null;

  return (
    <div>
      <section className={s.card} aria-label="From the old system to the new system">
        <div className={s.route}>
          <div className={s.sys}>
            <small>Old system</small><b>{sourceLabel(view.project.source_type)}</b>
            <div className={s.sysRow}>{pill(oldChip.label, oldChip.tone)}{oldAct ? <button type="button" className={s.link} onClick={() => act(oldAct.action)}>{oldAct.label}<span className={s.srOnly}> the old system</span></button> : null}</div>
          </div>
          <ol className={s.flow}>
            {view.steps.map((st, i) => (
              <li key={st.id} className={st.state === "done" ? s.done : st.state === "current" ? s.current : undefined} aria-current={st.state === "current" ? "step" : undefined}>
                <i aria-hidden="true">{st.state === "done" ? "✓" : i + 1}</i>{st.label}{st.state === "done" ? <span className={s.srOnly}>, done</span> : null}
              </li>
            ))}
          </ol>
          <div className={s.sys}>
            <small>New system</small><b>{TARGET_INFO[view.project.target_type].label}</b>
            <div className={s.sysRow}>{pill(newChip.label, newChip.tone)}{newAct ? <button type="button" className={s.link} onClick={() => act(newAct.action)}>{newAct.label}<span className={s.srOnly}> the new system</span></button> : null}</div>
          </div>
        </div>
      </section>

      {view.problem ? (
        <div className={`${s.note} ${s.note_bad}`} role="alert"><span><b>Reading stopped.</b> {view.problem}</span>
          {view.project.access === "files" ? null : <div className={s.r}><Button size="sm" onClick={() => act("read")}>Read again</Button></div>}
        </div>
      ) : null}
      <div className={`${s.note} ${s[`note_${noteTone(view)}`]}`} role="status">
        <span><b>{next.title}{/[.!?]$/.test(next.title) ? "" : "."}</b> {next.text}</span>
        {button && !view.activity ? <div className={s.r}><Button variant="primary" size="sm" onClick={() => act(next.action)}>{button}</Button></div> : null}
      </div>

      <div className={s.two2}>
        <section className={s.card}>
          <div className={s.cardHead}><h2>Records</h2><InfoTip label="Records">{TIPS.records}</InfoTip>{totals.total > 0 ? <span className={`${s.r} ${s.q}`}>{num(totals.ready)} of {num(totals.total)} ready</span> : null}</div>
          {bars.length === 0 ? <div className={s.empty}><b>Nothing read yet</b></div> : (
            <div className={s.bars}>
              {bars.map((g) => (
                <div key={g.id} className={s.br}>
                  <span>{g.label}</span>
                  <div className={s.stack} aria-hidden="true">
                    {g.ready > 0 ? <i className={s.a} style={{ flex: g.ready }} /> : null}
                    {g.waiting > 0 ? <i className={s.b} style={{ flex: g.waiting }} /> : null}
                  </div>
                  <span className={s.n}>{g.waiting > 0 ? `${num(g.waiting)} waiting` : `${num(g.ready)} ready`}</span>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className={s.card}>
          <div className={s.cardHead}><h2>Waiting for you</h2><InfoTip label="Waiting for you">{TIPS.waiting}</InfoTip></div>
          {view.waiting.length === 0 ? <div className={s.empty}><b>Nothing waiting</b></div> : (
            <div className={s.todo}>
              {waiting.map((w, i) => (
                <button key={`${w.object}:${w.list ?? ""}:${w.field ?? ""}:${w.value ?? ""}:${i}`} type="button" onClick={() => act(waitingAction(w))}>
                  <span><b>{w.label}</b><br /><span className={s.q}>{plural(w.count, "record")}</span></span><span className={s.ar} aria-hidden="true">›</span>
                </button>
              ))}
              {view.waiting.length > FEW && !all ? <button type="button" onClick={() => setAll(true)}><span className={s.link}>Show all {num(view.waiting.length)}</span></button> : null}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
