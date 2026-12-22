"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Field from "@/components/ui/Field";
import { Select } from "@/components/ui/Input";
import { useFeel } from "@/components/FeelProvider";

type Option = { value: string; label: string };

/** The two commercial fields whose choices are the workspace's own, saved as they are picked. */
export default function BuyerEntityFields({ poId, buyerId, entityId, buyers, entities }: {
  poId: string; buyerId: string; entityId: string; buyers: Option[]; entities: Option[];
}) {
  const router = useRouter();
  const { toast } = useFeel();
  const [values, setValues] = useState({ buyer_id: buyerId, entity_id: entityId });

  async function save(key: "buyer_id" | "entity_id", value: string) {
    const before = values[key];
    setValues((v) => ({ ...v, [key]: value }));
    const res = await fetch(`/api/purchase-orders/${poId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: value || null }),
    }).catch(() => null);
    if (res?.ok) { router.refresh(); return; }
    setValues((v) => ({ ...v, [key]: before }));
    toast({ text: (res ? (await res.json().catch(() => ({}))).error : null) ?? "Could not save", tone: "error" });
  }

  return (
    <div style={{ marginTop: 14 }}>
      <Field label="Buyer" info="The procurement person printed on the order." style={{ marginBottom: 10 }}>
        <Select value={values.buyer_id} onChange={(e) => save("buyer_id", e.target.value)}>
          <option value="">— None —</option>
          {buyers.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      </Field>
      {entities.length > 0 && (
        <Field label="Company" info="The legal entity that places the order. Empty uses the default one." style={{ marginBottom: 0 }}>
          <Select value={values.entity_id} onChange={(e) => save("entity_id", e.target.value)}>
            <option value="">— Default —</option>
            {entities.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
      )}
    </div>
  );
}
