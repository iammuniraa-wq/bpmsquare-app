"use client";

import { useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import StatTile from "@/components/ui/StatTile";
import TopAlert from "@/components/ui/TopAlert";
import { ROUTES } from "@/lib/constants";
import { templatesFor, type DueGroup } from "@/lib/quality/today";
import { STAGE_LABEL } from "@/lib/quality/words";
import type { QualityTemplate } from "@/lib/types";
import type { NewCheckPreset } from "./NewCheckPanel";
import { day, Fold, useLoad, useShowAll } from "./shared";
import css from "./Quality.module.css";

type TodayData = {
  date: string; planAvailable: boolean; canEdit: boolean; due: DueGroup[]; templates: QualityTemplate[];
  testsDue: { id: string; ref: string | null; mix_ref: string; age: number; due: string }[];
  rfis: { id: string; ref: string | null; template_name: string; rfi: { no?: string } | null; project_label: string | null }[];
  release: { key: string; label: string; check_id: string; ref: string | null; project_label: string | null; done_at: string }[];
  drafts: { id: string; ref: string | null; template_name: string; check_date: string; place_label: string | null }[];
  ncrs: { open: number; held: number };
};

export default function TodayTab({ onNewCheck, onSample }: { onNewCheck: (preset?: NewCheckPreset) => void; onSample: (id: string) => void }) {
  const { data, error, loading } = useLoad<TodayData>(`/api/quality/today?date=${new Date().toLocaleDateString("en-CA")}`);
  const [picker, setPicker] = useState<string>("");
  const release = useShowAll(data?.release ?? []);
  if (error) return <TopAlert message={error} />;
  if (loading && !data) return <div className={css.muted}>Loading…</div>;
  if (!data) return null;
  const dueCount = data.due.length + data.drafts.length;
  const nothing = !dueCount && !data.testsDue.length && !data.rfis.length && !data.release.length;

  const start = (g: DueGroup, templateId: string) => onNewCheck({ templateId, date: data.date, planned: g.pieces });

  return (
    <div className={css.stack}>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        <StatTile label="Checks due" value={dueCount} />
        <StatTile label="Tests due" value={data.testsDue.length} />
        <StatTile label="RFIs waiting" value={data.rfis.length} />
        <StatTile label="Waiting for release" value={data.release.length} />
        <StatTile label="Open NCRs" value={data.ncrs.open} tone={data.ncrs.open ? "bad" : "neutral"} sub={data.ncrs.held ? `${data.ncrs.held} on hold` : undefined} />
      </div>
      {nothing && (
        <div className={css.card}>
          <EmptyState title="Nothing is due today." action={data.canEdit ? <Button variant="primary" onClick={() => onNewCheck()}>New check</Button> : undefined} />
        </div>
      )}
      {dueCount > 0 && (
        <Fold id="today.checks" title="Checks due" count={dueCount} defaultOpen>
          {data.due.map((g) => {
            const fits = templatesFor(data.templates, g.stage, g.board);
            return (
              <div key={g.key} className={css.listRow}>
                <span className={css.grow}>
                  <strong>{g.mould_name}</strong> · {STAGE_LABEL[g.stage]} · {g.pieces.length} {g.pieces.length === 1 ? "piece" : "pieces"}
                  <span className={css.muted}> {g.pieces.map((p) => p.label).join(", ")}</span>
                </span>
                {!fits.length ? <Link className={css.link} href={`${ROUTES.quality}?tab=templates`}>No template for this stage</Link>
                  : !data.canEdit ? null
                  : picker === g.key ? fits.map((t) => <Button key={t.id} size="sm" onClick={() => start(g, t.id)}>{t.name}</Button>)
                  : <Button size="sm" variant="primary" onClick={() => (fits.length === 1 ? start(g, fits[0].id) : setPicker(g.key))} data-guide="quality.today.start">Start check</Button>}
              </div>
            );
          })}
          {data.drafts.map((d) => (
            <div key={d.id} className={css.listRow}>
              <span className={css.grow}><strong>{d.ref ?? d.template_name}</strong> · {d.template_name} · {day(d.check_date)}{d.place_label ? ` · ${d.place_label}` : ""}</span>
              <Button size="sm" href={ROUTES.qualityCheck(d.id)} data-guide="quality.today.continue">Continue</Button>
            </div>
          ))}
        </Fold>
      )}
      {data.testsDue.length > 0 && (
        <Fold id="today.tests" title="Tests due" count={data.testsDue.length} defaultOpen>
          {data.testsDue.map((t) => (
            <div key={`${t.id}-${t.age}`} className={css.listRow}>
              <span className={css.grow}><strong>{t.ref}</strong> · {t.mix_ref} · {t.age} days · {t.due === data.date ? "due today" : `due ${day(t.due)}`}</span>
              <Button size="sm" onClick={() => onSample(t.id)} data-guide="quality.today.results">Enter results</Button>
            </div>
          ))}
        </Fold>
      )}
      {data.rfis.length > 0 && (
        <Fold id="today.rfis" title="RFIs waiting" count={data.rfis.length}>
          {data.rfis.map((r) => (
            <div key={r.id} className={css.listRow}>
              <span className={css.grow}><strong>{r.rfi?.no ?? r.ref}</strong> · {r.template_name}{r.project_label ? ` · ${r.project_label}` : ""}</span>
              <Button size="sm" href={ROUTES.qualityCheck(r.id)} data-guide="quality.today.answer">Record answer</Button>
            </div>
          ))}
        </Fold>
      )}
      {data.release.length > 0 && (
        <Fold id="today.release" title="Waiting for release" count={data.release.length}>
          {release.shown.map((r) => (
            <div key={r.key} className={css.listRow}>
              <span className={css.grow}><strong>{r.label}</strong>{r.project_label ? ` · ${r.project_label}` : ""} <span className={css.muted}>demoulded {day(r.done_at)}</span></span>
              <Link className={css.link} href={ROUTES.qualityCheck(r.check_id)}>{r.ref ?? "Check"}</Link>
            </div>
          ))}
          {release.more}
        </Fold>
      )}
    </div>
  );
}
