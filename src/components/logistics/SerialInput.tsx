"use client";

import { Textarea } from "@/components/ui/Input";
import { parseSerials } from "@/lib/logistics/serials";

export default function SerialInput({ name, value, onChange, disabled }: { name: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const n = parseSerials(value).length;
  return (
    <label style={{ display: "block", flex: "1 1 180px", fontSize: 11.5 }}>
      Serial numbers ({n})
      <Textarea rows={2} aria-label={`Serial numbers of ${name}`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
