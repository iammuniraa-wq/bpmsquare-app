"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ROUTES } from "@/lib/constants";
import { OPPORTUNITY_SOURCES, OPPORTUNITY_SOURCE_LABEL } from "@/lib/sales/opportunity";
import { TENDER_PORTALS, TENDER_PORTAL_LABEL, suggestedTenderTitle } from "@/lib/tender/rules";
import { useCurrency, useRichUi } from "@/lib/tenant-context";
import Button from "@/components/ui/Button";
import { TENDER_TIPS } from "@/lib/tender/tips";
import { READ_TIPS } from "@/lib/tender/read/tips";
import ObjectFormPage from "@/components/page/ObjectFormPage";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import { Input, Select } from "@/components/ui/Input";
import TopAlert from "@/components/ui/TopAlert";
import TenderPackageReader, { type ReadResult } from "@/components/tender/read/TenderPackageReader";
import TenderReadReview from "@/components/tender/read/TenderReadReview";
import { matchAccount, tenderDescription, type LineLanguage } from "@/lib/tender/read/proposal";

/** The browser's datetime-local value for an instant, in the person's own time. */
function localInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/**
 * New tender: the account and the deal's title, then what a tender starts with (number, issuer, portal, bid end date, source), plus
 * an optional contact and expected value. The deal and its tender details are made together by POST /api/opportunities/tender;
 * everything else is filled in on the deal.
 *
 * "Read tender package" (owner decision 2026-12-13) sits on top: AI reads the client's documents and fills these fields, and proposes the
 * BOQ lines and the terms. A person checks them; Save creates the deal, then saves the kept lines as its Bill of quantities.
 */
