"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { c } from "@/lib/theme";
import Button from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import Field from "@/components/ui/Field";
import { Input, Select } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";

type AccountLite = { id: string; name: string };

const SOURCES: { value: string; label: string }[] = [
  { value: "direct", label: "Direct" },
  { value: "oem_referral", label: "OEM Referral" },
  { value: "amc", label: "AMC" },
];

/** "+ New Lead": leads are small enough to be created in a dialog rather than on a page. */
export default function NewLeadButton({ accounts, startOpen = false, startAccountId = null }: { accounts: AccountLite[]; startOpen?: boolean; startAccountId?: string | null }) {
  const router = useRouter();
  // Opened from an account's "New lead" (?new=1&account_id=…): the dialog starts open with that account, if it is one of this workspace's.
  const [open, setOpen] = useState(startOpen);
  const [search, setSearch] = useState("");
  const [accountId, setAccountId] = useState<string | null>(startAccountId && accounts.some((a) => a.id === startAccountId) ? startAccountId : null);
  const [title, setTitle] = useState("");
  const [source, setSource] = useState("direct");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Paste the customer's email and let the AI propose the title and find the account (used while no mailbox is connected).
  const [emailText, setEmailText] = useState("");
  const [reading, setReading] = useState(false);
  const [read, setRead] = useState<{ summary: string; company: string; contact: string; contactName: string; contactEmail: string; matched: boolean } | null>(null);

  async function readEmail() {
    setError(""); setReading(true);
    try {
      const res = await fetch("/api/leads/ai-read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: emailText }) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || "The email could not be read.");
      if (j.title) setTitle(String(j.title).slice(0, 200));
      const acc = j.account && accounts.some((a) => a.id === j.account.id) ? (j.account.id as string) : null;
      if (acc) { setAccountId(acc); setSearch(""); } else if (!accountId && j.company) setSearch(String(j.company));
      setRead({ summary: j.summary ?? "", company: j.company ?? "", contact: [j.contact_name, j.contact_email].filter(Boolean).join(" · "), contactName: j.contact_name ?? "", contactEmail: j.contact_email ?? "", matched: !!acc });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "The email could not be read.");
    } finally {
      setReading(false);
    }
  }

  // A new customer from the email becomes a prospect account in one press, so the lead is never blocked on another screen.
  const [made, setMade] = useState<AccountLite | null>(null);
  const [making, setMaking] = useState(false);
  async function createAccount(name: string): Promise<string | null> {
    setError(""); setMaking(true);
    try {
      const res = await fetch("/api/accounts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), type: "prospect" }) });
      const j = await res.json();
      if (!res.ok || !j?.id) throw new Error(j?.error || "The account could not be created.");
      setMade({ id: j.id, name: j.name ?? name.trim() });
      setAccountId(j.id); setSearch("");
      setRead((r) => (r ? { ...r, matched: true } : r));
      return j.id as string;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "The account could not be created.");
      return null;
    } finally {
      setMaking(false);
    }
  }

  const selectedAccount = useMemo(() => accounts.find((a) => a.id === accountId) ?? (made && made.id === accountId ? made : null), [accounts, accountId, made]);
  const searchResults = useMemo(() => {
    if (!search.trim() || selectedAccount) return [];
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 8);
  }, [search, accounts, selectedAccount]);

  function reset() {
    setSearch(""); setAccountId(null); setTitle(""); setSource("direct"); setError(""); setEmailText(""); setRead(null); setMade(null);
  }

  async function save() {
    if (!title.trim()) { setError("Give this lead a title."); return; }
    if (!accountId && !search.trim()) { setError("Type the customer's name, or pick an account."); return; }
    setError("");
    setSaving(true);
    try {
      // A name that matches no account becomes a new prospect account, so a new customer's lead is one Save.
      const exact = !accountId ? accounts.find((a) => a.name.trim().toLowerCase() === search.trim().toLowerCase()) : null;
      const accId = accountId ?? exact?.id ?? (await createAccount(search));
      if (!accId) return;
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account_id: accId, title, source,
          ...(read || emailText.trim() ? { enquiry: { summary: read?.summary ?? "", company: read?.company ?? "", contact_name: read?.contactName ?? "", contact_email: read?.contactEmail ?? "", email: emailText } } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to create lead");
      setOpen(false);
      reset();
      if (json?.id) router.push(`${ROUTES.leads}/${json.id}`); else router.refresh();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to create lead");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>+ New Lead</Button>

      {open && (
        <div
          onClick={() => { setOpen(false); reset(); }}
          style={{ position: "fixed", inset: 0, background: "rgba(15,23,32,.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }}
        >
          <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label="New lead" style={{ width: 420, maxWidth: "92vw", maxHeight: "92vh", overflowY: "auto", borderRadius: 14 }}>
            <Card padding={22} title="New lead">
              <Field label="Customer email" info="Paste the customer's email. The AI fills the title and finds the account; check both before saving.">
                <textarea className="bpm-input" value={emailText} onChange={(e) => setEmailText(e.target.value)} placeholder="Paste the email here…" rows={4} style={{ width: "100%", resize: "vertical", minHeight: 88 }} data-guide="lead.new.email" />
              </Field>
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: -6, marginBottom: 12 }}>
                <Button variant="secondary" size="sm" onClick={readEmail} loading={reading} disabled={reading || emailText.trim().length < 20} data-guide="lead.new.read">{reading ? "Reading…" : "Read with AI"}</Button>
              </div>
              {read && (
                <div role="status" style={{ fontSize: 12.5, color: c.ink, background: c.panel, border: `1px solid ${c.line}`, borderRadius: 8, padding: "8px 10px", marginBottom: 14 }}>
                  {read.summary && <div style={{ marginBottom: 4 }}>{read.summary}</div>}
                  {read.contact && <div style={{ color: c.muted }}>{read.contact}</div>}
                  {!read.matched && read.company && !accountId && (
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 6 }}>
                      <span style={{ color: c.muted }}>New customer: Save creates the account “{read.company}”.</span>                    </div>
                  )}
                </div>
              )}
              <div style={{ marginBottom: 16, position: "relative" }}>
                <Field label="Account" style={{ marginBottom: 0 }}>
                  {selectedAccount ? (
                    <div className="bpm-input" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span>{selectedAccount.name}</span>
                      <Button variant="quiet" size="sm" iconOnly aria-label="Change account" onClick={() => setAccountId(null)}>×</Button>
                    </div>
                  ) : (
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search accounts by name…" autoFocus />
                  )}
                </Field>
                {searchResults.length > 0 && (
                  <div style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 10, background: c.panel, border: `1px solid ${c.line}`, borderRadius: 8, marginTop: 4, boxShadow: "0 8px 24px rgba(0,0,0,.1)", overflow: "hidden", maxHeight: 200, overflowY: "auto" }}>
                    {searchResults.map((a) => (
                      <div key={a.id} onClick={() => { setAccountId(a.id); setSearch(""); }} style={{ padding: "8px 12px", fontSize: 13, color: c.ink, cursor: "pointer", borderBottom: `1px solid ${c.line}` }}>
                        {a.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <Field label="Title">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Ring-frame motor burnt — rewind enquiry" />
              </Field>

              <Field label="Source">
                <Select value={source} onChange={(e) => setSource(e.target.value)}>
                  {SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </Select>
              </Field>

              {error && <div role="alert" style={{ fontSize: 12.5, color: "var(--err-ink)", marginBottom: 12 }}>{error}</div>}

              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <Button variant="secondary" onClick={() => { setOpen(false); reset(); }}>Cancel</Button>
                <Button variant="primary" onClick={save} loading={saving || making}>{saving ? "Saving…" : "Save"}</Button>
              </div>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
