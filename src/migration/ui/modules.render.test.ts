import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { tipTextProblems } from "../host/ui";
import type { BuildView, LevelView } from "../api/build";
import { CHECK_STATE, LEVEL_STATE, LevelStack, PrereqCard } from "./BuildOrder";
import { CARD_STATE, kindLabel, tooBig } from "./ModulesTab";
import { Parts } from "./StepPanel";
import { TIPS } from "./tips";


describe("the Modules tab", () => {
  it("has a label and a tone for every state", () => {
    for (const s of ["planned", "not_started", "in_progress", "ready", "done"] as const) expect(CARD_STATE[s].label.length).toBeGreaterThan(0);
  });

  it("says what a file is for, and refuses one the host would not accept", () => {
    expect(kindLabel({ kind: "requirements", step_label: null })).toBe("Requirements document");
    expect(kindLabel({ kind: "data", step_label: "Customers" })).toBe("Feeds Customers");
    expect(kindLabel({ kind: "data", step_label: null })).toBe("Not placed yet");
    expect(tooBig({ name: "a.xlsx", size: 26 * 1024 * 1024 })).toMatch(/25 MB/);
    expect(tooBig({ name: "a.xlsx", size: 5 * 1024 * 1024 })).toBeNull();
    expect(tooBig({ name: "a.xlsx", size: 1024 })).toBeNull();
  });

  it("marks the five parts of a data step and where the step is", () => {
    const html = renderToString(createElement(Parts, { stage: 3 }));
    for (const p of ["Template", "File", "AI mapping", "Check", "Approve"]) expect(html).toContain(p);
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
  });

  it("keeps the module explanations within the InfoTip limit", () => {
    const mine = Object.entries(TIPS).filter(([k]) => /^module/.test(k));
    expect(mine.length).toBeGreaterThanOrEqual(9);
    for (const [k, v] of mine) expect(tipTextProblems(String(v)), k).toEqual([]);
  });
});

describe("the build order", () => {
  const level = (o: Partial<LevelView> & { id: LevelView["id"] }): LevelView => ({ label: o.id, note: "n", status: "open", rows: [], marked: false, lock: null, modules: [], ...o });
  const view = (levels: LevelView[], o: Partial<BuildView> = {}): BuildView => ({ connected: true, read_at: "2026-12-20T10:00:00Z", prereqs: [], block: null, levels, ...o });

  it("lists the levels as D365 draws them, top first and the core last, each with its state and the reason it is locked", () => {
    const levels = [
      level({ id: "L1", label: "Foundation", status: "done" }), level({ id: "L2", label: "General ledger", status: "open" }),
      level({ id: "L3", label: "Tax", lock: "Finish General ledger first" }),
      level({ id: "L4", label: "Sub-ledgers", lock: "Finish General ledger first", modules: [{ id: "ar", label: "Accounts receivable", available: true, state: "in_progress" }] }),
      level({ id: "L5", label: "Budgeting", status: "not_built", lock: "Finish Sub-ledgers first", modules: [{ id: "budget", label: "Budgeting", available: false, state: "planned" }] }),
    ];
    const out = renderToString(createElement(LevelStack, { id: "p1", view: view(levels), onOpen: () => undefined, onMark: () => undefined, busy: false }));
    expect(out.indexOf("Budgeting")).toBeLessThan(out.indexOf("Foundation"));
    expect(out).toContain("Finish Sub-ledgers first");
    expect(out).toContain("Not built yet");
    expect(out).toContain('aria-expanded="false"');
  });

  it("shows the prerequisites with a state each, and the connection first when there is none", () => {
    const rows: BuildView["prereqs"] = [{ id: "company", label: "Company exists", state: "ok", detail: null }, { id: "dimensions", label: "Dimension format active", state: "decide", detail: "D365: Department" }];
    const ok = renderToString(createElement(PrereqCard, { view: view([], { prereqs: rows }), busy: false, onCheck: () => undefined, onOpenConnection: () => undefined }));
    expect(ok).toContain("Company exists");
    expect(ok).toContain("Your choice");
    expect(ok).toContain("Check again");
    const none = renderToString(createElement(PrereqCard, { view: view([], { connected: false, read_at: null }), busy: false, onCheck: () => undefined, onOpenConnection: () => undefined }));
    expect(none).toContain("Connect the new system first");
    expect(none).toMatch(/<button[^>]*disabled[^>]*>Check D365/);
  });

  it("has a word and a tone for every check state and level state", () => {
    for (const k of ["ok", "missing", "decide", "creates", "unread"] as const) expect(CHECK_STATE[k].label.length).toBeGreaterThan(0);
    for (const k of ["done", "open", "unread", "not_built"] as const) expect(LEVEL_STATE[k].label.length).toBeGreaterThan(0);
  });
});
