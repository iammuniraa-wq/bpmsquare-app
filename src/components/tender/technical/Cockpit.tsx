"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { hasCommercial, readiness } from "@/lib/tender/technical/rules";
import type { TechnicalWorkspace } from "@/lib/tender/technical/types";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import { attentionItems, keyDates, shortDate, teamLoad, type BidFocus } from "./view";
import { Avatar, Chip, DateBox, IconDot, Meter, Tile, pct } from "./kit";
import s from "./technical.module.css";

// The technical bid's cockpit on the tender Overview: four figures, what needs a person, the dates and the team.

const SHOWN = 5;
const TEAM_SHOWN = 4;

export default function Cockpit({ workspace, today, closingDay, onGo }: {
  workspace: TechnicalWorkspace;
  today: string;
  /** The bid end date as a day of the workspace's calendar. */
  closingDay: string | null;
  onGo: (to: BidFocus) => void;
}) {
  const [allNeeds, setAllNeeds] = useState(false);
  const [allTeam, setAllTeam] = useState(false);
  const r = readiness(workspace.requirements, today);
  const passMark = workspace.setup?.pass_mark ?? null;
  const scale = Math.max(r.points_total, passMark ?? 0);
  const needs = attentionItems(workspace, today);
  const closingTitle = workspace.setup && hasCommercial(workspace.setup) ? "Submit technical and commercial" : "Submit the technical bid";
  const dates = keyDates(workspace.actions, closingDay, closingTitle);
  const team = teamLoad(workspace, today);
  const late = needs.filter((n) => n.key.startsWith("late-")).length;

  return (
    <>
      <div className={s.tiles} data-guide="tender.bid.cockpit">
        <Tile label="Requirements ready" info={BID_TIPS.ready} value={`${r.ready} of ${r.total}`} sub="ready">
          <Meter label={`${r.ready} of ${r.total} requirements ready`} segments={[{ pct: pct(r.ready, r.total), tone: "good" }]} />
        </Tile>
        <Tile label="Score points ready" info={BID_TIPS.points} value={r.points_ready} sub={`of ${r.points_total}${passMark != null ? `, pass mark ${passMark}` : ""}`}>
          <Meter label={`${r.points_ready} of ${r.points_total} points ready${passMark != null ? `, pass mark ${passMark}` : ""}`} segments={[{ pct: pct(r.points_ready, scale), tone: "good" }]} mark={passMark != null ? pct(passMark, scale) : null} />
        </Tile>
        <Tile label="Mandatory open" info={BID_TIPS.mandatory} value={r.mandatory_open} sub={`of ${r.mandatory_total}, all must be ready`}>
          <Meter label={`${r.mandatory_total - r.mandatory_open} of ${r.mandatory_total} mandatory requirements ready`} segments={[{ pct: pct(r.mandatory_total - r.mandatory_open, r.mandatory_total), tone: "good" }]} />
        </Tile>
        <Tile label="Late" info={BID_TIPS.late} value={r.late} sub={r.late === 1 ? "requirement" : "requirements"}>
          <Meter label={`${r.late} of ${r.total} requirements late`} segments={[{ pct: pct(r.late, r.total), tone: "bad" }]} />
        </Tile>
      </div>

      <div className={s.two}>
        <Card title="Needs attention" info={BID_TIPS.attention} action={late ? <Chip tone="bad" label={`${late} late`} /> : undefined}>
          <div className={s.rows} data-guide="tender.bid.attention">
            {needs.length === 0 && <div className={s.sub}>Nothing needs attention.</div>}
            {(allNeeds ? needs : needs.slice(0, SHOWN)).map((n) => (
              <div key={n.key} className={`${s.row} ${s.keep}`}>
                <IconDot icon={n.icon} tone={n.tone} />
                <div className={s.grow}><div className={s.title}>{n.title}</div><div className={s.sub}>{n.detail}</div></div>
                <Button variant="secondary" size="sm" data-guide="tender.bid.attention_open" aria-label={`${n.action}: ${n.title}`} onClick={() => onGo(n.to)}>{n.action}</Button>
              </div>
            ))}
          </div>
          {needs.length > SHOWN && <Button variant="quiet" size="sm" aria-expanded={allNeeds} onClick={() => setAllNeeds(!allNeeds)}>{allNeeds ? "Show fewer" : `Show all ${needs.length}`}</Button>}
        </Card>

        <div className={s.col}>
          <Card title="Key dates" info={BID_TIPS.keyDates}>
            <div className={s.rows} data-guide="tender.bid.key_dates">
              {dates.length === 0 && <div className={s.sub}>No dates yet.</div>}
              {dates.map((d) => (
                <div key={d.key} className={s.row}>
                  <DateBox text={shortDate(d.day, today)} tone={d.closing ? "bad" : d.day < today ? "plain" : "info"} />
                  <div className={s.grow}>{d.title}</div>
                  {d.unconfirmed && <Chip tone="ai" label="Suggested" />}
                </div>
              ))}
            </div>
          </Card>
          <Card title="Team" info={BID_TIPS.team}>
            <div className={s.rows} data-guide="tender.bid.team">
              {team.length === 0 && <div className={s.sub}>Nobody is on this bid yet.</div>}
              {(allTeam ? team : team.slice(0, TEAM_SHOWN)).map((p) => (
                <div key={p.user_id} className={`${s.row} ${s.keep}`}>
                  <Avatar name={p.name} />
                  <div className={s.grow}><div className={s.title}>{p.name}</div>{p.department && <div className={s.sub}>{p.department}</div>}</div>
                  <span className={s.sub} style={{ whiteSpace: "nowrap" }}>{p.open} open</span>
                  {p.late > 0 && <Chip tone="bad" label={`${p.late} late`} />}
                </div>
              ))}
            </div>
            {team.length > TEAM_SHOWN && <Button variant="quiet" size="sm" aria-expanded={allTeam} onClick={() => setAllTeam(!allTeam)}>{allTeam ? "Show fewer" : `Show all ${team.length}`}</Button>}
          </Card>
        </div>
      </div>
    </>
  );
}
