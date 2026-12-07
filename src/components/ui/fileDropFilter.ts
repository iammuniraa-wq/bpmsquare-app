// Which dropped files a FileDrop takes. Pure, so the rule is tested without a browser. `accept` is the same list an <input accept> takes
// (".pdf,.dxf"); a browser only filters the file dialog, never a drop, so the rule is applied to both.

export type FileRejection = { name: string; reason: string };

const lower = (s: string) => s.trim().toLowerCase();

export function matchesAccept(name: string, accept: string | undefined): boolean {
  const list = (accept ?? "").split(",").map(lower).filter(Boolean);
  if (list.length === 0) return true;
  const n = lower(name);
  return list.some((a) => a.startsWith(".") && n.endsWith(a));
}

export function fmtSize(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function filterFiles(files: readonly File[], opts: { accept?: string; maxBytes?: number; multiple?: boolean }): { accepted: File[]; rejected: FileRejection[] } {
  const accepted: File[] = [];
  const rejected: FileRejection[] = [];
  for (const f of files) {
    if (!matchesAccept(f.name, opts.accept)) rejected.push({ name: f.name, reason: "This file type is not accepted" });
    else if (f.size <= 0) rejected.push({ name: f.name, reason: "The file is empty" });
    else if (opts.maxBytes && f.size > opts.maxBytes) rejected.push({ name: f.name, reason: `Larger than ${fmtSize(opts.maxBytes)}` });
    else accepted.push(f);
  }
  if (opts.multiple === false && accepted.length > 1) {
    for (const f of accepted.splice(1)) rejected.push({ name: f.name, reason: "Only one file at a time" });
  }
  return { accepted, rejected };
}
