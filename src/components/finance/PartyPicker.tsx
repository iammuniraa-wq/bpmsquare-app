"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/Input";

/** Search a customer, supplier or project of this workspace by name. */
export default function PartyPicker({ type, value, name, onChange, guide }: { type: "account" | "supplier" | "project"; value: string | null; name?: string | null; onChange: (id: string | null, name: string | null) => void; guide: string }) {
  const [q, setQ] = useState(name ?? "");
  const [rows, setRows] = useState<{ id: string; name: string }[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => { setQ(name ?? ""); }, [name]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setTimeout(() => {
      fetch(`/api/finance/parties?type=${type}&q=${encodeURIComponent(q)}`).then((r) => r.json()).then((b) => { if (live) setRows(b.rows ?? []); }).catch(() => {});
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q, type, open]);
  return (
    <div style={{ position: "relative" }}>
      <Input data-guide={guide} value={q} placeholder={type === "account" ? "Customer" : type === "supplier" ? "Supplier" : "Project"}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); if (value) onChange(null, null); }} />
      {open && rows.length > 0 && (
        <div role="listbox" style={{ position: "absolute", zIndex: 20, left: 0, right: 0, top: "100%", background: "var(--panel)", border: "1px solid var(--line)", borderRadius: 8, maxHeight: 220, overflowY: "auto" }}>
          {rows.map((r) => (
            <button key={r.id} type="button" role="option" aria-selected={r.id === value} onMouseDown={() => { onChange(r.id, r.name); setQ(r.name); setOpen(false); }}
              style={{ display: "block", width: "100%", textAlign: "left", padding: "10px 10px", border: 0, background: "transparent", color: "var(--ink)", fontSize: 13, cursor: "pointer", minHeight: 40 }}>
              {r.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
