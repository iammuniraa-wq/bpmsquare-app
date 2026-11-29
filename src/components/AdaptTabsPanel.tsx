"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import SidePanel from "@/components/ui/SidePanel";
import { LOCKED_TAB, cleanHiddenTabs, type AdaptTabsObject } from "@/lib/adaptTabs";

export const ADAPT_TABS_TIP = "For everyone in the workspace. Hiding deletes nothing, and a button or link that leads to a hidden tab still opens it.";

/** "Adapt tabs" on a record page (a side panel, a bottom sheet on a phone): tick the tabs the strip shows, then Save. Admins only. */
export default function AdaptTabsPanel({ object, tabs, hidden, onClose }: {
  object: AdaptTabsObject;
  /** The tabs this record has, in the strip's order. */
  tabs: readonly { id: string; label: string }[];
  hidden: readonly string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [off, setOff] = useState<readonly string[]>(hidden);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setError("");
    setBusy(true);
    try {
      const res = await fetch(`/api/layouts/${object}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ layout: cleanHiddenTabs(object, off) }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError(j.error ?? "Could not save"); return; }
      router.refresh();
      onClose();
    } catch {
      setError("Could not reach the server");
    } finally { setBusy(false); }
  }

  const wide: React.CSSProperties = { flex: "1 1 160px", minHeight: 44 };

  return (
    <SidePanel
      title="Adapt tabs" label="Adapt tabs" onClose={onClose}
      subtitle={<span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>Tick the tabs to show<InfoTip label="Adapt tabs">{ADAPT_TABS_TIP}</InfoTip></span>}
      footer={
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button variant="primary" loading={busy} data-guide="adapt_tabs.save" style={wide} onClick={() => void save()}>Save</Button>
          <Button variant="secondary" disabled={busy} data-guide="adapt_tabs.cancel" style={wide} onClick={onClose}>Cancel</Button>
        </div>
      }
    >
      <div data-guide="adapt_tabs.list" style={{ display: "flex", flexDirection: "column" }}>
        {error && <div role="alert" style={{ background: "var(--err-bg)", border: "1px solid var(--err-line)", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, color: "var(--err-ink)", marginBottom: 8 }}>{error}</div>}
        {tabs.map((t) => {
          const locked = t.id === LOCKED_TAB;
          return (
            <label key={t.id} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 48, fontSize: 14, borderBottom: "1px solid var(--line)", cursor: locked ? "default" : "pointer" }}>
              <input
                type="checkbox" data-guide={`adapt_tabs.tab.${t.id}`} disabled={locked || busy} checked={locked || !off.includes(t.id)}
                onChange={(e) => setOff((v) => (e.target.checked ? v.filter((x) => x !== t.id) : [...v, t.id]))}
                style={{ width: 20, height: 20 }}
              />
              <span style={{ flex: 1, minWidth: 0 }}>{t.label}</span>
              {locked && <span style={{ fontSize: 12, color: "var(--hint)" }}>Always shown</span>}
            </label>
          );
        })}
        {off.length > 0 && (
          <div style={{ marginTop: 8 }}><Button variant="quiet" size="sm" disabled={busy} data-guide="adapt_tabs.all" style={{ minHeight: 44 }} onClick={() => setOff([])}>Show all tabs</Button></div>
        )}
      </div>
    </SidePanel>
  );
}
