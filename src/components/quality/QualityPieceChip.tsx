"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import StatusPill from "@/components/ui/StatusPill";
import { ROUTES } from "@/lib/constants";
import { useTenantFeature } from "@/lib/tenant-context";
import { PIECE_STATE_LABEL, PIECE_STATE_TONE } from "@/lib/quality/words";
import type { PieceState } from "@/lib/quality/pieceState";

// What Quality says about a piece, for the screens of other modules. Nothing without the module; an error renders nothing.

type States = Record<string, Record<string, { state: PieceState; reasons: string[] }>>;

async function fetchStates(query: string): Promise<States> {
  try {
    const res = await fetch(`/api/quality/piece-states?${query}`);
    return res.ok ? ((await res.json()).states ?? {}) : {};
  } catch {
    return {};
  }
}

/** The state of one piece, in the production plan's piece panel. */
export default function QualityPieceChip({ itemId, pieceNo, label }: { itemId: string; pieceNo: number; label: string }) {
  const on = useTenantFeature("quality");
  const [loaded, setLoaded] = useState<{ itemId: string; states: States } | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void fetchStates(`element_item_ids=${encodeURIComponent(itemId)}`).then((states) => { if (live) setLoaded({ itemId, states }); });
    return () => { live = false; };
  }, [on, itemId]);
  if (!on || loaded?.itemId !== itemId) return null;
  const found = loaded.states[itemId]?.[String(pieceNo)];
  const state = found?.state ?? "not_checked";
  return (
    <Link href={`${ROUTES.quality}?tab=checks&q=${encodeURIComponent(label)}`} title={found?.reasons.join("; ") || undefined} data-guide="quality.piece.state">
      <StatusPill label={PIECE_STATE_LABEL[state]} tone={PIECE_STATE_TONE[state]} />
    </Link>
  );
}

/** "2 on hold · 5 released" per element item, keyed by its code; items with nothing recorded are left out. */
export function useQualitySummaries(skus: readonly string[]): Record<string, string> {
  const on = useTenantFeature("quality");
  const key = skus.slice(0, 200).map(encodeURIComponent).join(",");
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!on || !key) return;
    let live = true;
    void fetchStates(`skus=${key}`).then((states) => {
      if (!live) return;
      const out: Record<string, string> = {};
      for (const [sku, pieces] of Object.entries(states)) {
        const count = new Map<PieceState, number>();
        for (const p of Object.values(pieces)) if (p.state !== "not_checked") count.set(p.state, (count.get(p.state) ?? 0) + 1);
        if (count.size) out[sku] = [...count].sort(([a]) => (a === "on_hold" ? -1 : 1)).map(([s, n]) => `${n} ${PIECE_STATE_LABEL[s].toLowerCase()}`).join(" · ");
      }
      setSummaries(out);
    });
    return () => { live = false; };
  }, [on, key]);
  return summaries;
}
