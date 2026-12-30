import { describe, expect, it } from "vitest";
import { ITEM_PILL, SETTLE_MS, settled, announce, countOf, dotsOf, faceOf, floorSummary, floorWithHand, hasEffect, isLocalOption, itemCounts, lookShare, notGivenLine, pinsOf, leaveOutId, leaveOutKind, leftOutLine, needsFiles, placeholderFor, skeletonFloors, splitComplete, sourceChip, waitLine } from "./buildingLogic";
import { ITEM_STATES, card, floorCards, option, view } from "./building.fixture";

const reading = (state: "none" | "reading" | "waiting" | "done" | "old" | "failed", over = {}) => ({ state, done: 3, lists: 61, at: null, wait_s: null, message: null, ...over });

describe("which face the card column shows", () => {
  it("a pending database update comes first, then an open floor, a load, a reading, the question, the hold button", () => {
    expect(faceOf(view({ needs_update: "0287" }), true)).toBe("update");
    expect(faceOf(view(), true)).toBe("floor");
    expect(faceOf(view({ run: { id: "r", state: "running", floor: "gl", item: null, wait_s: null } }), false)).toBe("loading");
    expect(faceOf(view({ run: { id: "r", state: "waiting", floor: "gl", item: null, wait_s: 30 } }), false)).toBe("loading");
    expect(faceOf(view({ reading: reading("reading") }), false)).toBe("reading");
    expect(faceOf(view({ reading: reading("waiting") }), false)).toBe("reading");
    expect(faceOf(view(), false)).toBe("card");
    expect(faceOf(view({ card: null }), false)).toBe("hold");
  });

  it("a stopped load shows its question, not the loading card", () => {
    const stopped = view({ run: { id: "r", state: "stopped", floor: "ar", item: null, wait_s: null }, card: card({ rule: "refusal" }) });
    expect(faceOf(stopped, false)).toBe("card");
  });

  it("a failed reading shows its own card only when no question covers it", () => {
    expect(faceOf(view({ card: null, reading: reading("failed", { message: "No answer." }) }), false)).toBe("failed");
    expect(faceOf(view({ reading: reading("failed") }), false)).toBe("card");
  });
});

