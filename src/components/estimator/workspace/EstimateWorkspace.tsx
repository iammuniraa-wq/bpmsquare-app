"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import { ESTIMATE_TIPS } from "@/lib/estimator/tips";
import { useCurrency } from "@/lib/tenant-context";
import { moneyFormatter } from "@/lib/currency";
import { alternativesInput } from "@/lib/estimator/quoteLines";
import { shiftOptions } from "@/lib/estimator/preview";
import { marksForRef } from "@/lib/estimator/pieceInfo";
import { getGeometry } from "@/lib/estimator/geometry";
import { resolveVisuals, sameVisuals } from "@/lib/estimator/visuals";
import { toParams } from "@/components/estimator/InputsForm";
import AccountPicker from "@/components/estimator/AccountPicker";
import type { AccountOption, ContactOption } from "@/components/estimator/AccountPicker";
import AboutCard from "./AboutCard";
import AccountPrompt from "./AccountPrompt";
import Collapsible from "./Collapsible";
import CustomerDetails from "./CustomerDetails";
import CustomerPreview from "./CustomerPreview";
import EmailIntake from "./EmailIntake";
import PriceCard from "./PriceCard";
import QuoteActions from "./QuoteActions";
import type { DealLineLink } from "@/lib/estimator/dealLine";
import SenderCard from "./SenderCard";
import VisualStack from "./VisualStack";
import { fenceViewOf } from "@/lib/estimator/fenceView";
import { buildStrip, customerStrip } from "@/lib/estimator/visualStrip";
import { opensWithDefaults } from "./layoutKind";
import { pictureFor } from "./picture";
import { EstimateFocusContext } from "./focus";
import { carriedUnitCosts, isDirty, shownBlank, shownFromPreview } from "./shown";
import { useEstimateActions } from "./useEstimateActions";
import { useEstimateDraft } from "./useEstimateDraft";
import type { DraftInit } from "./useEstimateDraft";
import { useLivePreview } from "./useLivePreview";
import { sameModel, useStable } from "./stable";
import HeadlineStrip from "@/components/estimator/scenarios/HeadlineStrip";
import type { ScenarioHost } from "@/components/estimator/scenarios/ScenarioLab";
import { hasScenarioTab } from "@/lib/estimator/scenarioView";
import type { ShownData, WorkspaceTemplate } from "./types";
import type { PriceView } from "@/lib/estimator/preview";
import type { ScheduleQty } from "@/lib/estimator/compute";

/** What a saved estimate brings: its stored figures, which win until the person edits. */
export type SavedEstimate = {
  id: string;
  locked: boolean;
  quote: { id: string; ref: string; status: string } | null;
  accountId: string;
  contactId: string;
  storedParams: Record<string, number | string | boolean>;
  storedMargin: number;
  templateOutdated: boolean;
  view: PriceView;
  shown: ShownData;
  unitCosts: Record<string, number>;
  schedule: ScheduleQty[];
};

export type WorkspaceProps = {
  templates: WorkspaceTemplate[];
  init: DraftInit;
  vatPct: number;
  accounts: AccountOption[];
  contacts: ContactOption[];
  canEdit: boolean;
  canQuote: boolean;
  quoteUnavailable: string | null;
  /** The estimate belongs to a tender deal: no Create quote (the BOQ is the end of the road) and the email source starts closed. */
  fromTender?: boolean;
  /** Opened from a deal line (checked against this workspace on the server): the main action prices that line. Never set for a tender estimate. */
  dealLine?: DealLineLink | null;
  saved?: SavedEstimate;
  /** A bill-of-materials code to light up on arrival (old ?line= links). */
  initialHighlight?: string | null;
  /** Arrived from "start from the customer's email": the AI chooses the template when the email is read. */
  emailFirst?: boolean;
  /** The internal sections under the page, given the figures being shown. */
  renderInternal?: (shown: ShownData, template: WorkspaceTemplate | null, scenarios: ScenarioHost | null) => React.ReactNode;
  /**
   * The record's tabs: the strip to draw above the page, and whether the working page itself (inputs, model, price) is the tab on show.
   * While another tab is open the working page is hidden, not unmounted, so nothing typed or pasted is lost by looking at another tab.
   */
  tabs?: (template: WorkspaceTemplate | null) => { strip: React.ReactNode; main: boolean };
  /** Something on another tab points at the working page ("Show in 3D"): bring its tab back. */
  onShowMain?: () => void;
};

