"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import StatusPill from "@/components/ui/StatusPill";
import { autoReadLabel, effectiveState, type AutoReadAnswer, type AutoReadView } from "@/lib/cad/autoRead";
import { CAD_TIPS } from "@/lib/cad/tips";
import { call } from "./api";
import s from "./Extraction.module.css";

// One line on a revision: where the background read of its sheet stands. It reads the state from the server, follows a running read until it
// settles, and offers "Read again" when it failed. Shown nowhere when the workspace has no reading rules, the migration is pending or nothing
// was read automatically.

const POLL_MS = 3000;
const TONE = { reading: "blue", read: "green", failed: "red", skipped: "blue" } as const;

export default function AutoReadLine({ drawingId, revId, fileKey, canRun, onSettled }: { drawingId: string; revId: string; fileKey: string | null; canRun: boolean; onSettled?: () => void }) {
  const base = `/api/drawings/${drawingId}/revisions/${revId}`;
  const [state, setState] = useState<AutoReadView | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const last = useRef<string | null>(null);
  const settled = useRef(onSettled);
  settled.current = onSettled;

  const load = useCallback(async () => {
    const r = await call<AutoReadAnswer>(`${base}/auto-read`, "GET");
    if (!r.ok || !r.data.available) { setHidden(true); return null; }
    const next = effectiveState(r.data.state, Date.now());
    setHidden(false); setState(next);
    if (last.current === "reading" && next && next.status !== "reading") settled.current?.();
    last.current = next?.status ?? null;
    return next;
  }, [base]);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const next = await load();
      if (live && next?.status === "reading") timer = setTimeout(tick, POLL_MS);
    };
    last.current = null;
    void tick();
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [load, fileKey]);

  async function again() {
    setBusy(true);
    setState({ status: "reading", lines: null, message: null, updated_at: new Date().toISOString() }); last.current = "reading";
    await call(`${base}/proposal`, "POST", {});
    setBusy(false);
    await load();
  }

  const label = autoReadLabel(state);
  if (hidden || !state || !label) return null;
  return (
    <span className={s.chips} role="status" aria-live="polite" data-guide="drawings.auto_read">
      <StatusPill label={label} tone={TONE[state.status]} />
      <InfoTip label="Automatic read">{CAD_TIPS.autoRead}</InfoTip>
      {state.status === "failed" && canRun && <Button size="sm" variant="quiet" loading={busy} onClick={again} data-guide="drawings.auto_read_again">Read again</Button>}
    </span>
  );
}
