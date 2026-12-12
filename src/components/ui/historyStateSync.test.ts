import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// Next.js skips its router sync when the state passed to history.replaceState/pushState carries its own marker (__NA), which
// window.history.state always does. The router then keeps the old address, so a later link back to that address (the
// assistant's "Open Tenders" after a switch to Deals) changes nothing on the page. Pass null: Next copies its own state in.
const ROOT = path.resolve(__dirname, "../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("history state and the Next.js router", () => {
  it("no source file hands window.history.state to replaceState or pushState", () => {
    const offenders = walk(ROOT).filter((f) => /history\.(replaceState|pushState)\(\s*window\.history\.state\b/.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => path.relative(ROOT, f))).toEqual([]);
  }, 60_000);
});
