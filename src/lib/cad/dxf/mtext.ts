// Plain text out of DXF text: MTEXT formatting codes, %% codes and \U+XXXX escapes. The raw string is always kept next to the plain one.

const SPECIAL: Record<string, string> = { c: "Ø", d: "°", p: "±", "%": "%" };

/** %%c %%d %%p %%% and \U+XXXX; %%u and %%o (underline, overline) switch nothing on in plain text. */
export function decodeSpecials(s: string): string {
  return s
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%([cdpCDP%])/g, (_m, c: string) => SPECIAL[c.toLowerCase()] ?? "")
    .replace(/%%[uUoOkK]/g, "")
    .replace(/%%(\d{3})/g, (_m, n: string) => String.fromCharCode(Number(n)));
}

export function textToPlain(raw: string): string {
  return decodeSpecials(raw).trim();
}

/** MTEXT to plain text. `\P` is a line break, `^I` a tab, `{...}` grouping and the font/height/colour/width codes vanish (so do the paragraph codes `\pxql;` and `\pi-3,l4;`), a stack `\S1/2;` reads `1/2`. */
export function mtextToPlain(raw: string): string {
  const s = decodeSpecials(raw).replace(/\^I/g, "\t").replace(/\^J/g, "\n");
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "{" || ch === "}") continue;
    if (ch !== "\\") { out += ch; continue; }
    const c = s[i + 1];
    if (c === undefined) break;
    if (c === "P") { out += "\n"; i++; continue; }
    if (c === "p") { // paragraph format (alignment, indents, tab stops): runs to the next semicolon and carries no text
      const end = s.indexOf(";", i + 2);
      i = end < 0 ? s.length : end;
      continue;
    }
    if (c === "~") { out += " "; i++; continue; }
    if (c === "\\" || c === "{" || c === "}") { out += c; i++; continue; }
    if (c === "S") {
      const end = s.indexOf(";", i + 2);
      const body = end < 0 ? s.slice(i + 2) : s.slice(i + 2, end);
      out += body.replace(/[\^#]/g, "/");
      i = end < 0 ? s.length : end;
      continue;
    }
    if ("fFHhCcQqTtWwAa".includes(c)) {
      const end = s.indexOf(";", i + 2);
      i = end < 0 ? s.length : end;
      continue;
    }
    if (c === "M" && s[i + 2] === "+") { i += 6; continue; }
    if ("LlOoKk".includes(c)) { i++; continue; }
    out += c; i++;
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** One line for the list: line breaks become " / ". */
export const oneLine = (s: string): string => s.replace(/\s*\n\s*/g, " / ");
