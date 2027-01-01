"use client";

import Link from "next/link";
import { Select } from "@/components/ui/Input";
import { ROUTES } from "@/lib/constants";
import { useLoad } from "../kit";
import { useWarehouses } from "../useWarehouse";
import { cardStyle, useDeviceWarehouse } from "./Shell";

export default function MobileHome({ allowed }: { allowed: string[] }) {
  const [warehouse, setWarehouse] = useDeviceWarehouse();
  const setup = useWarehouses();
  const w = warehouse ? `&warehouse_id=${warehouse}` : "";
  const receive = useLoad<{ total: number }>(allowed.includes("receive") ? `/api/logistics/receipts?status=draft${w}` : null);
  const putaway = useLoad<{ total: number }>(allowed.includes("putaway") ? `/api/logistics/receipts?putaway=open${w}` : null);
  const pick = useLoad<{ total: number }>(allowed.includes("pick") ? `/api/logistics/deliveries?status=released${w}` : null);
  const pack = useLoad<{ total: number }>(allowed.includes("pack") ? `/api/logistics/deliveries?status=picked${w}` : null);
  const count = useLoad<{ total: number }>(allowed.includes("count") ? `/api/logistics/counts?status=counting${w}` : null);
  const tasks = [
    { id: "receive", label: "Receive", n: receive.data?.total },
    { id: "putaway", label: "Put away", n: putaway.data?.total },
    { id: "pick", label: "Pick", n: pick.data?.total },
    { id: "pack", label: "Pack", n: pack.data?.total },
    { id: "count", label: "Count", n: count.data?.total },
  ].filter((t) => allowed.includes(t.id));
  return (
    <div className="bpm-tap" style={{ maxWidth: 560, margin: "0 auto", display: "flex", flexDirection: "column", gap: 10 }}>
      {(setup?.warehouses.length ?? 0) > 1 && (
        <Select aria-label="Warehouse" value={warehouse} onChange={(e) => setWarehouse(e.target.value)} style={{ fontSize: 16, minHeight: 48 }}>
          <option value="">All warehouses</option>
          {setup?.warehouses.filter((x) => x.status === "active").map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
        </Select>
      )}
      {tasks.map((t) => (
        <Link key={t.id} href={ROUTES.logisticsMobileTask(t.id)} data-guide={`logistics.m.${t.id}`} style={{ ...cardStyle, display: "flex", justifyContent: "space-between", alignItems: "center", padding: 20, fontSize: 19, fontWeight: 700 }}>
          <span>{t.label}</span><span style={{ color: "var(--accent)" }}>{t.n ?? ""}</span>
        </Link>
      ))}
    </div>
  );
}
