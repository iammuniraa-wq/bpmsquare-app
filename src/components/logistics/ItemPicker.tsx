"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/Input";
import { c } from "@/lib/theme";
import { useLoad } from "./kit";

export type PickedItem = { id: string; ref: string | null; name: string; sku: string | null; uom: string | null; track_batch: boolean; track_serial?: boolean; units: string[] };

export default function ItemPicker({ onPick }: { onPick: (item: PickedItem) => void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim() ? text.trim() : null), 250);
    return () => clearTimeout(t);
  }, [text]);
  const { data } = useLoad<{ rows: PickedItem[] }>(q ? `/api/logistics/items?q=${encodeURIComponent(q)}` : null);
  return (
    <div data-guide="logistics.item_picker" style={{ marginTop: 10 }}>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add an item: name, SKU or barcode" aria-label="Add an item" />
      {q && data && (
        <div style={{ border: "1px solid var(--line)", borderRadius: 10, marginTop: 4, maxHeight: 240, overflowY: "auto" }}>
          {data.rows.length === 0 && <div style={{ padding: 10, fontSize: 12.5, color: c.muted }}>No stock item matches</div>}
          {data.rows.map((p) => (
            <button key={p.id} type="button" onClick={() => { onPick(p); setText(""); setQ(null); }}
              style={{ all: "unset", display: "block", boxSizing: "border-box", width: "100%", cursor: "pointer", padding: "10px 12px", minHeight: 44, fontSize: 13, borderBottom: "1px solid var(--line)" }}>
              {p.name} <span style={{ color: c.hint }}>{p.sku ?? p.ref ?? ""}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
