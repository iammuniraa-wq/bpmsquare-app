// Real tests of the bridge program: PowerShell 5.1 parses it, checks statements, and runs its whole loop against a local http server with a fake reader.
// Skipped when not on Windows.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { bridgeCommand, bridgeProgram } from "./program";
import { newToken } from "./token";

const win = process.platform === "win32";
const here = dirname(fileURLToPath(import.meta.url));
let dir = "";

const run = (args: string[], timeoutMs = 90000): Promise<{ code: number | null; out: string; err: string }> => new Promise((done) => {
  const p = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", ...args], { windowsHide: true });
  let out = ""; let err = "";
  const timer = setTimeout(() => p.kill(), timeoutMs);
  p.stdout.on("data", (d) => { out += d; });
  p.stderr.on("data", (d) => { err += d; });
  p.on("close", (code) => { clearTimeout(timer); done({ code, out, err }); });
});

const GOOD = [
  "SELECT 1",
  "select [No_], [Name] from [CRONUS International Ltd_$Customer] with (nolock)",
  "SELECT [Last Date Modified], [Update Date], [Update...], [Delete], [Insert Flag] FROM [Cust]",
  "SELECT [App Id {63ca2fa4-4f03-4f2b-a480-172fef340d3f}] FROM [Company$Item$63ca2fa4-4f03-4f2b-a480-172fef340d3f]",
  "WITH x AS (SELECT 1 AS a) SELECT a FROM x",
  "  \r\n -- note; drop\r\n SELECT a FROM t",
  "SELECT 'DELETE; DROP TABLE x' AS t",
  "SELECT 'it''s; fine; INSERT' AS t",
  "SELECT \"Update\" FROM t",
  "SELECT a.UpdatedBy, a.CreateDate, a.CREATEDDATETIME, a.Dataareaid, a.Insert_Flag FROM T a",
  "/* insert; delete */ SELECT 1",
  "/* a /* nested; */ still comment; drop */ SELECT 1",
  "SELECT ISNULL(x, 0) AS y FROM t WHERE d > '2020-01-01' AND e IN ('a;b', N'c')",
  "SELECT TOP 10 * FROM [dbo].[LEDGERTRANS] AS L WITH (NOLOCK) WHERE L.DATAAREAID = 'cu01'",
  "SELECT [a]]b] FROM t",
  "SELECT [No_] FROM [Acme; Sons$Customer] WHERE x = 1",
  "SELECT 1 AS [x -- y]",
  "SELECT /* c */ 1 -- end",
];
const BAD = [
  "", "   ", "-- only a comment", "DELETE FROM t", "INSERT INTO t VALUES (1)", "UPDATE t SET a = 1", "MERGE t USING s ON 1=1",
  "SELECT 1; DROP TABLE t", "SELECT 1;", "SELECT 1 /* x */ ; --", "SELECT * INTO x FROM y", "EXEC sp_who", "EXECUTE ('select 1')",
  "SELECT 1 DELETE FROM t", "WITH x AS (SELECT 1 a) DELETE FROM t", "sELeCt 1 uPdAtE t sEt a = 1", "SELECT 1 /* */ DROP TABLE x",
  "SELECT 1\nGO\nDROP TABLE x", "SELECT 1 -- x\nDELETE FROM t", "SELECT * FROM OPENROWSET('a','b','c')", "SELECT * FROM OPENQUERY(a, 'select 1')",
  "SELECT xp_cmdshell('dir')", "SELECT * FROM sys.sp_who", "SELECT 'abc", "SELECT [abc", "SELECT \"abc", "/* open SELECT 1", "TRUNCATE TABLE t",
  "GRANT SELECT ON t TO u", "ALTER TABLE t ADD c int", "CREATE TABLE t (a int)", "DECLARE @x int SELECT @x", "SET NOCOUNT ON SELECT 1",
  "SELECT 1 WAITFOR DELAY '00:00:10'", "BACKUP DATABASE x TO DISK = 'y'", "DBCC CHECKDB", "USE master SELECT 1", "(SELECT 1)",
  "WITH", "SHUTDOWN", "KILL 55", "SELECT 1 OPTION (RECOMPILE) EXEC x",
];

