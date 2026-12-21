import { describe, expect, it, vi } from "vitest";
import { createElement as create, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import type { ProjectView } from "../contract";
import { ListBody } from "./MigrationList";
import NewMigration, { defaultName } from "./NewMigration";
import { ConfirmPanel, ProjectFrame, ProjectGate, ProgressLine, primaryFor } from "./ProjectScreen";
import Overview, { groupBars, systemAction, waitingAction } from "./Overview";
import Companies, { applyMode, companyChanges, companyProblem, mergeTargets } from "./Companies";
import ConnectPanel, { connectProblem } from "./ConnectPanel";
import BridgePanel, { BRIDGE_COMMAND, bridgeStatus } from "./BridgePanel";
import StartPanel from "./StartPanel";
import CopyPanel, { copyCandidates, copyProblem, type CopyForm } from "./CopyPanel";
import FinalPanel, { finalFacts } from "./FinalPanel";
import type { TabProps } from "./api";
import { duration, recordTotals, runName, systemChip } from "./words";
import { co, companies, run, sampleList, sampleView, withStage } from "./screens1.fixture";

// Outside the app there is no router; the screens only need its two hooks.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const el = create as unknown as (c: unknown, p: object | null, ...k: unknown[]) => ReactElement;
const html = (e: ReactElement) => renderToString(e).replace(/<!-- -->/g, "");
const noop = () => undefined;
const tab = (view: ProjectView): TabProps => ({ id: "p1", view, act: noop, reload: async () => undefined, setView: noop });
const count = (text: string, part: string) => text.split(part).length - 1;

describe("the list", () => {
  it("shows each state: loading, update needed, error with a retry, empty with the one next step, rows", () => {
    expect(html(el(ListBody, { state: { status: "loading" }, onRetry: noop, onOpen: noop }))).toContain('aria-busy="true"');
    expect(html(el(ListBody, { state: { status: "update" }, onRetry: noop, onOpen: noop }))).toContain("An update is needed");
    const failed = html(el(ListBody, { state: { status: "error", message: "The server did not answer." }, onRetry: noop, onOpen: noop }));
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Try again");
    const empty = html(el(ListBody, { state: { status: "ready", rows: [] }, onRetry: noop, onOpen: noop }));
    expect(empty).toContain("No migration yet");
    expect(count(empty, "bpm-btn-primary")).toBe(1);
    const rows = html(el(ListBody, { state: { status: "ready", rows: sampleList }, onRetry: noop, onOpen: noop }));
    expect(rows).toContain('href="/migration/p1"');
    expect(rows).toContain("AX 2012");
    expect(rows).toContain("35,683 of 35,759");
    expect(rows).toContain("Finished");
  });
});

describe("new migration", () => {
  it("offers every old system, both new systems and the ways of reading that fit, with one primary button", () => {
    const out = html(el(NewMigration, null));
    for (const word of ["AX 2009", "AX 2012", "NAV", "Business Central on-premises", "GP", "Files", "Bridge on your server", "Upload files"]) expect(out).toContain(word);
    expect(out).not.toContain("Online sign-in");
    expect(count(out, 'aria-pressed="true"')).toBe(3);
    expect(count(out, "bpm-btn-primary")).toBe(1);
    expect(out).toContain(`value="${defaultName("ax2012", "fo").replace("&", "&amp;")}"`);
  });
});

describe("the project header", () => {
  const frame = (view: ProjectView) => html(el(ProjectFrame, {
    view, primary: primaryFor(view), busy: null, menu: null, problem: null, onDismiss: noop, onAct: noop,
  }, "BODY"));

  it("has the name, the number, the stage and at most one primary button, and no tabs", () => {
    const out = frame(sampleView());
    expect(out).toContain("Al Noor Group to D365");
    expect(out).toContain("MIG-0001");
    expect(out).toContain("Testing");
    expect(count(out, "bpm-btn-primary")).toBe(1);
    expect(out).toContain("Fix now");
    expect(out).toContain("BODY");
    expect(out).not.toContain('role="tab"');
    expect(out).not.toContain('role="tabpanel"');
  });
  it("gives the primary button to the next step, and to nobody when finished, cleared or at work", () => {
    expect(primaryFor(withStage(sampleView(), "live"))).toBeNull();
    expect(primaryFor(withStage(sampleView(), "cleared"))).toBeNull();
    expect(primaryFor(sampleView({ activity: { label: "Loading vendors", done: 1, total: 4 } }))).toBeNull();
    const here = sampleView({ next: { title: "See what was not loaded", text: "", button: "Open runs", action: "tab:runs" } });
    expect(primaryFor(here)).toEqual({ label: "Open runs", action: "tab:runs" });
    expect(primaryFor(sampleView({ next: { title: "Finished", text: "", button: null, action: "none" } }))).toBeNull();
  });
  it("shows work in progress as a progress line a screen reader hears", () => {
    const out = html(el(ProgressLine, { activity: { label: "Reading customers", done: 1200, total: 3284 } }));
    expect(out).toContain('role="status"');
    expect(out).toContain('aria-valuenow="1200"');
    expect(out).toContain("1,200 of 3,284");
    expect(html(el(ProgressLine, { activity: { label: "Checking", done: 0, total: 0 } }))).not.toContain("aria-valuenow");
    expect(frame(sampleView({ activity: { label: "Reading customers", done: 1, total: 2 } }))).toContain("Reading customers");
  });
  it("covers loading, the update that is needed and an error with a retry before there is a project", () => {
    expect(html(el(ProjectGate, { state: "loading", onRetry: noop }))).toContain('aria-busy="true"');
    expect(html(el(ProjectGate, { state: "update", onRetry: noop }))).toContain("An update is needed");
    const out = html(el(ProjectGate, { state: "error", message: "Not found.", onRetry: noop }));
    expect(out).toContain("Not found.");
    expect(out).toContain("Try again");
  });
  it("asks before clearing or deleting, and says what goes and what stays", () => {
    const clear = html(el(ConfirmPanel, { kind: "clear", name: "Al Noor", busy: false, error: null, onClose: noop, onConfirm: noop }));
    expect(clear).toContain('role="dialog"');
    expect(clear).toContain("Runs and totals, as proof");
    expect(clear).toContain("This cannot be undone.");
    expect(clear).toContain("bpm-btn-danger");
    expect(html(el(ConfirmPanel, { kind: "delete", name: "Al Noor", busy: false, error: "Another run is still going.", onClose: noop, onConfirm: noop }))).toContain("Another run is still going.");
  });
});

describe("the overview", () => {
  it("shows both systems, the five steps, the next step and what waits", () => {
    const out = html(el(Overview, tab(sampleView())));
    expect(out).toContain("Bridge connected");
    expect(out).toContain("Test system connected");
    expect(out).toContain('aria-current="step"');
    expect(out).toContain("76 records are waiting.");
    expect(out).toContain("Fix now");
    expect(count(out, "bpm-btn-primary")).toBe(1);
    expect(out).toContain("Tax group VAT-OLD");
    expect(out).toContain("19 records");
    expect(out).toContain("23,512 of 23,588 ready");
  });
  it("says so when nothing was read, nothing waits, reading stopped, it is finished or cleared", () => {
    const fresh = sampleView({ objects: [], waiting: [], bridge: null, next: { title: "Connect the old system", text: "A small program on your server reads the records.", button: "Set up", action: "bridge" } });
    const out = html(el(Overview, tab(fresh)));
    expect(out).toContain("Nothing read yet");
    expect(out).toContain("Nothing waiting");
    expect(out).toContain("Bridge not connected");
    expect(html(el(Overview, tab(sampleView({ problem: "The bridge lost the database." }))))).toContain("Reading stopped.");
    const live = html(el(Overview, tab(sampleView({ ...withStage(sampleView(), "live"), waiting: [], next: { title: "Finished", text: "The new system is live with matched totals.", button: null, action: "none" } }))));
    expect(live).toContain("Finished.");
    expect(live).toContain("Live");
    expect(live).not.toContain("bpm-btn-primary");
    const cleared = withStage(sampleView({ waiting: [] }), "cleared");
    expect(systemChip(cleared, "old").label).toBe("Cleared");
    expect(systemAction(cleared, "old")).toBeNull();
  });
  it("hides the next step's button while work is going on", () => {
    expect(html(el(Overview, tab(sampleView({ activity: { label: "Checking", done: 0, total: 0 } }))))).not.toContain("bpm-btn-primary");
  });
  it("adds up the groups and sends a waiting line to the place that decides it", () => {
    expect(groupBars(sampleView()).map((g) => [g.label, g.ready, g.waiting])).toEqual([["Set-up", 412, 0], ["Master data", 19990, 76], ["Open documents", 1872, 0], ["Opening balances", 1238, 0]]);
    expect(recordTotals(sampleView())).toEqual({ total: 23588, ready: 23512, waiting: 76 });
    expect(waitingAction(sampleView().waiting[0])).toBe("object:vendors:values");
    expect(waitingAction({ list: null, object: "customers", field: null, value: null, label: "Customer 10042", count: 1 })).toBe("object:customers:records");
    expect(systemAction(sampleView(), "new")).toEqual({ label: "Change test", action: "connect:target_test" });
    expect(systemAction(withStage(sampleView(), "signed_off"), "new")).toEqual({ label: "Connect production", action: "connect:target_live" });
    const files = sampleView();
    files.project.access = "files";
    expect(systemAction(files, "old")).toEqual({ label: "Upload", action: "upload" });
    expect(systemChip(files, "old").label).toBe("Files uploaded");
  });
});

describe("companies", () => {
  it("lists old and new company, how it moves and what changes; each line opens with the keyboard", () => {
    const out = html(el(Companies, tab(sampleView())));
    expect(out).toContain("Al Noor Jeddah branch");
    expect(out).toContain("With changes");
    expect(out).toContain("Not moved");
    expect(out).toContain("Becomes part of ANT1, Numbers start with J-");
    expect(count(out, 'aria-haspopup="dialog"')).toBe(4);
  });
  it("has an empty state with the next step, and is read-only once finished", () => {
    const empty = html(el(Companies, tab(sampleView({ companies: [], next: { title: "Read the old system", text: "", button: "Read now", action: "read" } }))));
    expect(empty).toContain("No companies yet");
    expect(empty).toContain("Read now");
    expect(html(el(Companies, tab(withStage(sampleView(), "live"))))).not.toContain("aria-haspopup");
  });
  it("keeps each way of moving consistent", () => {
    const nor = companies[0];
    expect(companyChanges(nor)).toBe("New code");
    expect(companyChanges(companies[1])).toBe("");
    expect(applyMode(nor, "skip", companies)).toMatchObject({ mode: "skip", new_code: "", new_currency: null });
    expect(applyMode(nor, "as_is", companies)).toMatchObject({ mode: "as_is", new_code: "NOR", new_name: "Al Noor Trading Co." });
    expect(applyMode(companies[3], "merge", companies)).toMatchObject({ mode: "merge", new_code: "ANT1" });
    expect(applyMode(companies[3], "change", companies)).toMatchObject({ mode: "change", new_code: "TST", new_name: "Test company" });
    expect(mergeTargets(companies, "NOR").map((t) => t.code)).toEqual(["NOI"]);
  });
  it("names what is wrong before saving", () => {
    expect(companyProblem(companies[0], companies, "fo")).toBeNull();
    expect(companyProblem(co({ new_code: "ANT01" }), companies, "fo")).toMatch(/at most 4/);
    expect(companyProblem(co({ new_code: "ANT01" }), companies, "bc")).toBeNull();
    expect(companyProblem(co({ new_code: " " }), companies, "fo")).toMatch(/code/);
    expect(companyProblem(co({ new_currency: "RIYAL" }), companies, "fo")).toMatch(/three letters/);
    expect(companyProblem(co({ old_code: "NJD", mode: "merge", new_code: "GONE" }), companies, "fo")).toMatch(/merge into/);
    expect(companyProblem(companies[2], companies, "fo")).toBeNull();
  });
});

describe("the panels", () => {
  it("Connect: keeps the stored secret when the field is left empty and never shows it", () => {
    const out = html(el(ConnectPanel, { id: "p1", role: "target_test", view: sampleView(), onClose: noop, onChanged: async () => undefined }));
    expect(out).toContain('role="dialog"');
    expect(out).toContain("Saved. Leave empty to keep it.");
    expect(out).toMatch(/<input[^>]*type="password"[^>]*value=""/);
    expect(out).toContain("https://alnoor-test.sandbox.operations.dynamics.com");
    expect(out).toContain("Connected.");
    expect(count(out, "bpm-btn-primary")).toBe(1);
    expect(out).toContain(">Test<");
    expect(count(out, "bpm-tip")).toBeGreaterThanOrEqual(4);
    expect(out).not.toMatch(/tenant/i);
  });
  it("Connect: asks for an environment for Business Central and shows a failed test in place", () => {
    const view = sampleView();
    view.project.target_type = "bc";
    view.systems = [{ role: "target_test", product: "bc", config: { url: "Sandbox" }, has_secret: false, status: "failed", message: "The secret has expired." }];
    const out = html(el(ConnectPanel, { id: "p1", role: "target_test", view, onClose: noop, onChanged: async () => undefined }));
    expect(out).toContain("Environment");
    expect(out).toContain("Connect Business Central");
    expect(out).toContain("The secret has expired.");
  });
  it("Connect: says what is missing before it tests", () => {
    const full = { url: "https://x.operations.dynamics.com", directory_id: "d", client_id: "c", client_secret: "" };
    expect(connectProblem(full, "fo", true)).toBeNull();
    expect(connectProblem(full, "fo", false)).toMatch(/secret/);
    expect(connectProblem({ ...full, url: "x.operations.dynamics.com" }, "fo", true)).toMatch(/https/);
    expect(connectProblem({ ...full, url: "Production" }, "bc", true)).toBeNull();
    expect(connectProblem({ ...full, directory_id: " " }, "fo", true)).toMatch(/directory/);
  });
  it("Bridge: download, token, one command, and where it called in from", () => {
    const out = html(el(BridgePanel, { id: "p1", view: sampleView(), onClose: noop, onChanged: async () => undefined }));
    expect(out).toContain("Connected from SQLSRV01");
    expect(out).toContain('href="/api/migration/projects/p1/bridge/program"');
    expect(out).toContain("migration-bridge.ps1");
    expect(out).toContain("Make a new token");
    expect(BRIDGE_COMMAND).not.toMatch(/-Token/);
    expect(bridgeStatus(null).text).toBe("No token yet");
    expect(bridgeStatus({ connected: false, last_seen_at: null, machine: null, version: null }).text).toBe("Waiting for the program to call in");
  });
  it("Copy a company: asks from, code, name, currency and what to take", () => {
    const out = html(el(CopyPanel, { projects: sampleList, onClose: noop, onCreated: noop }));
    for (const word of ["Copy a company", "Company to copy", "New code", "Currency", "New name", "Take along", "Opening balances", "Create the copy", "Al Noor Group to D365"]) expect(out).toContain(word);
    const form: CopyForm = { system: "fo", from: "", oldCode: "ANT1", newCode: "ANT3", newName: "Al Noor Trading, Riyadh 2", currency: "SAR", take: ["setup"], restart: true };
    expect(copyProblem(form)).toBeNull();
    expect(copyProblem({ ...form, newCode: "ANT33" })).toMatch(/at most 4/);
    expect(copyProblem({ ...form, system: "bc", newCode: "ANT33" })).toBeNull();
    expect(copyProblem({ ...form, take: [] })).toMatch(/take along/);
    expect(copyProblem({ ...form, oldCode: "" })).toMatch(/which company/);
    expect(copyCandidates(companies).map((c) => c.code)).toEqual(["ANT1", "NOI"]);
  });
  it("Final load: says what goes where, and only connects while production is not tested", () => {
    const signed = withStage(sampleView(), "signed_off");
    const not = html(el(FinalPanel, { view: signed, busy: false, onClose: noop, onConnect: noop, onStart: noop }));
    expect(not).toContain("Production is not connected yet.");
    expect(not).toContain("Connect production");
    expect(not).not.toContain("type=\"checkbox\"");
    signed.systems.push({ role: "target_live", product: "fo", config: { url: "https://alnoor.operations.dynamics.com" }, has_secret: true, status: "ok", message: null });
    const ready = html(el(FinalPanel, { view: signed, busy: false, onClose: noop, onConnect: noop, onStart: noop }));
    expect(ready).toContain("https://alnoor.operations.dynamics.com");
    expect(ready).toContain("ANT1, NOI");
    expect(ready).toContain("23,588");
    expect(ready).toContain("Journals arrive unposted");
    expect(ready).toMatch(/<button[^>]*disabled[^>]*>Load into production/);
    expect(finalFacts(signed)).toMatchObject({ from: "AX 2012", into: "Finance & Operations, production", ready: true });
  });
});

describe("the words", () => {
  it("name runs and times the same everywhere", () => {
    expect(runName(run({ no: 2 }))).toBe("Test run 2");
    expect(runName(run({ kind: "final", no: 3 }))).toBe("Final load");
    expect(duration("2026-12-09T21:40:00.000Z", "2026-12-09T22:18:00.000Z")).toBe("38 min");
    expect(duration("2026-12-09T21:40:00.000Z", "2026-12-09T23:45:00.000Z")).toBe("2 h 05 min");
    expect(duration("2026-12-09T21:40:00.000Z", null)).toBe("–");
  });
});

describe("Start", () => {
  it("offers the three ways to begin and asks nothing", () => {
    const out = html(el(StartPanel, { onClose: () => undefined, onCopy: () => undefined }));
    for (const w of ["Fresh set-up", "Copy or split a company", "Move from old Dynamics"]) expect(out).toContain(w);
    expect(out).toContain("way=fresh");
    expect(out).not.toContain("<input");
  });
  it("Copy: a split names every new company and refuses what D365 would refuse", () => {
    const base: CopyForm = { system: "fo", from: "", oldCode: "PCBS", newCode: "PCBC", newName: "PCBS Contracting", currency: "SAR", take: ["setup"], restart: true };
    expect(copyProblem({ ...base, more: [{ code: "PCBT", name: "PCBS Trading", currency: "SAR" }] })).toBeNull();
    expect(copyProblem({ ...base, more: [{ code: "PCBC", name: "Again", currency: "SAR" }] })).toMatch(/twice/);
    expect(copyProblem({ ...base, more: [{ code: "", name: "x", currency: "SAR" }] })).toMatch(/code/);
    const out = html(el(CopyPanel, { projects: sampleList, onClose: () => undefined, onCreated: () => undefined }));
    expect(out).toContain("Split into another company");
  });
});
