"use client";

import { useEffect, useState } from "react";
import type { ErpPlaces } from "@/lib/productionPlan/erpPlaces";
import { api } from "./planApi";

/** The tables and bays D365 has, asked for when a screen needs them. Null while they load; empty lists when they were never read. */
export function usePlaces(on: boolean): ErpPlaces | null {
  const [places, setPlaces] = useState<ErpPlaces | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void api<ErpPlaces>("GET", "/places").then((r) => { if (live) setPlaces(r.ok ? r.data : { tables: [], bays: [] }); });
    return () => { live = false; };
  }, [on]);
  return places;
}
