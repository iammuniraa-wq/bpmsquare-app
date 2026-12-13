import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { baseName, isZip, readZip } from "./zip";

type Entry = { name: string; data: Uint8Array; method?: 0 | 8; flags?: number };

/** A minimal zip writer for the tests (CRC is not checked by the reader, so it is left 0). */
function makeZip(entries: Entry[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(enc.encode(e.name));
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(e.data) : Buffer.from(e.data);
    const flags = (e.flags ?? 0) | 0x800;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(e.data.length, 22); local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10); central.writeUInt32LE(body.length, 20); central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

describe("readZip", () => {
  it("opens deflated and stored entries, keeps Arabic names, skips folders and hidden files", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.7 hello hello hello");
    const zip = makeZip([
      { name: "حزمة/كراسة الشروط.pdf", data: pdf },
      { name: "stored.txt", data: new TextEncoder().encode("plain"), method: 0 },
      { name: "folder/", data: new Uint8Array(0), method: 0 },
      { name: "__MACOSX/._x.pdf", data: pdf },
      { name: ".DS_Store", data: pdf },
      { name: "secret.pdf", data: pdf, flags: 1 },
    ]);
    expect(isZip(zip)).toBe(true);
    const out = await readZip(zip);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.files.map((f) => f.name)).toEqual(["كراسة الشروط.pdf", "stored.txt"]);
    expect(new TextDecoder().decode(out.files[0].bytes)).toBe("%PDF-1.7 hello hello hello");
    expect(out.skipped).toEqual([{ name: "secret.pdf", reason: "The file is password protected." }]);
  });
  it("refuses what is not a zip or is damaged", async () => {
    expect((await readZip(new TextEncoder().encode("%PDF-1.7"))).ok).toBe(false);
    const broken = makeZip([{ name: "a.pdf", data: new Uint8Array([1, 2, 3]) }]).slice(0, 40);
    expect((await readZip(broken)).ok).toBe(false);
  });
  it("baseName strips folders and control characters", () => {
    expect(baseName("a\\b/c\u0001.pdf")).toBe("c.pdf");
  });
});
