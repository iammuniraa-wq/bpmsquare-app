"use client";

import { useRef, useState } from "react";
import { c, statusInk } from "@/lib/theme";
import InfoTip from "@/components/ui/InfoTip";
import { useIsMobile } from "@/lib/useIsMobile";
import { PROFILE_PHOTO_TIPS } from "@/lib/wfm/profilePhotoTips";
import EmployeeAvatar from "./EmployeeAvatar";

const OUT_PX = 512;

/** Centre-crops to a square and scales to 512 px in the browser, so the upload stays small (the server re-encodes anyway). */
async function squareJpeg(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement("canvas");
  canvas.width = OUT_PX;
  canvas.height = OUT_PX;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("no canvas");
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, OUT_PX, OUT_PX);
  bmp.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/jpeg", 0.88));
}

const btn: React.CSSProperties = {
  minHeight: 44, padding: "8px 14px", fontSize: 13, fontWeight: 600, borderRadius: 8, textAlign: "left",
  border: `1px solid ${c.line}`, background: c.panel, color: c.ink, cursor: "pointer",
};
const btnPrimary: React.CSSProperties = { ...btn, border: "none", background: "var(--tenant-accent, #378ADD)", color: "#fff", textAlign: "center" };

/**
 * The employee's profile photo with a camera button: take or choose a photo, see it square, then Use photo. No crop
 * editor and no approval (owner decision 2026-12-27). Never the face-match reference.
 */
export default function ProfilePhotoControl({ employeeId, name, photoV, enabled, size = 72, onChange }: {
  employeeId: string;
  name: string;
  photoV: number | null;
  /** False while the photo table is missing: the button is off and says why. */
  enabled: boolean;
  size?: number;
  onChange: (photoV: number | null) => void;
}) {
  const isMobile = useIsMobile();
  const [menu, setMenu] = useState(false);
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chooseRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  async function picked(file: File | undefined) {
    setMenu(false);
    setError("");
    if (!file) return;
    try {
      const blob = await squareJpeg(file);
      setPreview({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setError("That photo could not be read. Try a JPEG or PNG.");
    }
  }

  function cancel() {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
  }

  async function use() {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const fd = new FormData();
      fd.set("file", preview.blob, "photo.jpg");
      const res = await fetch(`/api/wfm/employees/${employeeId}/photo`, { method: "POST", body: fd });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError(json.error ?? "Could not save the photo."); return; }
      onChange(json.photo_v ?? Math.floor(Date.now() / 1000));
      cancel();
    } catch {
      setError("Network error");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setMenu(false);
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/wfm/employees/${employeeId}/photo`, { method: "DELETE" });
      if (!res.ok) { setError((await res.json().catch(() => ({}))).error ?? "Could not remove the photo."); return; }
      onChange(null);
    } catch {
      setError("Network error");
    } finally {
      setBusy(false);
    }
  }

  const menuBox: React.CSSProperties = isMobile
    ? { position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 500, background: c.panel, borderTop: `1px solid ${c.line}`, borderRadius: "14px 14px 0 0", padding: "14px 14px calc(14px + env(safe-area-inset-bottom))", display: "flex", flexDirection: "column", gap: 8, boxShadow: "0 -8px 30px rgba(0,0,0,.25)" }
    : { position: "absolute", top: size + 6, left: 0, zIndex: 50, minWidth: 200, background: c.panel, border: `1px solid ${c.line}`, borderRadius: 10, padding: 8, display: "flex", flexDirection: "column", gap: 6, boxShadow: "0 8px 28px rgba(0,0,0,.18)" };

  return (
    <div style={{ position: "relative", flexShrink: 0 }}>
      {preview ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local object URL preview
        <img src={preview.url} alt="New photo" width={size} height={size} style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", display: "block" }} />
      ) : (
        <EmployeeAvatar employeeId={employeeId} name={name} photoV={photoV} size={size} />
      )}
      {!preview && (
        <button
          type="button"
          aria-label={enabled ? "Change profile photo" : PROFILE_PHOTO_TIPS.off}
          title={enabled ? "Change profile photo" : PROFILE_PHOTO_TIPS.off}
          disabled={!enabled || busy}
          onClick={() => setMenu((m) => !m)}
          style={{
            position: "absolute", right: -8, bottom: -8, width: 44, height: 44, borderRadius: "50%",
            display: "flex", alignItems: "center", justifyContent: "center", background: "transparent", border: "none",
            cursor: enabled ? "pointer" : "not-allowed", padding: 0,
          }}
        >
          <span style={{
            width: 26, height: 26, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center",
            background: enabled ? "var(--tenant-accent, #378ADD)" : c.line, color: "#fff", border: `2px solid ${c.panel}`,
          }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
            </svg>
          </span>
        </button>
      )}

      {menu && (
        <>
          {isMobile && <div onClick={() => setMenu(false)} style={{ position: "fixed", inset: 0, zIndex: 499, background: "rgba(0,0,0,.35)" }} />}
          <div role="menu" style={menuBox}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700, color: c.ink, padding: "2px 4px" }}>
              Profile photo <InfoTip label="Profile photo">{PROFILE_PHOTO_TIPS.consent}</InfoTip>
            </div>
            {isMobile && <button type="button" role="menuitem" style={btn} onClick={() => cameraRef.current?.click()}>Take photo</button>}
            <button type="button" role="menuitem" style={btn} onClick={() => chooseRef.current?.click()}>Choose photo</button>
            {photoV && <button type="button" role="menuitem" style={{ ...btn, color: statusInk.bad }} onClick={remove}>Remove</button>}
          </div>
        </>
      )}

      {preview && (
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          <button type="button" style={btnPrimary} disabled={busy} onClick={use}>{busy ? "Saving…" : "Use photo"}</button>
          <button type="button" style={btn} disabled={busy} onClick={cancel}>Cancel</button>
        </div>
      )}
      {error && <div role="alert" style={{ fontSize: 12, color: statusInk.bad, marginTop: 6, maxWidth: 240 }}>{error}</div>}

      <input ref={chooseRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { void picked(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={cameraRef} type="file" accept="image/jpeg,image/png,image/webp" capture="user" hidden onChange={(e) => { void picked(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}
