import { gunzipSync, gzipSync } from "node:zlib";

// The .rapidstart file of a Business Central configuration package: one XML document, UTF-16, inside GZip.
// Written after codeunit 8614 "Config. XML Exchange" and 8619 "Config. Pckg. Compression Mgt." of the open-source base application
// (microsoft/BCApps, src/Layers/W1/BaseApp/System/RapidStart). What the import relies on, and this file keeps:
//  - root <DataList> with the attributes PackageName and Code; Code must equal the code of the package the file is uploaded to;
//  - one element per table; its FIRST child is <TableID>; the records are the children named after the table;
//  - element names are GetElementName(table name / field name);
//  - the fields of the FIRST record define which fields the package has, and its attributes PrimaryKey, ValidateField and ProcessingOrder
//    define how they are applied, so every record carries every field;
//  - values: dates YYYY-MM-DD and decimals with a point (Format(.., 0, 9)), booleans and options as numbers (Format(.., 0, 2)),
//    a date formula between < and >.

export type RsType = "code" | "text" | "int" | "decimal" | "date" | "bool" | "option" | "dateformula";
export type RsField = { name: string; type: RsType; pk?: boolean };
export type RsTable = { id: number; name: string; fields: RsField[] };
export type RsValue = string | number | boolean | null | undefined;
export type RsRow = Record<string, RsValue>;
export type RsData = { table: RsTable; rows: RsRow[] };

const inRanges = (c: number, r: number[][]): boolean => r.some(([a, b]) => c >= a && c <= b);
const RESTRICTED = [[1, 8], [11, 12], [14, 31], [127, 132], [134, 159]];
// 199..402 is the literal range 'Ç'..'ƒ' of codeunit 6224 IsValidXMLNameStartCharacter; the rest is its list of character codes.
const START = [[58, 58], [95, 95], [65, 90], [97, 122], [199, 402], [192, 214], [216, 246], [248, 767], [880, 893], [895, 8191], [8204, 8205], [8304, 8591], [11264, 12271],
  [12289, 55259], [63744, 64975], [65008, 65533]];
const MORE = [[45, 46], [48, 57], [183, 183], [768, 879], [8255, 8256]];
const isStart = (c: number): boolean => !inRanges(c, RESTRICTED) && inRanges(c, START);
const isNameChar = (c: number): boolean => isStart(c) || inRanges(c, MORE);

