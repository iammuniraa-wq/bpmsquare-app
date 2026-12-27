"use client";

import { c } from "@/lib/theme";
import { HISTORY_MONTHS } from "@/lib/wfm/pagedList";

/** "Show older": history lists show the last 12 months; this loads the rest into the same list and pager. */
export default function ShowOlder({ shown, onShow, busy = false }: { shown: boolean; onShow: () => void; busy?: boolean }) {
  if (shown) return null;
  return (
    <button
      type="button"
      onClick={onShow}
      disabled={busy}
      title={`Rows older than ${HISTORY_MONTHS} months`}
      style={{
        minHeight: 36, padding: "6px 12px", marginTop: 10, fontSize: 12.5, fontWeight: 600, borderRadius: 8,
        border: `1px solid ${c.line}`, background: c.panel, color: c.ink, cursor: busy ? "default" : "pointer",
      }}
    >
      {busy ? "Loading…" : "Show older"}
    </button>
  );
}
