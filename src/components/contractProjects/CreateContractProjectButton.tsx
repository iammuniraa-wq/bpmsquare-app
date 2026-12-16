"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import InfoTip from "@/components/ui/InfoTip";
import { Input, Select } from "@/components/ui/Input";
import SidePanel from "@/components/ui/SidePanel";
import { ROUTES } from "@/lib/constants";
import { money } from "@/lib/contractProjects/format";
import { PROJECT_TIPS } from "@/lib/contractProjects/tips";
import { useFeel } from "@/components/FeelProvider";
import D365ProjectPicker, { type D365Hit } from "./D365ProjectPicker";

export type QuoteProjectSource = "standard_quote" | "quotation" | "estimate";

const row: React.CSSProperties = { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, fontSize: 13, minHeight: 28 };

/**
 * "Create contract project" on an accepted quote, a won quotation or an estimate whose quote was accepted. One small confirm: the name, a
 * manager and a planned start, with the two numbers that matter (budget lines and contract value) shown, not typed. A second press for a
 * quote that already has a project (another tab, a colleague) opens that project instead of making another.
 */
export default function CreateContractProjectButton({ sourceType, sourceId, defaultName, lineCount, contractValue, currency, members, variant = "secondary", flow = null }: {
  sourceType: QuoteProjectSource;
  sourceId: string;
  defaultName: string;
  lineCount: number;
  contractValue: number;
  currency: string | null;
  members: { user_id: string; name: string | null; email: string | null }[];
  variant?: "primary" | "secondary";
  /** The drawings flow: what moves into the project, and whether the person may pick its D365 project here. */
  flow?: { drawings: number; d365: boolean } | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [f, setF] = useState({ name: defaultName, manager_id: "", planned_start: "" });
  const [d365, setD365] = useState<D365Hit | null>(null);
  const [pick, setPick] = useState(false);
  const { toast } = useFeel();
  const action = flow ? "Create project" : "Create contract project";
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function create() {
    setBusy(true); setError("");
    const res = await fetch("/api/contract-projects", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [`${sourceType}_id`]: sourceId, name: f.name.trim() || undefined, manager_id: f.manager_id || undefined, planned_start: f.planned_start || undefined, d365_project_id: d365?.id }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok && j.d365_error) toast({ text: `The project is made, but D365 is not linked. ${j.d365_error}`, tone: "error" });
    if (res.ok || j.project_id) { router.push(ROUTES.contractProject(j.id ?? j.project_id)); return; }
    setBusy(false);
    setError(j.error ?? "Could not create the contract project");
  }

  return (
    <>
      <Button variant={variant} data-guide="quote.create_project" style={{ minHeight: 44 }} onClick={() => setOpen(true)}>{action}</Button>
      {open && (
        <SidePanel
          title={action}
          subtitle={flow ? undefined : <InfoTip label="Create contract project">{PROJECT_TIPS.fromQuote}</InfoTip>}
          onClose={() => { if (!busy) setOpen(false); }}
          footer={
            <>
              <Button variant="primary" loading={busy} data-guide="quote.create_project.confirm" style={{ minHeight: 44 }} onClick={() => void create()}>{flow ? "Create" : "Create project"}</Button>
              <Button variant="secondary" disabled={busy} style={{ minHeight: 44 }} onClick={() => setOpen(false)}>Cancel</Button>
            </>
          }
        >
          <div data-guide="quote.create_project.panel" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {flow && <p role="note" style={{ margin: 0, fontSize: 14, color: c.ink }}>Comes along: <b>{plural(lineCount, "BOQ line")}</b>{flow.drawings > 0 ? <> and <b>{plural(flow.drawings, "drawing")}</b> from the deal</> : null}.</p>}
            {!flow && <dl style={{ margin: 0, display: "flex", flexDirection: "column", gap: 2 }}>
              <div style={row}><dt style={{ color: c.muted }}>Budget lines</dt><dd style={{ margin: 0, color: c.ink, fontVariantNumeric: "tabular-nums" }}>{lineCount}</dd></div>
              <div style={row}><dt style={{ color: c.muted }}>Contract value</dt><dd style={{ margin: 0, color: c.ink, fontVariantNumeric: "tabular-nums" }}>{money(contractValue, currency)}</dd></div>
            </dl>}
            <Field label="Project name" guide="quote.create_project.name"><Input value={f.name} onChange={set("name")} maxLength={200} /></Field>
            <Field label="Manager" guide="quote.create_project.manager">
              <Select value={f.manager_id} onChange={set("manager_id")}>
                <option value="">— None —</option>
                {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.name ?? m.email ?? m.user_id.slice(0, 8)}</option>)}
              </Select>
            </Field>
            <Field label="Planned start" guide="quote.create_project.start"><Input type="date" value={f.planned_start} onChange={set("planned_start")} /></Field>
            {flow?.d365 && (
              <Field label="D365 project" info="You can also link it later. It is needed before item requirements are sent." guide="quote.create_project.d365" style={{ marginBottom: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44 }}>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 14, color: d365 ? c.ink : c.muted }}>{d365 ? `${d365.id} ${d365.name !== d365.id ? d365.name : ""}` : "Link later"}</span>
                  {d365 && <Button size="sm" variant="quiet" onClick={() => setD365(null)} style={{ minHeight: 40 }}>Clear</Button>}
                  <Button size="sm" aria-expanded={pick} onClick={() => setPick((x) => !x)} style={{ minHeight: 40 }}>{pick ? "Hide the list" : "Choose"}</Button>
                </div>
              </Field>
            )}
            {flow?.d365 && pick && <D365ProjectPicker url="/api/contract-projects/d365-projects" picked={d365?.id ?? null} onPick={(h) => { setD365(h); setPick(false); }} pickLabel="Choose" />}
            {error && <div role="alert" style={{ fontSize: 13, color: "var(--err-ink)" }}>{error}</div>}
          </div>
        </SidePanel>
      )}
    </>
  );
}