/** GetElementName of codeunit 8614: "G/L Account" -> GLAccount, "Amount (LCY)" -> AmountLCY, "E-Mail" -> E_Mail, "1099 Code" -> _1099Code. */
export function elementName(name: string): string {
  let s = name.slice(0, 250);
  if (!s) return s;
  if (!isStart(s.charCodeAt(0))) s = "_" + s;
  s = [...s].map((ch, i) => ((i === 0 ? isStart(ch.charCodeAt(0)) : isNameChar(ch.charCodeAt(0))) ? ch : " ")).join("");
  s = s.replace(/[?'`]/g, "").replace(/[<>,./\\+&()%:]/g, " ").replace(/-/g, "_").replace(/ /g, "");
  return s;
}

/** A decimal as Format(.., 0, 9) writes it: point, no thousands separator, never an exponent. */
export function decimalText(n: number): string {
  if (!Number.isFinite(n)) return "";
  const s = (Math.round(n * 1e5) / 1e5).toFixed(5).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
}
export function valueText(type: RsType, v: RsValue): string {
  if (v === null || v === undefined || v === "") return "";
  switch (type) {
    case "bool": return v === true || v === 1 || v === "1" || v === "true" ? "1" : "0";
    case "int": case "option": return String(Math.trunc(Number(v)));
    case "decimal": return decimalText(Number(v));
    case "date": return String(v).slice(0, 10);
    case "dateformula": return `<${String(v).replace(/^<|>$/g, "")}>`;
    default: return String(v);
  }
}

// Characters XML 1.0 does not allow at all would make the whole file unreadable.
const clean = (s: string): string => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "");
const esc = (s: string): string => clean(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A table with fewer records than this is imported in the session of the import itself. Our files are small; one session keeps the
// record numbers in file order, which is what the error list is matched on.
const MIN_COUNT_FOR_ASYNC_IMPORT = 1000000;

/** Fields no record has a value for are left out (primary key fields stay), so the new system does not validate an empty value. */
export function usedFields(d: RsData): RsField[] {
  return d.table.fields.filter((f) => f.pk || d.rows.some((r) => valueText(f.type, r[f.name]) !== ""));
}

export function packageXml(p: { code: string; name: string; data: RsData[] }): string {
  const out: string[] = ['<?xml version="1.0" encoding="UTF-16" standalone="yes"?>'];
  out.push(`<DataList MinCountForAsyncImport="${MIN_COUNT_FOR_ASYNC_IMPORT}" ProductVersion="" PackageName="${esc(p.name.slice(0, 50))}" Code="${esc(p.code)}">`);
  for (const d of p.data) {
    if (!d.rows.length) continue;
    const el = elementName(d.table.name);
    // Primary key fields first: they are evaluated before the record is inserted, the others in this order afterwards.
    const fields = usedFields(d).sort((a, b) => Number(!!b.pk) - Number(!!a.pk));
    out.push(`<${elementName(d.table.name + "List")}><TableID>${d.table.id}</TableID>`);
    d.rows.forEach((row, i) => {
      out.push(`<${el}>`);
      fields.forEach((f, n) => {
        // Key fields are not validated: on a customer or an order, validating "No." would ask for a manual number series.
        const attrs = i === 0 ? `${f.pk ? ' PrimaryKey="1"' : ' ValidateField="1"'} ProcessingOrder="${n + 1}"` : "";
        out.push(`<${elementName(f.name)}${attrs}>${esc(valueText(f.type, row[f.name]))}</${elementName(f.name)}>`);
      });
      out.push(`</${el}>`);
    });
    out.push(`</${elementName(d.table.name + "List")}>`);
  }
  out.push("</DataList>");
  return out.join("");
}

/** UTF-16 little endian with its byte order mark (File.Create(.., TextEncoding::UTF16)), then GZip. */
export function packFile(xml: string): Uint8Array {
  return new Uint8Array(gzipSync(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")])));
}
export const rapidstartFile = (p: { code: string; name: string; data: RsData[] }): Uint8Array => packFile(packageXml(p));

export function unpackFile(bytes: Uint8Array): string {
  const raw = gunzipSync(Buffer.from(bytes));
  if (raw[0] === 0xff && raw[1] === 0xfe) return raw.subarray(2).toString("utf16le");
  return raw.toString("utf8").replace(/^﻿/, "");
}

export type ReadTable = { id: number; element: string; fields: { element: string; pk: boolean; validate: boolean; order: number }[]; rows: Record<string, string>[] };
const unesc = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const attr = (tag: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

/** Reads a file this module wrote back into tables and records. Not a general XML reader. */
export function readFile(bytes: Uint8Array): { code: string; name: string; tables: ReadTable[] } {
  const xml = unpackFile(bytes);
  const root = /<DataList([^>]*)>/.exec(xml)?.[1] ?? "";
  const tables: ReadTable[] = [];
  for (const t of xml.matchAll(/<(\w+)List><TableID>(\d+)<\/TableID>([\s\S]*?)<\/\1List>/g)) {
    const table: ReadTable = { id: Number(t[2]), element: t[1], fields: [], rows: [] };
    for (const r of t[3].matchAll(new RegExp(`<${t[1]}>([\\s\\S]*?)</${t[1]}>`, "g"))) {
      const row: Record<string, string> = {};
      for (const f of r[1].matchAll(/<(\w+)([^>]*)>([\s\S]*?)<\/\1>/g)) {
        row[f[1]] = unesc(f[3]);
        if (!table.rows.length) table.fields.push({ element: f[1], pk: attr(f[2], "PrimaryKey") === "1", validate: attr(f[2], "ValidateField") === "1", order: Number(attr(f[2], "ProcessingOrder") ?? 0) });
      }
      table.rows.push(row);
    }
    tables.push(table);
  }
  return { code: unesc(attr(root, "Code") ?? ""), name: unesc(attr(root, "PackageName") ?? ""), tables };
}
