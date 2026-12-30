"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import StatusPill from "@/components/ui/StatusPill";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE } from "@/lib/logistics/types";
import { ROUTES } from "@/lib/constants";
import { DataList, ErrorLine, day, qty, send, useLoad } from "./kit";

type Line = { id: string; description: string; qty: number; uom: string | null; base_uom: string | null; available: number; reserved: number; in_delivery: number; shipped: number; invoiced: number };
type Data = { status: string; stock_owner: string; lines: Line[]; deliveries: { id: string; ref: string; status: string; planned_date: string | null }[] };

/** The delivery side of a sales order, shown on the order when the workspace runs Logistics. */
export default function OrderDeliveries({ orderId }: { orderId: string }) {
  const router = useRouter();
  const data = useLoad<Data>(`/api/logistics/orders/${orderId}`);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const d = data.data;
  if (!d || d.lines.length === 0) return <ErrorLine text={data.error} />;
  const canAct = d.status === "confirmed" && d.stock_owner !== "erp";
  const open = d.lines.some((l) => l.qty - l.shipped - l.in_delivery > 0);
  const held = d.lines.some((l) => l.reserved > 0);

  async function run(key: string, url: string, method: "POST" | "DELETE") {
    setBusy(key);
    setError("");
    const r = await send(url, method, {});
    setBusy("");
    if (!r.ok) return setError(r.error);
    if (key === "delivery") router.push(ROUTES.logisticsDelivery(String(r.data.id)));
    else data.reload();
  }

  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>Delivery</div>
      <DataList<Line>
        rows={d.lines}
        rowKey={(l) => l.id}
        cols={[
          { label: "Item", cell: (l) => l.description },
          { label: "Ordered", right: true, cell: (l) => `${qty(l.qty)} ${l.uom ?? ""}` },
          { label: "Free stock", right: true, cell: (l) => `${qty(l.available)} ${l.base_uom ?? ""}` },
          { label: "Reserved", right: true, cell: (l) => qty(l.reserved) },
          { label: "In delivery", right: true, cell: (l) => qty(l.in_delivery) },
          { label: "Shipped", right: true, cell: (l) => qty(l.shipped) },
          { label: "Invoiced", right: true, cell: (l) => qty(l.invoiced) },
        ]}
      />
      {d.deliveries.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 10 }}>
          {d.deliveries.map((x) => (
            <Link key={x.id} href={ROUTES.logisticsDelivery(x.id)} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, color: "var(--accent)", minHeight: 32 }}>
              {x.ref} <StatusPill label={DOC_STATUS_LABEL[x.status]} tone={DOC_STATUS_TONE[x.status]} /> {day(x.planned_date)}
            </Link>
          ))}
        </div>
      )}
      <ErrorLine text={error} />
      {canAct && (
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap", marginTop: 10 }}>
          {held && <Button variant="quiet" loading={busy === "release"} onClick={() => run("release", `/api/sales-orders/${orderId}/reserve`, "DELETE")}>Release reservation</Button>}
          {open && <Button loading={busy === "reserve"} onClick={() => run("reserve", `/api/sales-orders/${orderId}/reserve`, "POST")} data-guide="logistics.order.reserve">Reserve</Button>}
          {open && <Button variant="primary" loading={busy === "delivery"} onClick={() => run("delivery", `/api/logistics/deliveries/from-order/${orderId}`, "POST")} data-guide="logistics.order.delivery">Create delivery</Button>}
        </div>
      )}
    </Card>
  );
}
