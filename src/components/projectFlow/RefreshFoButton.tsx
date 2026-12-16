"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import { useFeel } from "@/components/FeelProvider";
import { call } from "@/components/drawings/api";

/** Reads what D365 says about this drawing's BOM and route now. */
export default function RefreshFoButton({ drawingId, revisionId, quiet = false }: { drawingId: string; revisionId: string; /** The tab below has its own main action. */ quiet?: boolean }) {
  const router = useRouter();
  const { toast } = useFeel();
  const [busy, setBusy] = useState(false);
  return (
    <Button variant={quiet ? "secondary" : "primary"} loading={busy} disabled={busy} data-guide="drawings.fo_refresh" onClick={async () => {
      setBusy(true);
      const r = await call(`/api/drawings/${drawingId}/revisions/${revisionId}/proposal/fo-state`, "POST", { action: "refresh" });
      setBusy(false);
      toast(r.ok ? { text: "Read back from D365", tone: "success" } : { text: r.error, tone: "error" });
      if (r.ok) router.refresh();
    }}>Refresh from D365</Button>
  );
}
