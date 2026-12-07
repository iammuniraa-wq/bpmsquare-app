// What a CAD file is, decided from its first bytes (never from its name). DXF in text is read; binary DXF, DWG and Revit are recognised and
// kept, with the instruction to export to something we can read.

export type CadKind = "dxf" | "dxf_binary" | "dwg" | "rvt" | "ifc" | "other";

const VERSIONS: Record<string, string> = {
  AC1006: "AutoCAD R10", AC1009: "AutoCAD R11/R12", AC1012: "AutoCAD R13", AC1014: "AutoCAD R14", AC1015: "AutoCAD 2000", AC1018: "AutoCAD 2004",
  AC1021: "AutoCAD 2007", AC1024: "AutoCAD 2010", AC1027: "AutoCAD 2013", AC1032: "AutoCAD 2018",
};
export const versionName = (code: string | null | undefined): string | null => (code ? VERSIONS[code.trim()] ?? code.trim() : null);

export const EXPORT_INSTRUCTION = "Export DXF (AutoCAD) or IFC (Revit) to read this file.";

export function sniffCad(head: Uint8Array): { kind: CadKind; version: string | null } {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, Math.min(to, head.length)));
  const text = ascii(0, 64);
  if (/^AutoCAD Binary DXF/.test(text)) return { kind: "dxf_binary", version: null };
  if (/^AC10\d\d/.test(text)) return { kind: "dwg", version: text.slice(0, 6) };
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) return { kind: "rvt", version: null };
  if (/^ISO-10303-21/.test(text.trimStart())) return { kind: "ifc", version: null };
  const t = new TextDecoder("utf-8", { fatal: false }).decode(head.subarray(0, 1024)).replace(/^﻿/, "");
  // Optional comment records (999) may come first; then the first real record is `0 / SECTION`.
  if (!hasNul(head) && /^\s*(999\s*\r?\n[^\r\n]*\r?\n\s*)*0\s*\r?\n\s*SECTION\b/.test(t)) return { kind: "dxf", version: null };
  return { kind: "other", version: null };
}

function hasNul(head: Uint8Array): boolean {
  for (let i = 0; i < Math.min(head.length, 512); i++) if (head[i] === 0) return true;
  return false;
}

/** The kind a stored file name suggests, for deciding whether the Extraction tab has anything to say. */
export function cadKindOfName(name: string | null | undefined): "dxf" | "dwg" | "rvt" | null {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec((name ?? "").trim());
  const ext = m ? m[1].toLowerCase() : "";
  return ext === "dxf" || ext === "dwg" || ext === "rvt" ? ext : null;
}

export function unreadableMessage(kind: CadKind): string {
  switch (kind) {
    case "dxf_binary": return "This is a binary DXF. Save it as an ASCII DXF, or export a DXF again (AutoCAD: SAVEAS, choose ASCII DXF).";
    case "dwg": return EXPORT_INSTRUCTION;
    case "rvt": return EXPORT_INSTRUCTION;
    case "ifc": return "IFC files are read in a later step. Attach the DXF of the drawing to read it now.";
    default: return "This is not a DXF file we can read.";
  }
}