export default function NewTenderForm({ accounts: initialAccounts, contacts = [] }: { accounts: { id: string; name: string }[]; contacts?: { id: string; name: string; account_id: string }[] }) {
  const router = useRouter();
  const cur = useCurrency();
  // Rich theme: one card title each, the reader folded away, four rarely needed fields behind "More" (same fields, same POST).
  const rich = useRichUi();
  const [readOpen, setReadOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [form, setForm] = useState({ account_id: "", title: "", contact_id: "", amount: "", tender_no: "", issuer_name: "", portal: "", closing_at: "", source: "direct" });
  const [titleEdited, setTitleEdited] = useState(false);
  const [accounts, setAccounts] = useState(initialAccounts);
  const [read, setRead] = useState<ReadResult | null>(null);
  // Fields the reader filled in are never hidden.
  const showMore = !rich || moreOpen || !!read;
  const [kept, setKept] = useState<Set<number>>(new Set());
  const [language, setLanguage] = useState<LineLanguage>("original");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const accountName = accounts.find((a) => a.id === form.account_id)?.name ?? "";
  const title = titleEdited ? form.title : suggestedTenderTitle({ issuer: form.issuer_name, accountName });
  const accountContacts = contacts.filter((x) => x.account_id === form.account_id);
  const readIssuer = read?.proposal.tender.issuer?.value ?? "";
  const issuerUnmatched = !!read && !!readIssuer && !form.account_id && !matchAccount(accounts, readIssuer);

  function onRead(r: ReadResult) {
    const t = r.proposal.tender;
    const match = matchAccount(accounts, t.issuer?.value);
    const portal = t.portal?.value === "etimad" ? "other" : t.portal?.value ?? "";
    setForm((f) => ({
      ...f,
      account_id: f.account_id || match?.id || "",
      title: t.title?.value ?? f.title,
      tender_no: t.tender_no?.value ?? f.tender_no,
      issuer_name: t.issuer?.value ?? f.issuer_name,
      portal: portal || f.portal,
      closing_at: t.closing_at ? localInput(t.closing_at.value) : f.closing_at,
    }));
    if (t.title) setTitleEdited(true);
    setKept(new Set(r.proposal.boq.lines.map((_, i) => i)));
    setLanguage("original");
    setRead(r);
  }

  async function createIssuerAccount() {
    setMaking(true); setError("");
    const res = await fetch("/api/accounts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: readIssuer.slice(0, 200), type: "prospect" }) });
    const j = await res.json().catch(() => ({}));
    setMaking(false);
    if (!res.ok || !j.id) { setError(`The account could not be created: ${j.error ?? "try again"}. Pick an existing account instead.`); return; }
    setAccounts((cur) => [...cur, { id: j.id, name: j.name }].sort((a, b) => a.name.localeCompare(b.name)));
    setForm((f) => ({ ...f, account_id: j.id, contact_id: "" }));
  }

  /** The kept lines saved as the new deal's BOQ; true when there were none to save or they saved. */
  async function saveLines(id: string): Promise<boolean> {
    if (!read || kept.size === 0) return true;
    const lines = read.proposal.boq.lines.filter((_, i) => kept.has(i));
    const res = await fetch(`/api/opportunities/${id}/boq/read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines, language, source_name: read.packageName }) });
    if (res.ok) return true;
    const j = await res.json().catch(() => ({}));
    setError(`The tender was created, but its BOQ lines were not saved: ${j.error ?? "the request failed"}. Press Save to try the lines again.`);
    return false;
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.account_id) { setError("Pick the account"); return; }
    if (!title.trim()) { setError("Give the tender a title"); return; }
    if (form.amount.trim() && !(Number(form.amount) >= 0)) { setError("The expected value must be a number, zero or more"); return; }
    setError("");
    startTransition(async () => {
      if (createdId) {
        if (await saveLines(createdId)) router.push(`${ROUTES.pipelineDetail(createdId)}?tab=boq`);
        return;
      }
      // The browser's datetime-local value has no zone: read it as the person's own time and send the instant.
      const closing = form.closing_at ? new Date(form.closing_at) : null;
      if (closing && Number.isNaN(closing.getTime())) { setError("The bid end date is not a valid date and time"); return; }
      const res = await fetch("/api/opportunities/tender", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account_id: form.account_id, source: form.source, title: title.trim(),
          contact_id: form.contact_id || undefined, amount: form.amount.trim() ? Number(form.amount) : undefined,
          description: read ? tenderDescription(read.proposal, read.names) : undefined,
          tender: {
            tender_no: form.tender_no, issuer_name: form.issuer_name, portal: form.portal || null,
            closing_at: closing ? closing.toISOString() : null,
          },
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? "Could not create the tender"); return; }
      if (read && kept.size > 0) {
        setCreatedId(j.id);
        if (!(await saveLines(j.id))) return;
        router.push(`${ROUTES.pipelineDetail(j.id)}?tab=boq`);
        return;
      }
      router.push(ROUTES.pipelineDetail(j.id));
    });
  }

  return (
    <ObjectFormPage
      backHref={`${ROUTES.pipeline}?tab=tenders`}
      backLabel="Tenders"
      title="New tender"
      onSubmit={submit}
      saving={pending}
      saveLabel={createdId ? "Save the BOQ lines" : "Save"}
      maxWidth={720}
    >
      <TopAlert message={error} guide="tender.new.alert" />
      {rich && !read && !readOpen && (
        <div><Button variant="secondary" style={{ minHeight: 44 }} data-guide="tender.read.open" onClick={() => setReadOpen(true)}>Read the tender package (optional)</Button></div>
      )}
      {(!rich || read || readOpen) && <Card padding={18} title={rich ? "Read the tender package" : read ? "Read from the tender package" : "Read tender package"} info={READ_TIPS.reader}>
        {read
          ? <>
              <TenderReadReview result={read} kept={kept} language={language} onLanguage={setLanguage}
                onToggle={(i) => setKept((cur) => { const n = new Set(cur); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />
              {!createdId && <button type="button" onClick={() => setRead(null)} style={{ marginTop: 10, minHeight: 44, background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--blueink)", fontSize: 12.5 }} data-guide="tender.read.again">Read other documents</button>}
            </>
          : <TenderPackageReader onRead={onRead} onError={setError} />}
      </Card>}
      <Card padding={18} title={rich ? "Tender" : "New tender"} info={TENDER_TIPS.newTender}>
        <div className="fg2">
          <Field label="Account" required guide="tender.field.account">
            <Select value={form.account_id} onChange={(e) => { const v = e.target.value; setForm((f) => ({ ...f, account_id: v, contact_id: "" })); }} autoFocus>
              <option value="">— Select account —</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
            {issuerUnmatched && (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 6, fontSize: 12.5, color: "var(--amberink)" }}>
                <span dir="auto">No account named {readIssuer}.</span>
                <button type="button" disabled={making} onClick={() => void createIssuerAccount()} data-guide="tender.read.create_account"
                  style={{ minHeight: 36, background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--blueink)", fontSize: 12.5 }}>
                  {making ? "Creating…" : "Create it"}
                </button>
              </div>
            )}
          </Field>
          <Field label="Title" required info={TENDER_TIPS.title} guide="tender.field.title">
            <Input value={title} onChange={(e) => { setTitleEdited(true); setForm((f) => ({ ...f, title: e.target.value })); }} maxLength={200} placeholder="e.g. Saudi Aramco tender" />
          </Field>
          {showMore && <Field label="Contact" info={TENDER_TIPS.contact} guide="tender.field.contact">
            <Select value={form.contact_id} onChange={set("contact_id")} disabled={!form.account_id}>
              <option value="">{!form.account_id ? "— Pick the account first —" : accountContacts.length ? "— Not set —" : "— No contacts on this account —"}</option>
              {accountContacts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
          </Field>}
          <Field label={`Expected value (${cur.code})`} info={TENDER_TIPS.expectedValue} guide="tender.field.amount">
            <Input type="number" inputMode="decimal" min={0} step="any" value={form.amount} onChange={set("amount")} placeholder="Optional" />
          </Field>
          <Field label="Client tender number" info={TENDER_TIPS.tenderNo} guide="tender.field.tender_no">
            <Input value={form.tender_no} onChange={set("tender_no")} maxLength={60} placeholder="e.g. ARB-4400123" />
          </Field>
          {showMore && <Field label="Issuer" info={TENDER_TIPS.issuer} guide="tender.field.issuer">
            <Input value={form.issuer_name} onChange={set("issuer_name")} maxLength={200} placeholder="e.g. Saudi Aramco" />
          </Field>}
          {showMore && <Field label="Portal" info={TENDER_TIPS.portal} guide="tender.field.portal">
            <Select value={form.portal} onChange={set("portal")}>
              <option value="">— Not set —</option>
              {TENDER_PORTALS.map((p) => <option key={p} value={p}>{TENDER_PORTAL_LABEL[p]}</option>)}
            </Select>
          </Field>}
          <Field label="Bid end date" info={TENDER_TIPS.closing} guide="tender.field.closing">
            <Input type="datetime-local" value={form.closing_at} onChange={set("closing_at")} />
          </Field>
          {showMore && <Field label="Source" info={TENDER_TIPS.source} guide="tender.field.source">
            <Select value={form.source} onChange={set("source")}>
              {OPPORTUNITY_SOURCES.map((s) => <option key={s} value={s}>{OPPORTUNITY_SOURCE_LABEL[s]}</option>)}
            </Select>
          </Field>}
        </div>
        {!showMore && <div style={{ marginTop: 8 }}><Button variant="quiet" style={{ minHeight: 44 }} data-guide="tender.new.more" onClick={() => setMoreOpen(true)}>More: contact, issuer, portal, source</Button></div>}
      </Card>
    </ObjectFormPage>
  );
}
