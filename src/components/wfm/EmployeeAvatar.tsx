"use client";

import { useState } from "react";
import { c } from "@/lib/theme";

export function initialsOf(name: string): string {
  const parts = name.replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

/**
 * An employee's profile photo, or their initials when there is none (or it fails to load). `photoV` is the photo's
 * version (updated_at, epoch seconds): it makes the URL change when the photo does, so the browser may cache each
 * version for good. Never the face-match reference.
 */
export default function EmployeeAvatar({ employeeId, name, photoV, size = 32 }: {
  employeeId: string;
  name: string;
  photoV?: number | null;
  size?: number;
}) {
  const [failed, setFailed] = useState<number | null>(null);
  const showPhoto = !!photoV && failed !== photoV;
  const box: React.CSSProperties = {
    width: size, height: size, borderRadius: "50%", flexShrink: 0, overflow: "hidden",
    display: "inline-flex", alignItems: "center", justifyContent: "center",
    background: c.accentbg, color: c.ink, fontSize: Math.max(10, Math.round(size * 0.38)), fontWeight: 700,
  };
  if (showPhoto) {
    return (
      <span style={box}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a private, auth-checked route; next/image would proxy it */}
        <img
          src={`/api/wfm/employees/${employeeId}/photo?size=${size > 96 ? "full" : "thumb"}&v=${photoV}`}
          alt={name}
          width={size}
          height={size}
          loading="lazy"
          onError={() => setFailed(photoV ?? null)}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </span>
    );
  }
  return <span style={box} aria-hidden="true">{initialsOf(name)}</span>;
}
