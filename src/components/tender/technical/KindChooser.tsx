"use client";

import { useState } from "react";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import { Input } from "@/components/ui/Input";
import { BID_ASK_LABEL, type BidAsk, type BidSetup, type BidSize, type SetupInput } from "@/lib/tender/technical/types";
import type { suggestKind } from "@/lib/tender/technical/rules";
import { BID_TIPS } from "@/lib/tender/technical/tips";
import { ASK_TILES, SIZE_TILES, previewStages, previewTabs, technicalViews } from "./view";
import { Chip, ErrorLine, Icon, IconDot, type IconName } from "./kit";
import s from "./technical.module.css";

// "What kind of bid is this?": two rows of tiles and a preview that follows the choice. The same form is the Overview's first-time block
// and the "Change" panel. Nothing is saved until the button is pressed.

const ASK_ICON: Record<BidAsk, IconName> = { technical: "doc", commercial: "chart", both: "folder" };
const SIZE_ICON: Record<BidSize, IconName> = { simple: "check", complex: "users" };

function Choice({ icon, title, line, on, suggested, disabled, guide, onPick }: {
  icon: IconName; title: string; line: string; on: boolean; suggested: boolean; disabled: boolean; guide: string; onPick: () => void;
}) {
  return (
    <button type="button" className={s.choice} aria-pressed={on} disabled={disabled} data-guide={guide} onClick={onPick}>
      <span className={s.choiceTop}>
        <IconDot icon={icon} tone="info" />
        {suggested && <Chip tone="ai" label="Suggested" />}
      </span>
      <span style={{ fontSize: 16, fontWeight: 700 }}>{title}</span>
      <span style={{ fontSize: 13, color: "var(--muted)" }}>{line}</span>
    </button>
  );
}

function Preview({ label, items }: { label: string; items: string[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div className={s.label}>{label}</div>
      <div className={s.preview}>{items.map((x) => <span key={x} className={s.previewItem}>{x}</span>)}</div>
    </div>
  );
}

function Hint({ text }: { text: string }) {
  return <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, color: "var(--muted)" }}><span style={{ color: "var(--purple)", display: "inline-flex" }}><Icon name="spark" size={14} /></span>{text}</div>;
}

export default function KindChooser({ setup, suggestion, availableTabs, busy, error, onSave, onCancel }: {
  setup: BidSetup | null;
  suggestion: ReturnType<typeof suggestKind>;
  /** The tabs this deal can have, before the kind of bid hides any. */
  availableTabs: readonly string[];
  busy: boolean;
  error: string;
  onSave: (input: SetupInput) => void;
  onCancel?: () => void;
}) {
  const [ask, setAsk] = useState<BidAsk | null>(setup?.ask ?? suggestion.ask);
  const [size, setSize] = useState<BidSize | null>(setup?.size ?? suggestion.size);
  const [mark, setMark] = useState(setup?.pass_mark != null ? String(setup.pass_mark) : "");
  const markNumber = mark.trim() === "" ? null : Number(mark);
  const markBad = markNumber !== null && !(markNumber >= 0 && Number.isFinite(markNumber));
  const ready = !!ask && !!size && !markBad;

  function save() {
    if (!ask || !size || markBad) return;
    onSave({ ask, size, pass_mark: ask === "commercial" ? setup?.pass_mark ?? null : markNumber, ...(setup ? { supervision_people: setup.supervision_people } : {}) });
  }

  return (
    <div data-guide="tender.bid.kind" style={{ display: "flex", flexDirection: "column", gap: 18, minWidth: 0 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className={s.label}>What does the client ask for?</div>
        <div className={s.tiles2} role="group" aria-label="What does the client ask for?">
          {ASK_TILES.map((t) => <Choice key={t.id} icon={ASK_ICON[t.id]} title={t.title} line={t.line} on={ask === t.id} suggested={suggestion.ask === t.id} disabled={busy} guide={`tender.bid.kind_${t.id}`} onPick={() => setAsk(t.id)} />)}
        </div>
        {suggestion.ask && suggestion.ask_file && <Hint text={`${suggestion.ask_file} points to ${BID_ASK_LABEL[suggestion.ask].toLowerCase()}.`} />}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className={s.label}>How big is it?</div>
        <div className={s.tilesBig} role="group" aria-label="How big is it?">
          {SIZE_TILES.map((t) => <Choice key={t.id} icon={SIZE_ICON[t.id]} title={t.title} line={t.line} on={size === t.id} suggested={suggestion.size === t.id} disabled={busy} guide={`tender.bid.size_${t.id}`} onPick={() => setSize(t.id)} />)}
        </div>
        {suggestion.size && suggestion.reason && <Hint text={`${suggestion.reason}.`} />}
      </div>

      {ask && ask !== "commercial" && (
        <Field label="Pass mark" info={BID_TIPS.passMark} guide="tender.bid.pass_mark" error={markBad ? "Enter a number of points" : undefined} style={{ marginBottom: 0, maxWidth: 220 }}>
          <Input type="number" min="0" inputMode="decimal" value={mark} onChange={(e) => setMark(e.target.value)} />
        </Field>
      )}

      {ask && size && (
        <div data-guide="tender.bid.kind_preview" style={{ display: "flex", flexDirection: "column", gap: 14, padding: 14, border: "1px solid var(--line)", borderRadius: "var(--card-radius)", minWidth: 0 }}>
          <div className={s.bar}>
            <h3 className="bpm-t-section">This tender will show</h3>
            <span className={s.sub}>{ask === "both" ? "Two envelopes at submission" : "One envelope at submission"}</span>
          </div>
          <Preview label="Tabs" items={previewTabs(ask, size, availableTabs)} />
          <Preview label="Stages" items={previewStages(ask, size)} />
          {ask !== "commercial" && <Preview label="Inside Technical bid" items={technicalViews({ size }).map((v) => v.label)} />}
        </div>
      )}

      <ErrorLine message={error} />
      <div className={`${s.actions} ${s.end}`}>
        <InfoTip label="Kind of bid">{BID_TIPS.kind}</InfoTip>
        {onCancel && <Button variant="secondary" disabled={busy} data-guide="tender.bid.kind_cancel" onClick={onCancel}>Cancel</Button>}
        <Button variant="primary" loading={busy} disabled={!ready} data-guide="tender.bid.kind_save" onClick={save}>{setup ? "Save" : "Start the bid"}</Button>
      </div>
    </div>
  );
}

export function KindCard(props: React.ComponentProps<typeof KindChooser>) {
  return <Card title="What kind of bid is this?" info={BID_TIPS.kind} padding={18}><KindChooser {...props} /></Card>;
}
