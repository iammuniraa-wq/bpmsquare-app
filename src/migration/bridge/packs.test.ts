// Every statement the bridge packs really build has to pass the program's own check, in PowerShell 5.1. Skipped when not on Windows.
import { afterAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { METRICS, OBJECT_IDS, type BridgePack, type ReadContext, type SourceSchema } from "../contract";
import { BRIDGE_PACKS } from "../sources";
import { bridgeProgram } from "./program";

const here = dirname(fileURLToPath(import.meta.url));
const sources = join(here, "..", "sources");

/** A database that has every table, with every column any pack names. NAV needs the real names (in both spellings); the others only ask "is it there". */
function everything(): SourceSchema {
  const text = ["navPack.ts", "navSql.ts"].map((f) => readFileSync(join(sources, f), "utf8")).join("\n");
  const names = [...text.matchAll(/"([A-Za-z][^"\n]{0,60})"/g)].map((m) => m[1]);
  const spelled = names.flatMap((n) => [n, n.replace(/[."\\/'%\][]/g, "_"), n.replace(/[."\\/']/g, "_")]).map((n) => n.toUpperCase());
  const columns = [...new Set(spelled)];
  columns.includes = () => true;
  return new Proxy({ ANY: columns } as SourceSchema, { get: () => columns, has: () => true });
}

const COMPANIES = ["ceu", "CRONUS Int. Ltd's (W.W.) Co", "Acme; Sons -- [North] /* x */"];

function statements(pack: BridgePack): { name: string; sql: string }[] {
  const out: { name: string; sql: string }[] = [{ name: "companies", sql: pack.companiesSql }, { name: "schema", sql: pack.schemaSql }];
  for (const [kind, schema] of [["full", everything()], ["empty", {}]] as const) {
    for (const company of COMPANIES) {
      const ctx: ReadContext = { company, schema, cutover: "2026-12-31" };
      const add = (name: string, build: () => string | null | undefined): void => {
        let sql: string | null | undefined;
        // A pack may refuse a company name it cannot put into a statement; then there is nothing to check.
        try { sql = build(); } catch (e) { if (company !== "ceu") return; throw e; }
        if (sql) out.push({ name: `${kind} ${company} ${name}`, sql });
      };
      add("currency", () => pack.currencySql?.(ctx));
      for (const o of OBJECT_IDS) add(o, () => pack.sql(o, ctx));
      for (const m of METRICS) add(`total ${m}`, () => pack.totalSql(m, ctx));
    }
  }
  return out;
}

describe.skipIf(process.platform !== "win32")("the statements of the packs pass the bridge check", () => {
  const dir = mkdtempSync(join(tmpdir(), "bridge-packs-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("ax2009, ax2012, nav, bc_onprem and gp", { timeout: 170000 }, async () => {
    const all = Object.entries(BRIDGE_PACKS).flatMap(([id, pack]) => statements(pack!).map((s) => ({ name: `${id} ${s.name}`, sql: s.sql })));
    expect(Object.keys(BRIDGE_PACKS).sort()).toEqual(["ax2009", "ax2012", "bc_onprem", "gp", "nav"]);
    for (const id of Object.keys(BRIDGE_PACKS)) expect(all.filter((x) => x.name.startsWith(`${id} full ceu `)).length, id).toBeGreaterThan(15);
    const unique = [...new Set(all.map((x) => x.sql))];
    const script = join(dir, "bridge.ps1");
    const cases = join(dir, "cases.json");
    writeFileSync(script, bridgeProgram({ url: "https://app.bpmsquare.com" }), "latin1");
    writeFileSync(cases, JSON.stringify(unique), "utf8");
    const out = await new Promise<string>((done, fail) => {
      const p = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(here, "test", "check-harness.ps1"), "-Script", script, "-Cases", cases]);
      let text = ""; let err = "";
      p.stdout.on("data", (d) => { text += d; });
      p.stderr.on("data", (d) => { err += d; });
      p.on("close", () => (err ? fail(new Error(err)) : done(text)));
    });
    const why = JSON.parse(out) as { why: string | null }[];
    expect(why).toHaveLength(unique.length);
    const refused = why.flatMap((w, i) => (w.why === null ? [] : [`${all.find((x) => x.sql === unique[i])!.name}: ${w.why}\n${unique[i].slice(0, 300)}`]));
    expect(refused.slice(0, 10)).toEqual([]);
  });
});
