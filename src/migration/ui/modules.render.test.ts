import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { tipTextProblems } from "../host/ui";
import type { BuildView, LevelView } from "../api/build";
import { CHECK_STATE, LEVEL_STATE, LevelStack, PrereqCard } from "./BuildOrder";
import type { ModuleView, CorrectionStep } from "../modules/views";
import { MODULE_TABS, Questions, WhatTab, moduleTabs } from "./ModuleScreen";
import { Correction } from "./ModuleTabs";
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

describe("the module screen", () => {
  const status = (state: "done" | "todo" | "waits" | "off", label: string) => ({ state, label, blocked: null });
  const view = (o: Partial<ModuleView> = {}): ModuleView => ({
    id: "ar", label: "Accounts receivable", frd: "6", target_ok: true, target_note: null, prereqs: [],
    questions: [
      { key: "credit", label: "Check credit limits?", sub: "Only for orders.", group: "Credit and collections", options: ["Yes", "No"], value: null, source: { text: "Not found", kind: "none", detail: null }, verified: null },
      { key: "zatca", label: "ZATCA e-invoicing?", sub: null, group: "Invoicing", options: ["Yes", "No"], value: "Yes", source: { text: "You", kind: "user", detail: null }, verified: null },
    ],
    steps: [], problems: 3, copy: null,
    what: {
      groups: [{ path: "Accounts receivable > Setup > Payments setup", rows: [
        { id: "mop", label: "Methods of payment", step: "mop", kind: "entity", status: status("done", "Approved"), off: false, note: null, move: null },
        { id: "pfee", label: "Payment fee", step: "pfee", kind: "entity", status: status("off", "Not needed"), off: true, note: null, move: null },
      ] }],
      signoff: [{ id: "rec", label: "Reconciliation", status: status("todo", "Open") }],
      not_done: { manual: 6, notUsed: 12, otherModule: 2, other: 3, total: 23, items: [] },
    },
    summary: { needed: 20, done: 1, open_questions: 1, from_doc: 0, from_data: 0, prereqs_open: 0 }, gate: { ok: false, why: "x" }, cutover: null, access: "files", ...o,
  });

  it("has five tabs, each with the number that matters on it", () => {
    const tabs = moduleTabs(view());
    expect(tabs.map((t) => t.id)).toEqual(["setup", "what", "fix", "d365", "push"]);
    expect(tabs.map((t) => t.count)).toEqual([1, 0, 3, undefined, undefined]);
    expect(MODULE_TABS).toHaveLength(5);
  });

  it("groups the questions, folds a group that is answered, and keeps the hint behind an i", () => {
    const out = renderToString(createElement(Questions, { view: view(), busy: false, onAnswer: () => undefined, onSource: () => undefined })).replace(/<!-- -->/g, "");
    expect(out).toContain("Credit and collections");
    expect(out).toContain("Check credit limits?");
    expect(out).not.toContain("ZATCA e-invoicing?");
    expect(out).toContain("1 to answer");
    expect(out).not.toContain("Only for orders.");
  });

  it("shows only what is loaded, grouped by menu path, with the rest as one line and a list behind it", () => {
    const out = renderToString(createElement(WhatTab, { view: view(), onOpen: () => undefined, onList: () => undefined })).replace(/<!-- -->/g, "");
    expect(out).toContain("Setup &gt; Payments setup");
    expect(out).toContain("Methods of payment");
    expect(out).toContain("Switched off by your answer");
    expect(out).toContain("1 of 1");
    expect(out).toContain("Reconciliation");
    expect(out).toContain("Not done here: 6 items set by hand in D365, 12 not used, 5 elsewhere.");
    expect(out).toContain("Show list");
  });

  it("says what is wrong with a row and offers the fix beside it, and nothing when there is nothing to fix", () => {
    const step: CorrectionStep = {
      id: "mop", label: "Methods of payment", kind: "entity", rows: 5, problems: 2, fields: [{ name: "MethodOfPayment", label: "Method of payment" }], kinds: [{ kind: "long", rows: 1 }, { kind: "type", rows: 1 }], more: 0, object: null, shared_warning: "Addresses is shared. A change here changes it for every company.",
      issues: [
        { row: 1, field: "MethodOfPayment", label: "Method of payment", kind: "long", message: "Method of payment is 14 characters; D365 takes 10", value: "WAYTOOLONGCODE", line: 3, fixable: true },
        { row: 2, field: "Days", label: "Days", kind: "type", message: "Days: \"x\" is not a number", value: "x", line: 4, fixable: false },
      ],
    };
    const out = renderToString(createElement(Correction, { id: "p", module: "ar", step, onFixed: () => undefined })).replace(/<!-- -->/g, "");
    expect(out).toContain("Line 3");
    expect(out).toContain("Fix this row");
    expect(out).toContain("Fix all alike");
    expect(out).toContain("Change the mapping");
    expect(out).toContain("Too long (1)");
  });

  it("holds every explanation of the new tabs to the length of an i", () => {
    for (const t of [TIPS.moduleWhat, TIPS.moduleFix, TIPS.moduleExists, TIPS.modulePush]) expect(tipTextProblems(t)).toEqual([]);
  });
});