/**
 * The one working page for a new and a saved estimate: the customer's email, the
 * plain inputs, the exact model and the price (with the one cost breakdown) side by
 * side, and one action. The secondary sections are the record's other tabs. It
 * recomputes as the person types (pure code in the browser, or the debounced
 * preview route for catalogue-priced templates) and saves nothing until a button
 * is pressed. A saved estimate shows its stored figures until it is edited.
 */
export default function EstimateWorkspace(p: WorkspaceProps) {
  const { saved } = p;
  const cur = useCurrency();
  const money = useMemo(() => moneyFormatter(cur, { maximumFractionDigits: 0 }), [cur]);
  const draft = useEstimateDraft(p.templates, p.init);
  const t = draft.template;
  const [accounts, setAccounts] = useState(p.accounts);
  const [contacts, setContacts] = useState(p.contacts);
  // A customer that is already known (the tender's own account, a copy, the sender of an Inbox email) is not asked for again: the block starts closed.
  const [customerOpen, setCustomerOpen] = useState(!p.init.accountId);
  const customerSummary = [accounts.find((a) => a.id === draft.accountId)?.name, contacts.find((c) => c.id === draft.contactId)?.name].filter(Boolean).join(" · ");
  const [highlightCode, setHighlightCode] = useState<string | null>(p.initialHighlight ?? null);
  const locked = !!saved?.locked;
  const editable = p.canEdit && !locked;
  // "Source: start from an email" is closed when the estimate came from a tender or already has lines, and remembers what the person chose.
  const hasLines = (saved?.view.sections.length ?? 0) > 0;
  const sourceKey = `est.fold.source.${saved?.id ?? "new"}`;
  const [sourceOpen, setSourceOpen] = useState(!!p.emailFirst || (!p.fromTender && !hasLines));
  useEffect(() => {
    try { const v = window.localStorage.getItem(sourceKey); if (v === "1" || v === "0") setSourceOpen(v === "1"); } catch { /* storage can be blocked */ }
  }, [sourceKey]);
  const toggleSource = (open: boolean) => {
    setSourceOpen(open);
    try { window.localStorage.setItem(sourceKey, open ? "1" : "0"); } catch { /* storage can be blocked */ }
  };

  const params = useMemo(() => (t ? toParams(t.inputs, draft.values) : {}), [t, draft.values]);
  const dirty = saved ? isDirty(saved.storedParams, params, saved.storedMargin, draft.margin) : true;
  const live = useLivePreview({
    template: t, values: draft.values, margin: draft.margin, vatPct: p.vatPct,
    fixedUnitCosts: carriedUnitCosts(saved, params), schedule: saved?.schedule,
  });
  const act = useEstimateActions({ draft, savedId: saved?.id, savedAccountId: saved?.accountId, savedContactId: saved?.contactId, dirty, dealLine: p.fromTender ? null : p.dealLine ?? null });

  const showStored = !!saved && !dirty;
  const preview = live.preview;
  // A new estimate opens blank: no villa and no price until the person starts.
  const blank = !saved && !draft.started && !opensWithDefaults(t?.geometry);
  const view = showStored ? saved.view : blank ? null : preview?.view ?? null;
  // A blank new estimate still draws the model its starting sizes give (no save needed), but shows no price and no cost lines until the person starts.
  const shown = useMemo(() => (showStored ? saved.shown : blank ? shownBlank(preview) : shownFromPreview(preview)), [showStored, saved, preview, blank]);
  const options = showStored && preview ? shiftOptions(preview.options, saved.view.total - preview.view.total) : blank ? null : preview?.options ?? null;
  const altKey = t ? alternativesInput(t.inputs)?.key : undefined;
  // The picture: the trade's own model, else the massing drawn from the inputs. The model and the visuals keep their identity
  // while their content is unchanged, so picking a colour repaints the 3D view without rebuilding it.
  const pictureNow = useMemo(() => pictureFor(t, shown.model, params, shown.lines), [t, shown.model, shown.lines, params]);
  const stableModel = useStable(pictureNow.model, sameModel);
  const picture = useMemo(() => (stableModel ? { ...pictureNow, model: stableModel } : pictureNow), [pictureNow, stableModel]);
  const fenceView = useMemo(() => (t && picture.kind === "fence" ? fenceViewOf(picture.model, t.inputs, params) : null), [t, picture, params]);
  const strip = useMemo(() => buildStrip(shown.totals, shown.lines), [shown.totals, shown.lines]);

  // Design attributes: the chosen options paint the model's slots.
  const slots = t ? getGeometry(t.geometry)?.slots ?? picture.model?.slots : undefined;
  const visualsNow = useMemo(() => (t && slots ? resolveVisuals(slots, t.inputs, draft.values) : undefined), [t, slots, draft.values]);
  const visuals = useStable(visualsNow, sameVisuals);

  const marks = useMemo(() => {
    const line = highlightCode ? picture.lines.find((l) => l.code === highlightCode) : null;
    return line && picture.model ? marksForRef(line.element_ref, picture.model.pieces) : undefined;
  }, [highlightCode, picture]);
  const { onShowMain } = p;
  const show = useCallback((code: string) => {
    setHighlightCode(code);
    onShowMain?.();
    // After the tab is back on show, so there is something to scroll to.
    requestAnimationFrame(() => document.getElementById("villa")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  }, [onShowMain]);

  const blocked = !view ? "Fill in the details to see a price."
    : preview && !preview.complete && !showStored
      ? (live.status === "pricing" ? "Waiting for the catalogue prices."
        : live.unresolved.length > 0 ? `No product in your catalogue matches the item number for: ${live.unresolved.join(", ")}.`
        : "Some items have no cost in the catalogue yet, so this cannot be quoted.")
      : view.problems[0] ?? null;
  const issue = live.issues[0]?.message ?? act.issues[0]?.message;
  const tabs = p.tabs?.(t);
  const marginNum = draft.margin.trim() === "" ? 0 : Number(draft.margin);
  const scenarioUnitCosts = carriedUnitCosts(saved, params);
  const scenarioSchedule = saved?.schedule;
  const { setValue: setDraftValue, setMargin: setDraftMargin } = draft;
  const scenarios = useMemo<ScenarioHost | null>(() => (!t ? null : {
    params, margin: Number.isFinite(marginNum) ? marginNum : 0, vatPct: p.vatPct, unitCosts: scenarioUnitCosts, schedule: scenarioSchedule, canApply: editable,
    apply: (values, margin) => {
      for (const [k, v] of Object.entries(values)) setDraftValue(k, v);
      if (margin !== null) setDraftMargin(margin);
    },
  }), [t, params, marginNum, p.vatPct, scenarioUnitCosts, scenarioSchedule, editable, setDraftValue, setDraftMargin]);
  const mainHidden = !!tabs && !tabs.main;

  return (
    <EstimateFocusContext.Provider value={{ highlightCode, show }}>
      <div className="est-stack">
        {tabs?.strip}
        <div className="est-stack" hidden={mainHidden}>
        {!saved && (
          <Card padding={16}>
            {/* The "i" is a button, so it sits beside the toggle, never inside it. */}
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button type="button" aria-expanded={customerOpen} aria-controls="est-customer-body" onClick={() => setCustomerOpen((o) => !o)} data-guide="estimate.customer"
                style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0, minHeight: 28, boxSizing: "border-box" }}>
                <span className="bpm-t-label">Customer</span>
                <span className="bpm-t-help" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {customerSummary || "Not chosen yet"}
                </span>
                <span aria-hidden style={{ transition: "transform .15s", transform: customerOpen ? "rotate(180deg)" : "none" }}>▾</span>
              </button>
              <InfoTip label="Customer">{p.fromTender && p.init.accountId ? ESTIMATE_TIPS.customerTender : ESTIMATE_TIPS.customer}</InfoTip>
            </div>
            {customerOpen && (
              <div id="est-customer-body" style={{ marginTop: 10 }}>
                <AccountPicker accounts={accounts} contacts={contacts} accountId={draft.accountId} contactId={draft.contactId}
                  onAccount={draft.setAccountId} onContact={draft.setContactId} disabled={!editable || act.busy !== null} />
                {editable && draft.sender && !draft.accountId && (
                  <SenderCard sender={draft.sender} accounts={accounts} contacts={contacts} disabled={act.busy !== null}
                    onUse={(a, c) => { draft.setAccountId(a); draft.setContactId(c); }}
                    onAccountCreated={(a) => setAccounts((l) => [...l, a])}
                    onContactCreated={(c) => setContacts((l) => [...l, c])} />
                )}
              </div>
            )}
          </Card>
        )}
        {editable && t && (
          <Collapsible id="source" title="Source: start from an email" open={sourceOpen} onToggle={toggleSource}>
            <EmailIntake templates={p.templates} template={t} autoPick={!!p.emailFirst} onTemplate={draft.pickTemplate} onApply={draft.applyProposal} initialText={draft.brief} emailId={draft.sourceEmailId} />
          </Collapsible>
        )}
        {locked && <div className="est-note" role="status">This estimate has a quote, so it is locked. To revise it, make a copy from the ⋯ menu.</div>}
        {!t && <Card padding={16}><div className="bpm-t-help">This estimate&apos;s template was deleted, so its inputs can&apos;t be shown or recalculated. Its lines and totals are kept as they were.</div></Card>}

        {t && hasScenarioTab(t) && !blank && <HeadlineStrip shown={shown} />}
        <div className="est-grid">
          {t && (
            <div id="about" style={{ scrollMarginTop: 80, minWidth: 0 }}>
            <AboutCard draft={draft} issues={[...live.issues, ...act.issues]} disabled={!editable || act.busy !== null} showCustomer={!saved}
              extra={!saved ? <CustomerDetails draft={draft} disabled={act.busy !== null} /> : undefined}>
              {saved && saved.templateOutdated && editable && !dirty && (
                <div className="est-warn" style={{ marginTop: 12 }}>
                  The template has changed since this estimate was calculated.{" "}
                  <Button size="sm" variant="secondary" loading={act.busy === "recalc"} onClick={act.recalculate}>Recalculate with the current template</Button>
                </div>
              )}
              {saved && editable && dirty && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
                  <Button variant="primary" size="sm" loading={act.busy === "save"} disabled={act.busy !== null || !!live.issues.length} onClick={act.saveChanges}>Save changes</Button>
                  <Button variant="secondary" size="sm" disabled={act.busy !== null} onClick={draft.reset}>Discard changes</Button>
                </div>
              )}
            </AboutCard>
            </div>
          )}
          <div className="est-stack" style={{ gridColumn: t ? undefined : "1 / -1" }}>
            <VisualStack picture={picture} fenceView={fenceView} rates={t?.rates ?? []} money={money} highlightMarks={marks} visuals={visuals}
              note={highlightCode && marks && marks.length > 0 ? `Lighting up the ${marks.length} pieces of the line "${highlightCode}".` : undefined}
              onUsePattern={editable && t ? (n) => { const o = t.inputs.find((i) => i.key === "pattern")?.options?.find((x) => x.value === n); if (o) draft.setValue("pattern", o.key); } : undefined} />
            <div id="price-card" style={{ scrollMarginTop: 80, minWidth: 0 }}>
            <PriceCard view={view} options={options} money={money} unpriced={strip?.unpriced}
              onPickOption={editable && altKey ? (k) => draft.setValue(altKey, k) : undefined}
              state={{ status: showStored ? "ready" : live.status, catalogue: live.catalogue, unsaved: !!saved && dirty, issue, notes: showStored ? [] : live.notes }}>
              {act.needAccount && !saved?.quote && (
                <div style={{ marginBottom: 12 }}>
                  <AccountPrompt accounts={accounts} contacts={contacts} accountId={draft.accountId} contactId={draft.contactId} customer={draft.customer}
                    onAccount={draft.setAccountId} onContact={draft.setContactId} onCreated={(a) => setAccounts((l) => [...l, a])}
                    onContinue={(id) => { draft.setAccountId(id); void act.createQuote(id); }} onCancel={() => act.setNeedAccount(false)} />
                </div>
              )}
              <QuoteActions quote={saved?.quote ?? null} canQuote={p.canQuote && p.canEdit} quoteUnavailable={p.quoteUnavailable} forTender={!!p.fromTender} dealLine={p.dealLine ?? null} canUseOnLine={p.canEdit && !locked} onUseOnLine={() => void act.useOnDealLine()} blocked={blocked} blockedShown={!view}
                busy={act.busy} isNew={!saved} error={act.error} onCreate={() => void act.createQuote()} onSaveDraft={() => void act.saveDraft()} />
            </PriceCard>
            </div>
          </div>
        </div>

        {saved?.quote && view && view.sections.length > 0 && (
          <CustomerPreview view={saved.view} options={options} money={money} customer={draft.customer || ""} quote={saved.quote} strip={t?.customer_visible ? customerStrip(strip) : null} />
        )}
        </div>
        {p.renderInternal?.(shown, t, scenarios)}
      </div>
    </EstimateFocusContext.Provider>
  );
}
