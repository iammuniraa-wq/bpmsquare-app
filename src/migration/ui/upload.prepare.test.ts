import { describe, expect, it } from "vitest";
import { prepareFile } from "./UploadPanel";

const file = (name: string, size: number) => new File([new Uint8Array(size).fill(65)], name);
describe("prepareFile", () => {
  it("gzips a csv and keeps its name", async () => {
    const r = await prepareFile(file("vendors.csv", 6 * 1024 * 1024), true);
    expect("error" in r).toBe(false);
    if (!("error" in r)) { expect(r.packed).toBe(true); expect(r.file.name).toBe("vendors.csv"); expect(r.file.size).toBeLessThan(4.4 * 1024 * 1024); }
  });
  it("refuses a csv above 20 MB, a big xlsx, and a csv that stays big when packed", async () => {
    expect(await prepareFile(file("a.csv", 21 * 1024 * 1024), true)).toEqual({ error: "This file is too big. Split it into two files." });
    expect(await prepareFile(file("a.xlsx", 5 * 1024 * 1024), true)).toEqual({ error: "This Excel file is too big. Save it as CSV and upload that." });
    const noise = new Uint8Array(4.6 * 1024 * 1024);
    for (let i = 0; i < noise.length; i += 65536) crypto.getRandomValues(noise.subarray(i, i + 65536));
    expect(await prepareFile(new File([noise], "n.csv"), true)).toEqual({ error: "This file is too big. Split it into two files." });
  }, 120000);
  it("sends a small file as it is, and a csv up to 4 MB without CompressionStream", async () => {
    expect((await prepareFile(file("a.xlsx", 1000), true))).toMatchObject({ packed: false });
    expect((await prepareFile(file("a.csv", 3 * 1024 * 1024), false))).toMatchObject({ packed: false });
    expect(await prepareFile(file("a.csv", 5 * 1024 * 1024), false)).toEqual({ error: "This file is too big. Split it into two files." });
  });
});
