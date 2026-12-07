"use client";

import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import StatTile from "@/components/ui/StatTile";
import StatusPill from "@/components/ui/StatusPill";
import { GROUP_LABEL, type ExtractGroup } from "@/lib/cad/types";
import type { ExtractionAnswer, ItemView } from "@/lib/cad/view";
import { call } from "./api";
import s from "./Extraction.module.css";

// The proof of an extraction, for every file type: how much of the file was read, how much was not, what kinds of thing were read, and the
// list of what was not read (always visible, the first ten with "Show all"). The numbers come from the extraction's own coverage; a read that
// stored only group counts (a PDF sheet) gives Y = everything found and Z = the not-read group.

export type Proof = { loaded: boolean; hasData: boolean; read: number; total: number; notRead: number; kinds: { id: string; label: string; count: number }[]; items: ItemView[]; readAt: string | null };

const EMPTY: Proof = { loaded: false, hasData: false, read: 0, total: 0, notRead: 0, kinds: [], items: [], readAt: null };
const FIRST = 10;

export function useProof(base: string, reloadKey: unknown): Proof {
  const [proof, setProof] = useState<Proof>(EMPTY);
  useEffect(() => {
    let live = true;
    void (async () => {
      const head = await call<ExtractionAnswer>(`${base}/extraction`, "GET");
      if (!live) return;
      const ex = head.ok ? head.data.extraction : null;
      if (!head.ok || !ex) { setProof({ ...EMPTY, loaded: true }); return; }
      const cov = ex.coverage;
      const groups = ((cov.groups as Record<string, number> | undefined) ?? head.data.counts ?? {}) as Record<string, number>;
      const sum = Object.values(groups).reduce((a, b) => a + (Number(b) || 0), 0);
      const total = cov.total ?? sum;
      const notRead = cov.notRead ?? groups.not_read ?? 0;
      const read = cov.total != null ? (cov.read ?? 0) + (cov.counted ?? 0) : Math.max(0, total - notRead);
      const kinds = Object.entries(groups).filter(([g, n]) => g !== "not_read" && Number(n) > 0).map(([g, n]) => ({ id: g, label: GROUP_LABEL[g as ExtractGroup] ?? g, count: Number(n) }));
      let items: ItemView[] = [];
      if (notRead > 0) {
        const res = await call<ExtractionAnswer>(`${base}/extraction?group=not_read&limit=100`, "GET");
        if (res.ok) items = res.data.items ?? [];
      }
      if (live) setProof({ loaded: true, hasData: true, read, total, notRead, kinds, items, readAt: ex.updated_at });
    })();
    return () => { live = false; };
  }, [base, reloadKey]);
  return proof;
}

const where = (it: ItemView): string => {
  const x = it.source;
  return [x.page ? `page ${x.page}` : null, x.layer ? `layer ${x.layer}` : null, x.handle ? `handle ${x.handle}` : null, x.quote ? `"${x.quote}"` : null].filter(Boolean).join(", ");
};

export default function ProofCard({ proof }: { proof: Proof }) {
  const [all, setAll] = useState(false);
  if (!proof.loaded) return <div className={s.quiet}>Loading</div>;
  if (!proof.hasData) return null;
  const shown = all ? proof.items : proof.items.slice(0, FIRST);
  return (
    <Card title="Proof" info="How much of the file was read, and what was left. Check the list of what was not read before you go on." padding={14} style={{ minWidth: 0 }}>
      <div style={{ display: "grid", gap: 12 }} data-guide="drawings.proof">
        <div className={s.strip}>
          <StatTile label="Read" value={`${proof.read} of ${proof.total}`} tone={proof.notRead === 0 ? "good" : "neutral"} />
          <StatTile label="Not read" value={proof.notRead} tone={proof.notRead > 0 ? "warn" : "good"} />
        </div>
        {proof.kinds.length > 0 && (
          <div className={s.chips} aria-label="What was read">
            {proof.kinds.map((k) => <StatusPill key={k.id} label={`${k.label} ${k.count}`} tone="blue" />)}
          </div>
        )}
        {proof.notRead > 0 && (
          <div>
            <div className={s.sub}>Not read</div>
            <ul className={s.checks} style={{ gap: 6 }}>
              {shown.map((it) => (
                <li key={it.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 0 }}>
                  <span><strong>{it.key}</strong> {it.text_value}</span>
                  {where(it) && <span className={s.quiet} style={{ fontSize: 12, overflowWrap: "anywhere" }}>{where(it)}</span>}
                </li>
              ))}
            </ul>
            {proof.items.length > FIRST && (
              <Button size="sm" variant="quiet" onClick={() => setAll(!all)} data-guide="drawings.proof_show_all">{all ? "Show fewer" : `Show all ${proof.notRead}`}</Button>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
