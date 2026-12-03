"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TechnicalWorkspace } from "@/lib/tender/technical/types";
import { bidFetch } from "./api";

export type BidStore = {
  data: TechnicalWorkspace | null;
  loadError: string;
  reload: () => Promise<void>;
  /** A change the server has already confirmed, shown at once (bulk upload and AI reading report row by row). */
  apply: (change: (w: TechnicalWorkspace) => TechnicalWorkspace) => void;
};

/** The technical bid of one tender, shared by its Overview block and its tabs. Not enabled = nothing is ever requested. */
export function useBidWorkspace(opportunityId: string, enabled: boolean, initial?: TechnicalWorkspace | null): BidStore {
  const [data, setData] = useState<TechnicalWorkspace | null>(initial ?? null);
  const [loadError, setLoadError] = useState("");
  const latest = useRef(0);

  const reload = useCallback(async () => {
    if (!enabled) return;
    const mine = ++latest.current;
    const res = await bidFetch<TechnicalWorkspace>(opportunityId, "");
    if (mine !== latest.current) return;
    if (!res.ok) { setLoadError(res.error); return; }
    setLoadError("");
    setData(res.data);
  }, [opportunityId, enabled]);

  const apply = useCallback((change: (w: TechnicalWorkspace) => TechnicalWorkspace) => { setData((w) => (w ? change(w) : w)); }, []);

  useEffect(() => { if (!initial) void reload(); }, [initial, reload]);

  return { data, loadError, reload, apply };
}
