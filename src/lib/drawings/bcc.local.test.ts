import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { scheduleReader } from "./schedule";

// A proof against the client's own file, run only when BCC_XLSX points at it (the workbook is the client's and is not kept in the repository).
//   BCC_XLSX="C:/path/BCC.xlsx" npx vitest run src/lib/drawings/bcc.local.test.ts
const path = process.env.BCC_XLSX;
describe.skipIf(!path || !existsSync(path))("the PCBS BCC workbook through the schedule reader", () => {
  it("reads the 89 elements that carry a quantity, with their volumes and the extra columns", async () => {
    const bytes = new Uint8Array(readFileSync(path!));
    const r = await scheduleReader.read({ name: "BCC.xlsx", bytes });
    if (!r.ok) throw new Error(r.error);
    if (process.env.BCC_DUMP) {
      console.log(JSON.stringify({ map: r.map, extra: r.extraColumns, first: r.elements[0], warnings: r.warnings.slice(0, 12), skipped: r.skipped, n: r.elements.length, units: r.units }, null, 1));
    }
    expect(r.elements.length).toBe(89);
    expect(r.elements[0]).toMatchObject({ element_code: "P26/29-C20M-MO-IPL-1001", qty: 22, volume_m3: 2.71 });
  });
});
