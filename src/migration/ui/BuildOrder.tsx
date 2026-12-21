"use client";

import { useEffect, useState } from "react";
import type { BuildView, LevelView } from "../api/build";
import { Button, InfoTip } from "../host/ui";
import type { CheckState } from "../modules/build";
import type { ModuleCard } from "../modules/views";
import { TIPS } from "./tips";
import { pill, plural, type Tone } from "./words";
import s from "./migration.module.css";
import m from "./modules.module.css";

export const CHECK_STATE: Record<CheckState, { label: string; tone: Tone }> = {
  ok: { label: "In D365", tone: "ok" },
  missing: { label: "Missing", tone: "bad" },
  decide: { label: "Your choice", tone: "warn" },
  creates: { label: "Made on load", tone: "info" },
  unread: { label: "Not read", tone: "neutral" },
};
export const CARD_STATE: Record<ModuleCard["state"], { label: string; tone: Tone }> = {
  planned: { label: "Not built yet", tone: "neutral" },
  not_started: { label: "Not started", tone: "neutral" },
  in_progress: { label: "In progress", tone: "info" },
  ready: { label: "Ready to load", tone: "ok" },
  done: { label: "Done", tone: "ok" },
};

export const LEVEL_STATE: Record<LevelView["status"], { label: string; tone: Tone }> = {
  done: { label: "Done", tone: "ok" },
  open: { label: "To do", tone: "info" },
  unread: { label: "Not read", tone: "neutral" },
  not_built: { label: "Not built yet", tone: "neutral" },
};

/** Which levels are open is remembered per project, on this device. */
const KEY = (id: string): string => `mig.levels.${id}`;
function readOpen(id: string): Record<string, boolean> | null {
  try { return JSON.parse(window.localStorage.getItem(KEY(id)) ?? "null") as Record<string, boolean> | null; } catch { return null; }
}

export function PrereqCard({ view, busy, onCheck, onOpenConnection }: { view: BuildView; busy: boolean; onCheck: () => void; onOpenConnection: () => void }) {
  const bad = view.prereqs.filter((r) => r.state === "missing").length;
  const choose = view.prereqs.filter((r) => r.state === "decide").length;
  const unread = view.prereqs.filter((r) => r.state === "unread").length;
  const head = !view.read_at ? pill("Not checked", "neutral") : bad ? pill(`${bad} missing`, "bad") : choose ? pill(`${plural(choose, "choice")} to make`, "warn") : unread ? pill(`${unread} not read`, "warn") : pill("Ready", "ok");
  return (
    <section className={s.card} aria-label="Prerequisites">
      <div className={s.cardHead}>
        <h2>Prerequisites</h2><InfoTip label="Prerequisites">{TIPS.prereqs}</InfoTip>
        <span style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
          {head}
          <Button size="sm" loading={busy} disabled={busy || !view.connected} onClick={onCheck}>{view.read_at ? "Check again" : "Check D365"}</Button>
        </span>
      </div>
      {!view.connected ? (
        <div className={m.lvlRow}><span className={m.what}><b>Connect the new system first</b></span><Button size="sm" onClick={onOpenConnection}>Connect</Button></div>
      ) : view.prereqs.length ? (
        view.prereqs.map((r) => (
          <div key={r.id} className={m.lvlRow}>
            <span className={m.what}><b>{r.label}</b>{r.detail ? <small>{r.detail}</small> : null}</span>
            {pill(CHECK_STATE[r.state].label, CHECK_STATE[r.state].tone)}
          </div>
        ))
      ) : null}
    </section>
  );
}

export function LevelStack({ id, view, onOpen, onMark, busy }: { id: string; view: BuildView; onOpen: (module: string) => void; onMark: (level: string, done: boolean) => void; busy: boolean }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const saved = readOpen(id);
    if (saved) { setOpen(saved); return; }
    const first = view.levels.find((l) => l.status !== "done");
    setOpen(first ? { [first.id]: true } : {});
    // Only the first time: after that the user's choice stands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const toggle = (level: string) => {
    const next = { ...open, [level]: !open[level] };
    setOpen(next);
    try { window.localStorage.setItem(KEY(id), JSON.stringify(next)); } catch { /* remembering is a convenience */ }
  };
  // As D365 draws it: the top level first and the core at the bottom. Work goes bottom up, and the core is built first.
  return (
    <section className={s.card} aria-label="Build order">
      <div className={s.cardHead}><h2>Build order</h2><InfoTip label="Build order">{TIPS.levels}</InfoTip><span className={`${s.muted} ${s.r}`} style={{ marginLeft: "auto" }}>Core first</span></div>
      <div className={m.stack}>
        {[...view.levels].reverse().map((l) => {
          const st = LEVEL_STATE[l.status];
          const panel = `lvl-${l.id}`;
          const isOpen = !!open[l.id];
          return (
            <div key={l.id} className={m.lvl} data-locked={!!l.lock}>
              <button type="button" className={m.lvlHead} aria-expanded={isOpen} aria-controls={panel} onClick={() => toggle(l.id)}>
                <span className={m.lvlNo} data-state={l.status}>{l.id}</span>
                <span><b>{l.label}</b><small>{l.note}</small></span>
                <span className={m.pillCol} style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {pill(st.label, st.tone)}
                  {l.lock ? pill(l.lock, "warn") : null}
                </span>
                <span className={m.chev} data-open={isOpen} aria-hidden="true">›</span>
              </button>
              {isOpen ? (
                <div id={panel} className={m.lvlBody}>
                  {l.rows.map((r) => (
                    <div key={r.id} className={m.lvlRow}>
                      <span className={m.what}><b>{r.label}</b>{r.detail ? <small>{r.detail}</small> : null}</span>
                      {pill(CHECK_STATE[r.state].label, CHECK_STATE[r.state].tone)}
                    </div>
                  ))}
                  {l.modules.map((x) => (
                    <div key={x.id} className={m.lvlMod}>
                      <button type="button" className={m.modBtn} disabled={!x.available} onClick={() => onOpen(x.id)} aria-label={`${x.label}, ${CARD_STATE[x.state].label}`}><b>{x.label}</b></button>
                      {pill(CARD_STATE[x.state].label, CARD_STATE[x.state].tone)}
                    </div>
                  ))}
                  {l.id !== "L1" ? (
                    <label className={m.pre}>
                      <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <input type="checkbox" checked={l.marked} disabled={busy} onChange={(e) => onMark(l.id, e.target.checked)} />
                        <span>Done in D365</span><InfoTip label="Done in D365">{TIPS.levelMark}</InfoTip>
                      </span>
                    </label>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
