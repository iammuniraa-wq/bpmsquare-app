import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// UI kit wave 2 (owner decision 2026-12-12): no Save or primary action lives in a bar at the bottom of a screen.
// The WFM module is another client's, locked, and keeps its own bars.
const SRC = path.join(__dirname, "../..");
const BANNED = ["tender-savebar", "est-pricebar", "bpm-form-footer"];

function tsxFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "wfm" || name === "node_modules") continue;
      tsxFiles(full, out);
    } else if (full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("no bottom save bar", () => {
  it("no .tsx outside WFM renders a bottom Save/primary bar class", () => {
    const hits: string[] = [];
    for (const f of tsxFiles(SRC)) {
      const text = readFileSync(f, "utf8");
      for (const b of BANNED) if (text.includes(b)) hits.push(`${path.relative(SRC, f)}: ${b}`);
    }
    expect(hits).toEqual([]);
  }, 60000);

  it("the stylesheet no longer carries the tender/estimate bar rules", () => {
    const css = readFileSync(path.join(SRC, "app/globals.css"), "utf8");
    expect(css).not.toContain(".tender-savebar");
    expect(css).not.toContain(".est-pricebar");
    expect(css).not.toContain(".bpm-main:has(.est-pricebar");
  });
});
