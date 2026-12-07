import { below, evidenceOf, labelOf, linesAfter, type Tx } from "./dxfPairing";
import type { Cited, Title } from "./sheetTypes";

// The title block of a plotted DXF sheet. Labels sit in a row ("JOB NO.", "DWG. NO.", "REV.") and each value is the text right under its label;
// the client, project and drawing title sit beside or under theirs. The patterns are the ones the PDF reader uses. Pure.

const DWG_NO = /^[A-Z0-9]{1,8}(?:-[A-Z0-9]{1,10}){1,4}$/;
const JOB_NO = /^\d{2}-\d{4}$/;
const REV = /^[A-Z0-9]{1,3}$/;
const CONTINUES = /\b(OF|AND|FOR|AT)$/i;

export function readTitleDxf(texts: readonly Tx[], page: number, sheet: string): Title {
  const title: Title = {};
  const cite = (value: string, at: Tx, quote?: string): Cited<string> => ({ value, evidence: evidenceOf(page, sheet, at, quote) });
  const labelled = (re: RegExp): Tx[] => texts.filter((t) => re.test(labelOf(t)));
  const under = (label: Tx, pick: (s: string) => boolean, dx: number): Tx | undefined => below(label, texts, { drop: 8, dx }).find((t) => pick(t.text));

  for (const l of labelled(/^DWG NO$/)) {
    const v = under(l, (s) => DWG_NO.test(s) && !JOB_NO.test(s) && /\d/.test(s) && /[A-Z]/.test(s), 25);
    if (v) { title.dwg_no = cite(v.text, v); break; }
  }
  for (const l of labelled(/^JOB NO$/)) {
    const v = under(l, (s) => JOB_NO.test(s), 25);
    if (v) { title.job_no = cite(v.text, v); break; }
  }
  // The revision table above has a "REV." header too, with its rows above it; the title block's own is the lowest one on the sheet.
  for (const l of labelled(/^REV$/).sort((a, b) => a.y - b.y)) {
    const v = under(l, (s) => REV.test(s), 6);
    if (v) { title.rev = cite(v.text, v); break; }
  }

  const client = labelled(/^CLIENT$/)[0];
  if (client) {
    const v = linesAfter(client, texts, { minDx: 10, up: 1, drop: 4 })[0];
    if (v) title.client = cite(v.text, v);
  }
  const project = labelled(/^PROJECT$/)[0];
  if (project) {
    const lines = linesAfter(project, texts, { minDx: 10, up: 2, drop: 8 });
    if (lines[0]) {
      const text = CONTINUES.test(lines[0].text) && lines[1] ? `${lines[0].text} ${lines[1].text}` : lines[0].text;
      title.project = cite(text, lines[0]);
    }
  }
  const dt = labelled(/^DRAWING TITLE$/)[0];
  if (dt) {
    const cand = below(dt, texts, { drop: 8, dx: 80 }).filter((t) => t.x >= dt.x - 4);
    const row = cand[0];
    if (row) {
      const same = cand.filter((t) => Math.abs(t.y - row.y) <= 1).sort((a, b) => a.x - b.x);
      title.drawing_title = cite(same.map((t) => t.text).join(" ").replace(/\s+/g, " "), row);
    }
  }
  return title;
}