describe("what the screen says in words", () => {
  it("says how long D365 asked us to wait", () => {
    expect(waitLine(null)).toBeNull();
    expect(waitLine(0)).toBeNull();
    expect(waitLine(30)).toBe("D365 asks us to wait. Carries on in 30 s.");
    expect(waitLine(150)).toBe("D365 asks us to wait. Carries on in 3 min.");
  });

  it("counts ready before a load, in D365 after, and says when the reading is old", () => {
    expect(countOf(view({ total: 0, ready: 0, loaded: 0 }))).toEqual({ big: "0 of 0", caption: "ready to load" });
    expect(countOf(view({ total: 212, ready: 34, loaded: 0 }))).toEqual({ big: "34 of 212", caption: "ready to load" });
    expect(countOf(view({ total: 212, ready: 212, loaded: 100 }))).toEqual({ big: "100 of 212", caption: "in D365" });
    expect(countOf(view({ reading: reading("old", { at: "2026-12-01T10:00:00Z" }) })).caption).toBe("ready to load, from an older reading");
  });

  it("puts a pin on a floor with open questions, but not while the bulk or set-up question is the current one", () => {
    const v = view({ floors: floorCards({ gl: { open: 3 }, ap: { open: 2, available: false } }) });
    expect(pinsOf(v)).toEqual({ gl: 3 });
    expect(pinsOf({ ...v, card: card({ rule: "same" }) })).toEqual({});
    expect(pinsOf({ ...v, card: card({ rule: "setup" }) })).toEqual({});
    expect(pinsOf({ ...v, card: null })).toEqual({ gl: 3 });
  });

  it("announces each floor that just became solid, once", () => {
    const before = view({ floors: floorCards({ fnd: { ready: 14, loaded: 5 } }) });
    const after = view({ floors: floorCards({ fnd: { ready: 14, loaded: 14 }, gl: { ready: 46, loaded: 46 } }) });
    expect(announce(null, after)).toBeNull();
    expect(announce(before, before)).toBeNull();
    expect(announce(before, after)).toBe("Foundation and General ledger are in D365");
    expect(announce(after, after)).toBeNull();
    expect(announce(before, view({ floors: floorCards({ fnd: { ready: 14, loaded: 14 } }) }))).toBe("Foundation is in D365");
  });

  it("takes the bar's placeholder from the question on screen", () => {
    expect(placeholderFor(card())).toBe("Or say it: one for everyone");
    expect(placeholderFor(null)).toBe("Or say what you want to do");
  });

  it("describes a floor in one sentence", () => {
    const f = floorCards({ ar: { ready: 12 } }).find((x) => x.id === "ar")!;
    expect(floorSummary(f)).toBe("12 of 37 items are ready.");
    expect(floorSummary({ ...f, ready: 37 })).toBe("All 37 items are ready. Nothing for you here.");
    expect(floorSummary({ ...f, ready: 37, loaded: 37 })).toBe("All 37 items are in D365.");
    expect(floorSummary({ ...f, available: false })).toBe("Not available yet.");
    expect(floorWithHand(view({ floors: floorCards({ tax: { hand: 1 } }) }))).toBe("tax");
    expect(floorWithHand(view())).toBeNull();
  });

  it("shows only the counts that say something, three at most", () => {
    expect(itemCounts({ records: 25, new: 0, same: 14, differs: 0, left_alone: 11, refused: 0 })).toBe("14 same · 11 left alone");
    expect(itemCounts({ records: 25, new: 2, same: 14, differs: 3, left_alone: 11, refused: 1 })).toBe("1 refused · 3 differ · 2 new");
    expect(itemCounts({ records: 0, new: 0, same: 0, differs: 0, left_alone: 0, refused: 0 })).toBe("");
  });

  it("has a word and a tone for every state of an item", () => {
    for (const s of ITEM_STATES) expect(ITEM_PILL[s].label.length).toBeGreaterThan(0);
    expect(ITEM_PILL.loaded.label).toBe("In D365");
  });
});

describe("options", () => {
  it("takes no answer while a card that just came in settles", () => {
    expect(settled(1000, 1000)).toBe(false);
    expect(settled(1000, 1000 + SETTLE_MS - 1)).toBe(false);
    expect(settled(1000, 1000 + SETTLE_MS)).toBe(true);
    expect(SETTLE_MS).toBeGreaterThan(350);
  });

  it("treats an option that only opens, reads, signs or switches company as local, and one that stores an answer as not", () => {
    expect(isLocalOption(option("c", "Open the connection", { effects: [{ do: "open", panel: "connection" }] }))).toBe(true);
    expect(isLocalOption(option("r", "Read", { effects: [{ do: "read" }] }))).toBe(true);
    expect(isLocalOption(option("g", "Go", { effects: [{ do: "company", code: "NEW2" }] }))).toBe(true);
    expect(isLocalOption(option("y", "Yes"))).toBe(false);
    expect(isLocalOption(option("m", "Mixed", { effects: [{ do: "open", panel: "files" }, { do: "off", item: "x" }] }))).toBe(false);
    expect(isLocalOption(option("n", "Nothing", { effects: [] }))).toBe(false);
  });

  it("finds an effect by kind", () => {
    const o = option("c", "Create", { effects: [{ do: "retry" }] });
    expect(hasEffect(o, "retry")).toEqual({ do: "retry" });
    expect(hasEffect(o, "open")).toBeUndefined();
  });

  it("names where a value comes from", () => {
    expect(sourceChip("d365", "SRC")).toBe("SRC");
    expect(sourceChip("d365", null)).toBe("D365");
    expect(sourceChip("doc", "SRC")).toBe("Document");
    expect(sourceChip("file", null)).toBe("File");
    expect(sourceChip("standard", null)).toBe("Standard");
    expect(sourceChip("user", null)).toBe("You");
    expect(sourceChip(undefined, "SRC")).toBeNull();
  });

  it("reads a bar from a count pair and nothing from a plain value", () => {
    expect(lookShare("30 of 37").share).toBeCloseTo(30 / 37, 5);
    expect(lookShare("1,200 of 2,400").share).toBe(0.5);
    expect(lookShare("0 of 0").share).toBeNull();
    expect(lookShare("14").share).toBeNull();
    expect(lookShare("99 of 10").share).toBe(1);
  });

  it("draws segments for a few questions and one bar for many", () => {
    expect(dotsOf({ answered: 3, open: 4 })).toEqual({ total: 7, answered: 3, segments: true, label: "3 of 7 answered" });
    expect(dotsOf({ answered: 10, open: 20 }).segments).toBe(false);
    expect(dotsOf({ answered: 0, open: 0 }).total).toBe(0);
  });

  it("draws an outline of every floor before anything is known", () => {
    const f = skeletonFloors();
    expect(f).toHaveLength(12);
    expect(f.every((x) => x.total === 0 && x.available)).toBe(true);
  });
});

