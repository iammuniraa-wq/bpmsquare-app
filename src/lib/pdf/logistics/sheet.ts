// The two L1 paper documents: a transfer note and a count sheet. Plain tables, everything escaped here.

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type Sheet = { company: string; title: string; ref: string; facts: [string, string][]; columns: string[]; rows: string[][]; signatures: string[] };

export function sheetHtml(s: Sheet): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{font-family:Arial,sans-serif;font-size:12px;color:#111}h1{font-size:18px;margin:0 0 2px}
table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #999;padding:6px;text-align:left}
thead{display:table-header-group}tr{break-inside:avoid}.f{margin-right:18px}.s{display:inline-block;width:40%;margin:48px 6% 0 0;border-top:1px solid #111;padding-top:4px}
</style></head><body>
<div>${esc(s.company)}</div><h1 dir="auto">${esc(s.title)} ${esc(s.ref)}</h1>
<div>${s.facts.map(([k, v]) => `<span class="f"><b>${esc(k)}:</b> <span dir="auto">${esc(v)}</span></span>`).join("")}</div>
<table><thead><tr>${s.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
<tbody>${s.rows.map((r) => `<tr>${r.map((c) => `<td dir="auto">${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>
${s.signatures.map((n) => `<span class="s">${esc(n)}</span>`).join("")}
</body></html>`;
}
