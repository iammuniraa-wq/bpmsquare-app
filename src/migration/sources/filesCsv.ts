// Reading a CSV file: which text encoding, which separator, quotes.
import { FILE_LIMITS, FileError } from "./filesGuard";

/** UTF-8 (with or without BOM), UTF-16 with a BOM or recognisable without one, otherwise Windows-1252, which is what Excel on Windows writes. */
export function decodeText(bytes: Uint8Array): string {
  let text: string;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) text = new TextDecoder("utf-8").decode(bytes.subarray(3));
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder("utf-16le").decode(bytes.subarray(2));
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder("utf-16be").decode(bytes.subarray(2));
  else {
    // Text in UTF-16 without a BOM is mostly zero bytes at every second place.
    const n = Math.min(bytes.length, 4000);
    let even = 0;
    let odd = 0;
    for (let i = 0; i < n; i++) if (bytes[i] === 0) (i % 2 === 0 ? even++ : odd++);
    if (n >= 4 && odd * 3 > n) text = new TextDecoder("utf-16le").decode(bytes);
    else if (n >= 4 && even * 3 > n) text = new TextDecoder("utf-16be").decode(bytes);
    else {
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        text = new TextDecoder("windows-1252").decode(bytes);
      }
    }
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.includes("\u0000")) throw new FileError("That does not look like a text file. If it is an Excel file, save it as .xlsx first.");
  return text;
}

const CANDIDATES = [",", ";", "\t"] as const;

/** The separator that occurs most often in the first line outside quotes; "sep=;" on the first line (an Excel habit) wins. */
export function detectDelimiter(text: string): { delimiter: string; skip: number } {
  const sep = /^sep=(.)\r?\n/i.exec(text);
  if (sep) return { delimiter: sep[1], skip: sep[0].length };
  const count: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === "\n" || c === "\r")) { if (Object.values(count).some((v) => v > 0)) break; }
    else if (!quoted && c in count) count[c]++;
  }
  const best = CANDIDATES.reduce((a, b) => (count[b] > count[a] ? b : a), ",");
  return { delimiter: best, skip: 0 };
}

/** Rows of cells as text. Quotes may hold the separator, line breaks and "" for a quote. Rows with nothing in them are dropped. */
export function parseCsvText(text: string, delimiter: string, skip = 0): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let wasQuoted = false;
  const endCell = () => { row.push(cell); cell = ""; wasQuoted = false; };
  const endRow = () => {
    endCell();
    if (row.some((c) => c.trim() !== "")) {
      rows.push(row);
      if (rows.length > FILE_LIMITS.maxRows + 1) throw new FileError(`The file has more than ${FILE_LIMITS.maxRows.toLocaleString("en-US")} rows. A second file replaces the first, so remove the rows you do not need.`);
    }
    row = [];
  };
  for (let i = skip; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === "" && !wasQuoted) { quoted = true; wasQuoted = true; }
    else if (c === delimiter) endCell();
    else if (c === "\n") endRow();
    else if (c === "\r") { if (text[i + 1] === "\n") i++; endRow(); }
    else cell += c;
  }
  if (quoted) throw new FileError("A quotation mark in the file is never closed. Check the file in a text editor.");
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}