describe("starts, left-out answers and the split map", () => {
  const readCard = { id: "setup:build:read", rule: "setup" } as never;
  const mk = (start: "copy" | "fresh" | "move", state = "none", c = readCard) => ({ project: { start }, card: c, reading: reading(state as "none") }) as never;
  it("only a fresh or moved project asks for files, before anything is read and until they are skipped", () => {
    expect(needsFiles(mk("fresh"), false)).toBe(true);
    expect(needsFiles(mk("move"), false)).toBe(true);
    expect(needsFiles(mk("copy"), false)).toBe(false);
    expect(needsFiles(mk("fresh"), true)).toBe(false);
    expect(needsFiles(mk("fresh", "done"), false)).toBe(false);
    expect(needsFiles(mk("fresh", "none", { id: "setup:build:x", rule: "setup" } as never), false)).toBe(false);
  });
  it("leaves out items on a same card and module:key answers on a confirm card, nothing elsewhere", () => {
    expect(leaveOutKind({ rule: "same" })).toBe("except");
    expect(leaveOutKind({ rule: "confirm" })).toBe("notThese");
    expect(leaveOutKind({ rule: "split" })).toBeNull();
    expect(leaveOutId({ rule: "same" }, { label: "Tax", item: "tax:terms" })).toBe("tax:terms");
    expect(leaveOutId({ rule: "same" }, { label: "Tax" })).toBeNull();
    expect(leaveOutId({ rule: "confirm" }, { label: "gl:history = Closing" })).toBe("gl:history");
    expect(leftOutLine(0)).toBeNull();
    expect(leftOutLine(2)).toBe("2 left out");
  });
  it("a split map is complete when every value has a real company", () => {
    expect(splitComplete({ a: ["N"], b: ["N", "S"] }, ["N", "S"])).toBe(true);
    expect(splitComplete({ a: [] }, ["N", "S"])).toBe(false);
    expect(splitComplete({ a: ["X"] }, ["N", "S"])).toBe(false);
    expect(splitComplete({}, ["N"])).toBe(false);
  });
});

describe("the line about lists D365 did not give", () => {
  const reading = { state: "done" as const, done: 58, lists: 58, at: null, wait_s: null, message: null };
  it("counts and names them, and says nothing when every list was given", () => {
    expect(notGivenLine({ ...reading, failed: 1, not_given: ["Retentions held"] })).toBe("57 of 58 lists read · 1 not given: Retentions held");
    expect(notGivenLine({ ...reading, failed: 0 })).toBeNull();
    expect(notGivenLine(reading)).toBeNull();
  });
});
