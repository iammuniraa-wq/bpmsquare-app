import { describe, expect, it } from "vitest";
import { buildPicture, cardsOf, type CardsInput } from "./cards";
import { MODULES, MODULE_BY_ID } from "./defs";
import { howOf } from "./how";
import { mayLoad } from "./loadPlan";
import { emptyEvidence, type ItemEvidence } from "./plan";
import type { ModuleId, StepDef } from "./types";

// Made-up companies only: SRC copied to NEW1 inside one D365.
const defs = MODULES.filter((m) => m.available);
const WF = MODULE_BY_ID.wf;
const SRC = { code: "SRC", name: "Source company" };
const NEW1 = { code: "NEW1", name: "New one" };
const ev = (over: Partial<ItemEvidence> = {}): ItemEvidence => ({ ...emptyEvidence(), listFound: true, ...over });
const manual = (id: string) => WF.steps.find((s) => s.id === id) as Extract<StepDef, { kind: "manual" }>;

describe("the approvals floor", () => {
  it("never writes anything: every list is only read, everything else is by hand", () => {
    for (const s of WF.steps) {
      if (s.kind === "questions") continue;
      for (const planned of [1, 600, 6000]) {
        const how = howOf(s, { listFound: true, planned, writable: null });
        expect(["checked", "hand"], `${s.id} ${how}`).toContain(how);
      }
      if (s.kind === "entity") expect(s.entity.write, s.id).toBe("never");
      expect(s.on, s.id).toBe("scope");
    }
  });

  it("gives every workflow to copy a check and a coverage line of its own", () => {
    const types = manual("types");
    expect(types.items.length).toBe(11);
    for (const t of types.items) {
      expect(t.assist?.read?.set, t.id).toBe("Workflows");
      expect(t.detail, t.id).toContain("Do not activate");
      expect(WF.coverage.find((c) => c.state === "assist" && c.step === "types" && c.tick === t.id), t.id).toBeTruthy();
    }
  });

  it("leaves activation to the owner, without holding up sign-off", () => {
    const act = manual("act").items;
    expect(act).toHaveLength(1);
    expect(act[0].assist?.later).toBe(true);
  });

  it("does not repeat the workflows of the ledger, receivables and projects floors", () => {
    const ticks = WF.steps.flatMap((s) => (s.kind === "manual" ? s.items.map((i) => i.id) : []));
    for (const id of ["glwf", "budget", "tsw", "jrn", "inv", "chg", "customer", "credit", "invoice"]) expect(ticks, id).not.toContain(id);
    const other = WF.coverage.filter((c) => c.state === "otherModule").map((c) => (c.state === "otherModule" ? c.module : ""));
    expect(other).toEqual(expect.arrayContaining(["General ledger", "Accounts receivable", "Project management and accounting", "Human resources"]));
  });

  it("has one question, Copy or Leave out", () => {
    expect(WF.questions.map((q) => [q.key, q.options])).toEqual([["scope", ["Copy", "Leave out"]]]);
  });
});

describe("a copy with the four new floors left out", () => {
  const NEW: ModuleId[] = ["inv", "hr", "fa", "wf"];
  /** One method of payment in the source, nothing else in the old floors; a record in every list of the new floors. */
  function input(answers: CardsInput["answers"]): CardsInput {
    const evidence: Record<string, ItemEvidence> = {};
    for (const m of defs) for (const s of m.steps) {
      if (s.kind === "questions") continue;
      const id = `${m.id}:${s.id}`;
      const rows = id === "ar:mop" ? [{ Name: "CASH" }] : NEW.includes(m.id) && s.kind === "entity" ? [{ Name: "X" }] : [];
      evidence[id] = s.kind === "entity" ? ev({ source: rows, sourceCount: rows.length, there: { NEW1: [] } }) : ev({ source: [], sourceCount: 0 });
    }
    return { defs, start: "copy", source: SRC, targets: [NEW1], sameSystem: true, setup: { sqlReady: true, connected: true, sourceConnected: true, read: true, daySet: true }, evidence, answers, decisions: [] };
  }
  const a = (module: ModuleId, key: string, value: string) => ({ module, key, value, source: { kind: "user" as const } });
  const OUT = [a("inv", "scope", "Leave out"), a("hr", "scope", "Leave out"), a("fa", "scope", "Leave out"), a("wf", "scope", "Leave out")];
  const may = (i: CardsInput, only?: (id: string) => boolean): boolean => mayLoad(buildPicture(i).items.filter((x) => x.company === "NEW1" && (!only || only(x.id))));

  it("may load exactly what it could before the floors existed", () => {
    // The fixture leaves the older floors unfinished, so whether they may load is not the point: the four new floors change nothing about it.
    const before = may(input(OUT), (id) => !NEW.some((m) => id.startsWith(`${m}:`)));
    expect(may(input(OUT))).toBe(before);
    const blocking = cardsOf(input(OUT)).filter((c) => c.blocks && NEW.some((m) => c.id.includes(`:${m}:`)));
    expect(blocking.map((c) => c.id)).toEqual([]);
    for (const m of NEW) expect(buildPicture(input(OUT)).items.filter((x) => x.module === m && x.kind === "entity").every((x) => x.state === "off"), m).toBe(true);
  });

  it("asks the new gate questions until they are answered", () => {
    const open = cardsOf(input([])).map((c) => c.id);
    for (const id of ["decide:inv:scope", "decide:hr:scope", "decide:fa:scope", "decide:wf:scope"]) expect(open, id).toContain(id);
    // The follow-ups come once the gate says Copy, and never after Leave out.
    for (const id of ["decide:inv:codes", "decide:hr:people", "decide:hr:positions", "decide:fa:assets"]) expect(open, id).not.toContain(id);
    const copy = cardsOf(input([a("inv", "scope", "Copy"), a("hr", "scope", "Copy"), a("fa", "scope", "Copy")])).map((c) => c.id);
    for (const id of ["decide:inv:codes", "decide:hr:people", "decide:hr:positions", "decide:fa:assets"]) expect(copy, id).toContain(id);
    const left = cardsOf(input(OUT)).map((c) => c.id);
    for (const m of NEW) expect(left.filter((id) => id.startsWith(`decide:${m}:`)), m).toEqual([]);
  });
});
