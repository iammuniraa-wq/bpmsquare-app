import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { imapClient } from "./imapClient";

const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
});

describe("IMAP connections", () => {
  it("a socket timeout is logged, not thrown", () => {
    const client = imapClient({ host: "mail.invalid", port: 993, secure: true, auth: { user: "u", pass: "p" }, logger: false });
    expect(() => client.emit("error", Object.assign(new Error("Socket timeout"), { code: "ETIMEOUT" }))).not.toThrow();
    client.close();
  });

  it("are only made in imapClient.ts, so none can be left without a listener", () => {
    const offenders = sources("src").filter((f) => !f.endsWith("imapClient.ts") && /new\s+ImapFlow\s*\(/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
