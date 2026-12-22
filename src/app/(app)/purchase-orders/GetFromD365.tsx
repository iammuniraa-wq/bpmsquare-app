"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import SidePanel from "@/components/ui/SidePanel";
import { Input } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";

export default function GetFromD365() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function read(e?: React.FormEvent) {
    e?.preventDefault();
    if (!number.trim()) { setError("Enter a purchase order number."); return; }
    setBusy(true);
    setError("");
    const res = await fetch("/api/purchase-orders/from-d365", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ number: number.trim() }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res || !res.ok) { setError(json.error ?? "Could not read the order"); return; }
    router.push(ROUTES.purchaseOrder(json.id));
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>Get from D365</Button>
      {open && (
        <SidePanel title="Get from D365" onClose={() => setOpen(false)}
          footer={<Button variant="primary" loading={busy} onClick={() => read()}>Read order</Button>}>
          <form onSubmit={read}>
            <Field label="Purchase order number" error={error} style={{ marginBottom: 0 }}>
              <Input value={number} onChange={(e) => setNumber(e.target.value)} maxLength={40} />
            </Field>
          </form>
        </SidePanel>
      )}
    </>
  );
}
