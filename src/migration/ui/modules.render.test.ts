import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { tipTextProblems } from "../host/ui";
import type { ModuleCard } from "../modules/views";
import { ModuleGrid, CARD_STATE, kindLabel, tooBig } from "./ModulesTab";
import { Parts } from "./StepPanel";
import { TIPS } from "./tips";

const card = (o: Partial<ModuleCard> = {}): ModuleCard => ({ id: "ar", label: "Accounts receivable", frd: "6", available: true, target_ok: true, steps: 18, done: 4, open_questions: 3, from_doc: 5, from_data: 2, state: "in_progress", section: "6", ...o });

describe("the Modules tab", () => {
  it("shows each module with its state, and a planned one cannot be opened", () => {
    const html = renderToString(createElement(ModuleGrid, { cards: [card(), card({ id: "gl", label: "General ledger", available: false, state: "planned", steps: 0, section: null })], onOpen: () => undefined }));
    expect(html).toContain("Accounts receivable");
    expect(html).toContain("In progress");
    expect(html).toContain("Not built yet");
    expect(html).toMatch(/<button[^>]*disabled[^>]*aria-label="General ledger/);
    expect(html).toContain("3 questions to answer");
    expect(html).toContain("7 answers found");
  });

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