type Seen = { job: string; seq: number; columns: string[]; rows: unknown[][]; done: boolean; error?: string; gzip: boolean; auth: string; bytes: number };
type FakeServer = { url: string; close(): Promise<void>; rows: Seen[]; hellos: unknown[]; failed: string[]; nextCalls: number };
const startServer = async (token: string, jobs: { id: string; sql: string; chunk: number }[]): Promise<FakeServer> => {
  const queue = [...jobs];
  const state: FakeServer = { url: "", close: async () => undefined, rows: [], hellos: [], failed: [], nextCalls: 0 };
  let failedOnce = false;
  const read = (req: IncomingMessage) => new Promise<Buffer>((ok) => { const c: Buffer[] = []; req.on("data", (d) => c.push(d)); req.on("end", () => ok(Buffer.concat(c))); });
  const send = (res: ServerResponse, status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const server: Server = createServer(async (req, res) => {
    const auth = String(req.headers.authorization ?? "");
    if (auth !== `Bearer ${token}`) return send(res, 401, { error: "bad token" });
    const raw = await read(req);
    const gzip = req.headers["content-encoding"] === "gzip";
    const body = JSON.parse((gzip ? gunzipSync(raw) : raw).toString("utf8")) as Record<string, unknown>;
    if (req.url === "/api/migration/bridge/hello") { state.hellos.push(body); return send(res, 200, { ok: true }); }
    if (req.url === "/api/migration/bridge/next") {
      state.nextCalls++;
      const job = queue.shift() ?? null;
      return send(res, 200, { job, wait: 1 });
    }
    if (req.url === "/api/migration/bridge/rows") {
      const b = body as unknown as Seen;
      if (b.job === "j-retry" && !failedOnce) { failedOnce = true; state.failed.push(`${b.job}:${b.seq}`); return send(res, 503, { error: "try later" }); }
      state.rows.push({ ...b, gzip, auth, bytes: raw.length });
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: "no" });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  state.url = `http://127.0.0.1:${port}`;
  state.close = () => new Promise((ok) => { server.close(() => ok()); server.closeAllConnections(); });
  return state;
};

describe("bridgeProgram", () => {
  it("only accepts https (and 127.0.0.1 for tests) and escapes nothing from the address", () => {
    expect(bridgeProgram({ url: "https://app.bpmsquare.com/" })).toContain("$script:BaseUrl = 'https://app.bpmsquare.com'");
    expect(() => bridgeProgram({ url: "http://app.bpmsquare.com" })).toThrow();
    expect(() => bridgeProgram({ url: "https://x.com'; Remove-Item *; '" })).toThrow();
    expect(() => bridgeProgram({ url: "ftp://x.com" })).toThrow();
    expect(() => bridgeProgram({ url: "http://127.0.0.1:8123" })).not.toThrow();
  });
  it("is ASCII with CRLF line ends and never prints the token", () => {
    const text = bridgeProgram({ url: "https://app.bpmsquare.com" });
    // eslint-disable-next-line no-control-regex
    expect(/[^\x00-\x7f]/.test(text)).toBe(false);
    expect(text.split("\n").every((l) => l === "" || l.endsWith("\r"))).toBe(true);
    expect(text).toContain("ApplicationIntent");
    expect(text).toContain("READ UNCOMMITTED");
  });
  it("gives the command the client runs", () => {
    expect(bridgeCommand()).toBe("powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\BPMSquare-Bridge.ps1 -Server SQLSRV01 -Database MicrosoftDynamicsAX");
  });
});

describe.skipIf(!win)("the program in PowerShell 5.1", () => {
  let script = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "bridge-test-"));
  });
  afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it("parses without syntax errors", { timeout: 60000 }, async () => {
    script = join(dir, "bridge.ps1");
    writeFileSync(script, bridgeProgram({ url: "https://app.bpmsquare.com" }), "latin1");
    const r = await run(["-File", join(here, "test", "parse-harness.ps1"), "-Script", script]);
    expect(r.out + r.err).toContain("PARSED");
    expect(r.code).toBe(0);
  });

  it("refuses everything but one SELECT, and lets real statements through", { timeout: 60000 }, async () => {
    const cases = join(dir, "cases.json");
    writeFileSync(cases, JSON.stringify([...GOOD, ...BAD]), "utf8");
    const r = await run(["-File", join(here, "test", "check-harness.ps1"), "-Script", script, "-Cases", cases]);
    expect(r.err).toBe("");
    const rows = JSON.parse(r.out) as { sql: string; why: string | null }[];
    expect(rows).toHaveLength(GOOD.length + BAD.length);
    expect(rows.filter((x, i) => i < GOOD.length && x.why !== null).map((x) => `${x.sql} -> ${x.why}`)).toEqual([]);
    expect(rows.filter((x, i) => i >= GOOD.length && x.why === null).map((x) => x.sql)).toEqual([]);
  });

  it("runs the whole loop: chunks, types, errors, retries, gzip, no token on screen", async () => {
    const token = newToken();
    const jobs = [
      { id: "j-types", sql: "SELECT 'types'", chunk: 100 },
      { id: "j-many", sql: "SELECT 'many'", chunk: 3 },
      { id: "j-big", sql: "SELECT 'big'", chunk: 1000 },
      { id: "j-empty", sql: "SELECT 'empty'", chunk: 10 },
      { id: "j-bad", sql: "DELETE FROM [Company$Cust]", chunk: 10 },
      { id: "j-boom", sql: "SELECT 'boom'", chunk: 10 },
      { id: "j-mid", sql: "SELECT 'midboom'", chunk: 1 },
      { id: "j-retry", sql: "SELECT 'retry'", chunk: 100 },
    ];
    const srv = await startServer(token, jobs);
    try {
      const file = join(dir, "loop.ps1");
      writeFileSync(file, bridgeProgram({ url: srv.url }), "latin1");
      const r = await run(["-File", join(here, "test", "loop-harness.ps1"), "-Script", file, "-Token", token]);
      expect(r.out + "\nERR:" + r.err + "\nCODE:" + r.code).toContain("RESULT:ok");
      expect(r.out + r.err).not.toContain(token);
      expect(srv.hellos).toHaveLength(1);
      expect((srv.hellos[0] as { version: string }).version).toBe("1.0.0");
      expect(srv.rows.every((x) => x.gzip && x.auth === `Bearer ${token}`)).toBe(true);
      const of = (id: string) => srv.rows.filter((x) => x.job === id);

      const types = of("j-types");
      expect(types).toHaveLength(1);
      expect(types[0].error).toBeUndefined();
      expect(types[0].seq).toBe(1);
      expect(types[0].done).toBe(true);
      expect(types[0].columns.slice(0, 5)).toEqual(["i", "big", "small", "dec", "dec2"]);
      const row = Object.fromEntries(types[0].columns.map((c, i) => [c, types[0].rows[0][i]]));
      expect(row).toEqual({
        i: 42, big: "9007199254740993", small: 123456789012, dec: 1234.5, dec2: "12345678901234.567891", f: 1.5, nan: null,
        dt: "2024-03-01T23:59:59.123", dt2: "1999-12-31T00:00:00", dto: "2024-03-01T10:00:00+05:30", ts: "13:45:10",
        g: "3f2504e0-4f89-11d3-9a0c-0305e82c3301", b: true, bin: null, s: "a\"b\\c\ttab\nline \u00e9 \u{1F600} \u0001", n: null, c: "X", neg: -0.005,
      });

      expect(of("j-many").map((x) => [x.seq, x.rows.length, x.done])).toEqual([[1, 3, false], [2, 3, false], [3, 1, true]]);
      expect(of("j-many").flatMap((x) => x.rows.map((y) => y[0]))).toEqual([1, 2, 3, 4, 5, 6, 7]);

      const big = of("j-big");
      expect(big.map((x) => x.rows.length)).toEqual([3, 2]);
      expect(big.map((x) => x.done)).toEqual([false, true]);

      expect(of("j-empty")).toMatchObject([{ seq: 1, done: true, rows: [], columns: ["a", "b"] }]);

      const bad = of("j-bad");
      expect(bad).toHaveLength(1);
      expect(bad[0].done).toBe(true);
      expect(bad[0].error).toMatch(/Refused by the bridge/);

      const boom = of("j-boom");
      expect(boom).toHaveLength(1);
      expect(boom[0].error).toContain("Invalid object name 'Missing'");
      expect(boom[0].error).not.toContain(token);

      const mid = of("j-mid");
      expect(mid.map((x) => [x.seq, x.done, !!x.error])).toEqual([[1, false, false], [2, true, true]]);
      expect(mid[1].error).toContain("Lock request time out");

      expect(srv.failed).toEqual(["j-retry:1"]);
      expect(of("j-retry")).toMatchObject([{ seq: 1, done: true, rows: [[1]] }]);
      expect(srv.nextCalls).toBe(jobs.length + 1);
    } finally { await srv.close(); }
  }, 120000);

  it("stops with a clear message when the token is refused, without printing it", async () => {
    const good = newToken();
    const wrong = newToken();
    const srv = await startServer(good, []);
    try {
      const file = join(dir, "refuse.ps1");
      writeFileSync(file, bridgeProgram({ url: srv.url }), "latin1");
      const r = await run(["-File", join(here, "test", "loop-harness.ps1"), "-Script", file, "-Token", wrong]);
      expect(r.out).toMatch(/RESULT:stop BPMSquare refused this token \(401\)/);
      expect(r.out + r.err).not.toContain(wrong);
    } finally { await srv.close(); }
  }, 60000);

  it("-Check reports a database it cannot reach, and never shows the token", async () => {
    const token = newToken();
    const srv = await startServer(token, []);
    try {
      const file = join(dir, "check.ps1");
      writeFileSync(file, bridgeProgram({ url: srv.url }), "latin1");
      const r = await run(["-File", file, "-Server", "127.0.0.1,1", "-Database", "x", "-Token", token, "-Check"], 120000);
      expect(r.code).toBe(1);
      expect(r.out).toContain("Database   FAILED");
      expect(r.out).toContain("BPMSquare  OK");
      expect(r.out + r.err).not.toContain(token);
      expect(srv.hellos).toHaveLength(1);
    } finally { await srv.close(); }
  }, 150000);

  it("keeps the harness files in the repo readable", () => {
    expect(readFileSync(join(here, "test", "loop-harness.ps1"), "utf8")).toContain("Start-Bridge");
    expect(resolve(here)).toContain("bridge");
  });
});
