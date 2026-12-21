"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AccessMode, SourceType, TargetType } from "../contract";
import { SOURCE_INFO, SOURCE_TYPES, TARGET_INFO, TARGET_TYPES } from "../contract";
import { Button, Field, InfoTip, Input } from "../host/ui";
import { api, errorText, paths } from "./api";
import { ACCESS } from "./words";
import { TIPS } from "./tips";
import s from "./migration.module.css";

export const defaultName = (source: SourceType, target: TargetType): string => `${SOURCE_INFO[source].label} to ${TARGET_INFO[target].label}`;

function Tiles<T extends string>({ label, options, value, onPick }: { label: string; options: { id: T; title: string; note: string }[]; value: T; onPick: (id: T) => void }) {
  return (
    <div className={s.tiles} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" className={s.tile} aria-pressed={value === o.id} onClick={() => onPick(o.id)}>
          <b>{o.title}</b><small>{o.note}</small>
        </button>
      ))}
    </div>
  );
}

export default function NewMigration() {
  const router = useRouter();
  const [source, setSource] = useState<SourceType>("ax2012");
  const [target, setTarget] = useState<TargetType>("fo");
  const [access, setAccess] = useState<AccessMode>(SOURCE_INFO.ax2012.access[0]);
  const [name, setName] = useState<string | null>(null);
  const [cutover, setCutover] = useState("");
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // "Fresh set-up" arrives with the files route chosen: there is no old system to read.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("way") === "fresh") { setSource("files"); setAccess("files"); setName("Fresh set-up"); setFresh(true); }
  }, []);
  const shownName = name ?? defaultName(source, target);
  const pickSource = (id: SourceType) => { setSource(id); setAccess(SOURCE_INFO[id].access[0]); setFresh(false); };

  const create = async () => {
    if (!shownName.trim()) { setError("Give the migration a name."); return; }
    setBusy(true);
    setError(null);
    try {
      const { id } = await api.createProject({ name: shownName.trim(), kind: "full", source_type: source, target_type: target, access, cutover: cutover || null, start: fresh ? "fresh" : "move" });
      router.push(paths.project(id));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <div className={s.page}>
      <div className={`bpm-page-header ${s.head}`}>
        <div className={s.headMain}>
          <Link className={s.back} href={paths.list} aria-label="Back to the list">←</Link>
          <h1 className="bpm-page-header-title">New migration</h1>
        </div>
        <div className={s.acts}><Button variant="primary" loading={busy} onClick={() => void create()}>Create</Button></div>
      </div>
      <div className={s.spacer} />
      {error ? <div className={`${s.note} ${s.note_bad}`} role="alert"><span>{error}</span></div> : null}

      {/* First, so that what is typed sits beside Create. */}
      <section className={s.card}>
        <div className={s.cardHead}><h2>Name and day</h2></div>
        <div className={s.formRow}>
          <Field label="Name" info={TIPS.name}><Input value={shownName} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Balances as of" info={TIPS.cutover}><Input type="date" value={cutover} onChange={(e) => setCutover(e.target.value)} /></Field>
        </div>
      </section>
      <section className={s.card}>
        <div className={s.cardHead}><h2>From</h2><InfoTip label="From">{TIPS.from}</InfoTip></div>
        <Tiles label="From" value={source} onPick={pickSource} options={SOURCE_TYPES.map((id) => ({ id, title: SOURCE_INFO[id].label, note: SOURCE_INFO[id].note }))} />
      </section>
      <div className={s.pair}>
      <section className={s.card}>
        <div className={s.cardHead}><h2>To</h2><InfoTip label="To">{TIPS.to}</InfoTip></div>
        <Tiles label="To" value={target} onPick={setTarget} options={TARGET_TYPES.map((id) => ({ id, title: TARGET_INFO[id].label, note: TARGET_INFO[id].note }))} />
      </section>
      <section className={s.card}>
        <div className={s.cardHead}><h2>How we read the old system</h2><InfoTip label="How we read the old system">{TIPS.access}</InfoTip></div>
        <Tiles label="How we read the old system" value={access} onPick={setAccess} options={SOURCE_INFO[source].access.map((id) => ({ id, title: ACCESS[id].label, note: ACCESS[id].note }))} />
      </section>
      </div>
    </div>
  );
}
