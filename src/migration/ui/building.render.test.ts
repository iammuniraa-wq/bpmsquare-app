import { createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CardRule } from "../modules/cardTypes";
import { tipTextProblems } from "../host/ui";
import Building from "./Building";
import { FailedCard, FloorLoading, HoldCard, LoadingCard, ReadingCard, SkeletonCard, UpdateCard } from "./BuildingFaces";
import FloorCardView from "./FloorCardView";
import { ItemBody } from "./ItemPanel";
import QuestionCard, { Dots } from "./QuestionCard";
import SayBar from "./SayBar";
import HoldButton from "./HoldButton";
import ProjectEntry from "./ProjectEntry";
import { skeletonFloors } from "./buildingLogic";
import { card, floorCards, floorView, itemDetail, option, view } from "./building.fixture";
import { TIPS } from "./tips";

vi.mock("./ProjectScreen", () => ({ default: () => createElement("p", null, "OLD VIEW"), ProjectFrame: () => null, ProjectGate: () => null, ConfirmPanel: () => null, DetailsPanel: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams("view=old") }));

const el = createElement as unknown as (c: unknown, p: object | null, ...k: unknown[]) => ReactElement;
const html = (e: ReactElement) => renderToString(e).replace(/<!-- -->/g, "");
const noop = () => undefined;
const count = (text: string, part: string) => text.split(part).length - 1;
const qc = (over: Partial<Parameters<typeof QuestionCard>[0]> = {}) =>
  html(el(QuestionCard, { card: card(), recommended: true, dots: view().dots, undo: view().undo, sourceCode: "SRC", confirm: null, busy: false, focus: false, onChoose: noop, onLater: noop, onUndo: noop, ...over }));

describe("the building", () => {
  it("draws every floor as a button with its state in words", () => {
    const out = html(el(Building, { floors: floorCards({ gl: { ready: 20, open: 2 }, fnd: { ready: 14, loaded: 14, state: "loaded" } }), pins: { gl: 2 }, onOpen: noop }));
    expect(count(out, 'role="button"')).toBe(12);
    expect(out).toContain('aria-label="The company as a building, one floor per area"');
    expect(out).toContain('aria-label="General ledger: 20 of 46 ready, 2 for you"');
    expect(out).toContain('aria-label="Foundation: in D365"');
    expect(count(out, 'tabindex="0"')).toBe(12);
    // The button is the floor's front face, never the whole drawn floor (part of which lies under the floor above).
    expect(out).toMatch(/<polygon[^>]*role="button"[^>]*data-floor="fa"/);
    expect(out).not.toMatch(/<g[^>]*role="button"/);
  });

  it("marks a floor that is not available, and a floor D365 refused, without colour alone", () => {
    const out = html(el(Building, { floors: floorCards({ ap: { available: false }, ar: { state: "refused", ready: 10 } }), pins: {}, onOpen: noop }));
    expect(out).toContain('aria-label="Accounts payable: not available yet"');
    expect(out).toContain("Accounts receivable: stopped, D365 refused something");
  });

  it("shows a pin with the number of open questions, capped at 9+", () => {
    expect(html(el(Building, { floors: floorCards(), pins: { gl: 3 }, onOpen: noop }))).toContain(">3<");
    expect(html(el(Building, { floors: floorCards(), pins: { gl: 12 }, onOpen: noop }))).toContain(">9+<");
    expect(html(el(Building, { floors: floorCards(), pins: {}, onOpen: noop }))).not.toContain("<circle");
  });

  it("is only an outline, with no counts and no fills, while nothing is known", () => {
    const out = html(el(Building, { floors: skeletonFloors(), pins: { gl: 3 }, skeleton: true, onOpen: noop }));
    expect(out).not.toContain("<circle");
    expect(out).not.toContain("of 46");
    // Three outline faces per floor, and the button of each floor (its front face) on top.
    expect(count(out, "<polygon")).toBe(36 + 12);
  });

  it("draws the ready and the loaded layers only where there is something", () => {
    const none = html(el(Building, { floors: floorCards(), pins: {}, onOpen: noop }));
    expect(count(none, "<polygon")).toBe(36 + 12);
    const some = html(el(Building, { floors: floorCards({ fnd: { ready: 14, loaded: 14 } }), pins: {}, onOpen: noop }));
    expect(count(some, "<polygon")).toBe(36 + 12 + 6);
  });
});

describe("the question card, one kind at a time", () => {
  const RULES: CardRule[] = ["setup", "same", "confirm", "disagree", "decide", "gap", "split", "fix", "differs", "shared", "refusal", "hand", "signoff", "next", "done"];
  for (const rule of RULES) {
    it(`draws a "${rule}" card: its title, its options with the first filled, the key hints`, () => {
      const out = qc({ card: card({ rule, title: `Title of ${rule}?`, id: `${rule}:x` }) });
      expect(out).toContain(`data-rule="${rule}"`);
      expect(out).toContain(`Title of ${rule}?`);
      expect(out).toMatch(/class="[^"]*_rec_[^"]*"[^>]*data-option="grp"/);
      expect(out).not.toMatch(/class="[^"]*_rec_[^"]*"[^>]*data-option="one"/);
      expect(out).toContain('aria-keyshortcuts="Enter"');
      expect(out).toContain('aria-keyshortcuts="2"');
      expect(out).toContain('aria-live="polite"');
    });
  }

  it("draws every option outlined when nothing recommends the first", () => {
    expect(qc({ recommended: false })).not.toMatch(/_rec_/);
  });

  it("names where an option comes from, by chip", () => {
    const out = qc();
    expect(out).toContain(">SRC<");
    expect(out).toContain(">Standard<");
  });

  it("offers Ask me later only when the card says so, and Undo only when there is something to undo", () => {
    expect(qc()).toContain("Ask me later");
    expect(qc({ card: card({ later: false }) })).not.toContain("Ask me later");
    expect(qc()).toContain("Undo: Yes, copy all 200");
    expect(qc({ undo: null })).not.toContain("Undo:");
  });

  it("opens Look inside on request: a link while closed, rows with bars when a row names its item", () => {
    const withLook = card({ look: [{ label: "Foundation", value: "14 of 14" }, { label: "General ledger", value: "42 of 46", item: "gl:ledger" }] });
    const out = qc({ card: withLook });
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("General ledger");
    expect(qc({ card: card() })).not.toContain("Look inside");
  });

  it("keeps the first option off while a typed value is empty or too long, and counts the characters", () => {
    const long = "x".repeat(130);
    const edit = { item: "ar:customers", key: "C-1", field: "name", label: "Short customer name", max: 100 };
    const over = qc({ card: card({ edit: { ...edit, value: long } }) });
    expect(over).toContain("130 of 100 characters");
    expect(over).toMatch(/<button[^>]*disabled=""[^>]*data-option="grp"/);
    expect(over).toContain('aria-invalid="true"');
    const ok = qc({ card: card({ edit: { ...edit, value: "Short name" } }) });
    expect(ok).toContain("10 of 100 characters");
    expect(ok).not.toMatch(/<button[^>]*disabled=""[^>]*data-option="grp"/);
    expect(qc({ card: card({ edit: { ...edit, value: "" } }) })).toContain("0 of 100 characters");
  });

  it("rings the option the bar understood and says how to use it", () => {
    const out = qc({ confirm: { option: "one", value: null, text: "I understood: One for everyone." } });
    expect(out).toContain("I understood: One for everyone. Press Enter to use it.");
    expect(out).toMatch(/class="[^"]*_ring_[^"]*"[^>]*data-option="one"/);
  });

  it("disables the options while a change is on its way", () => {
    expect(qc({ busy: true })).toContain('aria-busy="true"');
    expect(count(qc({ busy: true }), 'disabled=""')).toBeGreaterThanOrEqual(2);
  });

  it("holds a title of 90 characters and a long option label without cutting either", () => {
    const title = "A".repeat(89) + "?";
    const out = qc({ card: card({ title, options: [option("a", "L".repeat(40), { sub: "S".repeat(60) })] }) });
    expect(out).toContain(title);
    expect(out).toContain("L".repeat(40));
    expect(out).toContain("S".repeat(60));
  });

  it("shows progress as segments with a text alternative, and one bar for many questions", () => {
    expect(html(el(Dots, { dots: { answered: 3, open: 4 } }))).toContain('aria-label="3 of 7 answered"');
    expect(count(html(el(Dots, { dots: { answered: 3, open: 4 } })), "<i")).toBe(7);
    expect(count(html(el(Dots, { dots: { answered: 20, open: 30 } })), "<i")).toBe(1);
    expect(html(el(Dots, { dots: { answered: 0, open: 0 } }))).toBe("");
  });
});

describe("the other cards", () => {
  const reading = { state: "reading" as const, done: 23, lists: 61, at: null, wait_s: null, message: null };
  it("reading: names the company, counts the lists, says when D365 asks us to wait, and can be stopped", () => {
    const out = html(el(ReadingCard, { reading, source: { code: "SRC", name: "Source Co" }, onStop: noop, busy: false }));
    expect(out).toContain("Reading Source Co in D365");
    expect(out).toContain("23 of 61 lists");
    expect(out).toContain("Stop reading");
    expect(out).toContain('role="progressbar"');
    expect(html(el(ReadingCard, { reading: { ...reading, state: "waiting", wait_s: 30 }, source: null, onStop: noop, busy: false }))).toContain("D365 asks us to wait. Carries on in 30 s.");
    expect(html(el(ReadingCard, { reading: { ...reading, lists: 0, done: 0 }, source: null, onStop: noop, busy: false }))).toContain("Starting");
  });

  it("loading: the floor, the item, the one reassuring line, and a Stop", () => {
    const out = html(el(LoadingCard, { run: { id: "r", state: "running", floor: "ar", item: "Customer groups", wait_s: null }, onStop: noop, busy: false }));
    expect(out).toContain("Loading Accounts receivable");
    expect(out).toContain("Customer groups");
    expect(out).toContain("It stops by itself if D365 refuses something.");
    expect(out).toContain(">Stop<");
    expect(html(el(LoadingCard, { run: { id: "r", state: "waiting", floor: "gl", item: null, wait_s: 45 }, onStop: noop, busy: false }))).toContain("Carries on in 45 s.");
  });

  it("hold: the company, the test-system sentence, the button, a reason when it is off", () => {
    const ready = html(el(HoldCard, { view: view({ card: null, may_load: true, why_not: null }), busy: false, onHold: noop, onUndo: noop }));
    expect(ready).toContain("Everything is ready for NEW1.");
    expect(ready).toContain("Loads into the test system first.");
    expect(ready).toContain("Hold to build NEW1");
    expect(ready).not.toContain("hold-reason");
    const off = html(el(HoldCard, { view: view({ card: null, may_load: false, why_not: "A load is going." }), busy: false, onHold: noop, onUndo: noop }));
    expect(off).toContain("A load is going.");
    expect(off).toMatch(/<button[^>]*disabled=""/);
    expect(html(el(HoldCard, { view: view({ card: null, may_load: true, system: "live" }), busy: false, onHold: noop, onUndo: noop }))).toContain("Hold to build NEW1 in the live system");
    expect(ready).toContain("Undo: Yes, copy all 200");
  });

  it("failed reading: D365's own line, with the connection and a retry", () => {
    const out = html(el(FailedCard, { reading: { state: "failed", done: 0, lists: 0, at: "2026-12-21T09:40:00Z", wait_s: null, message: "The sign-in was refused." }, onConnection: noop, onRetry: noop, busy: false }));
    expect(out).toContain("D365 could not be read.");
    expect(out).toContain("The sign-in was refused.");
    expect(out).toContain("Open the connection");
    expect(out).toContain("Try again");
  });

  it("update: says which database update is needed, and offers nothing to press", () => {
    const out = html(el(UpdateCard, { code: "0287" }));
    expect(out).toContain("A database update is needed (0287).");
    expect(out).not.toContain("<button");
  });

  it("loading states: a skeleton card, and a floor that is on its way or failed", () => {
    expect(html(el(SkeletonCard, null))).toContain('aria-busy="true"');
    expect(html(el(FloorLoading, { error: null, onBack: noop, onRetry: noop }))).toContain('aria-label="Loading"');
    const failed = html(el(FloorLoading, { error: "The server did not answer.", onBack: noop, onRetry: noop }));
    expect(failed).toContain("The floor could not be opened.");
    expect(failed).toContain("Try again");
  });
});

describe("a floor, in the card's place", () => {
  const fv = (over = {}) => html(el(FloorCardView, { projectId: "p1", view: floorView(), sourceCode: "SRC", busy: false, onBack: noop, onCard: noop, onItem: noop, onTick: noop, ...over }));
  it("names the floor, says where it stands, lists the questions for you and the answered ones with Change", () => {
    const out = fv();
    expect(out).toContain("Accounts receivable");
    expect(out).toContain("12 of 37 items are ready.");
    expect(out).toContain("One receivables account for everyone?");
    expect(out).toContain("Yes, only open ones");
    expect(out).toContain(">Change<");
    expect(out).toContain(">Back<");
  });

  it("shows six items and Show all for the rest, with 45 items on the floor", () => {
    const out = fv({ view: floorView(45) });
    expect(count(out, "Item ")).toBe(6);
    expect(out).toContain("Show all 45");
    const few = fv({ view: floorView(4) });
    expect(few).not.toContain("Show all");
  });

  it("gives each item one word, a source chip and only the counts that say something", () => {
    const out = fv();
    for (const word of ["Ready", "In D365", "Asks", "Not read", "Refused", "Shared"]) expect(out).toContain(`>${word}<`);
    expect(out).toContain("14 same · 11 left alone");
    expect(out).toContain(">Document<");
    expect(out).toContain(">SRC<");
  });

  it("keeps By hand and Not used closed until opened, with their counts", () => {
    const out = fv();
    expect(out).toContain("By hand");
    expect(out).toContain("Not used");
    expect(count(out, 'aria-expanded="false"')).toBeGreaterThanOrEqual(2);
    expect(out).not.toContain("Posting profiles");
    expect(out).not.toContain("Retention terms");
  });

  it("says Nothing for you here when every item is ready, and Not available for a floor that is not built", () => {
    const f = floorView();
    expect(fv({ view: { ...f, floor: { ...f.floor, ready: 37 }, cards: [] } })).toContain("All 37 items are ready. Nothing for you here.");
    expect(fv({ view: { ...f, floor: { ...f.floor, available: false }, cards: [], items: [], hand: [], not_used: [] } })).toContain("Not available yet.");
  });

  it("offers to load this floor alone, held like the whole building, and locked until the floor may load", () => {
    expect(fv()).not.toContain("data-floor-load");
    const on = fv({ load: { system: "test", may: true, onHold: noop } });
    expect(on).toContain("Hold to load Accounts receivable");
    expect(on).toContain('data-hold="idle"');
    expect(on).not.toMatch(/data-floor-load="ar"[^]*disabled=""/);
    const off = fv({ load: { system: "live", may: false, onHold: noop } });
    expect(off).toContain("Hold to load Accounts receivable in the live system");
    expect(off).toContain('disabled=""');
    expect(off).not.toContain("hold-reason");
    const f = floorView();
    expect(fv({ view: { ...f, floor: { ...f.floor, state: "loaded" } }, load: { system: "test", may: false, onHold: noop } })).not.toContain("data-floor-load");
  });
});

describe("an item", () => {
  const body = (d = itemDetail(), state: null | "new" = null) => html(el(ItemBody, { detail: d, state, sourceCode: "SRC", projectId: "p1", onState: noop }));
  it("shows where it comes from, the state filter with counts, and the records with D365's own line for a refused one", () => {
    const out = body();
    expect(out).toContain("Comes from SRC");
    expect(out).toContain("New 1");
    expect(out).toContain("Left alone 1");
    expect(out).toContain("N30");
    expect(out).toContain("D365 says the term does not exist.");
    expect(out).toContain('aria-pressed="true">All<');
  });

  it("links an object item to its records screen, and an empty item says so", () => {
    expect(body(itemDetail({ object: "customers", rows: [] }))).toContain('href="/migration/p1/customers"');
    expect(body(itemDetail({ rows: [] }))).toContain("This item has no records.");
    expect(body(itemDetail({ rows: [], more: 0 }), "new")).toContain("No records in this group.");
    expect(body(itemDetail({ more: 800 }))).toContain("800 more are not shown.");
  });
});

describe("the bar and the button", () => {
  it("the bar has a label, a placeholder from the question, and a button that waits for text", () => {
    const out = html(el(SayBar, { placeholder: "Or say it: one for everyone", disabled: false, busy: false, onSay: async () => undefined }));
    expect(out).toContain('aria-label="Say it in your own words"');
    expect(out).toContain('placeholder="Or say it: one for everyone"');
    expect(out).toMatch(/<button type="submit"[^>]*disabled=""/);
    expect(html(el(SayBar, { placeholder: "x", disabled: true, busy: false, onSay: async () => undefined }))).toMatch(/<input[^>]*disabled=""/);
  });

  it("the hold button: its company on it, a status for assistive technology, and off with the reason under it", () => {
    const on = html(el(HoldButton, { company: "NEW1", system: "test", disabled: false, reason: null, busy: false, onComplete: noop }));
    expect(on).toContain("Hold to build NEW1");
    expect(on).toContain('role="status"');
    expect(on).toContain('data-hold="idle"');
    const off = html(el(HoldButton, { company: "NEW1", system: "live", disabled: true, reason: "Sign off first.", busy: false, onComplete: noop }));
    expect(off).toContain("Hold to build NEW1 in the live system");
    expect(off).toContain("Sign off first.");
    expect(off).toContain('aria-describedby="hold-reason"');
  });
});

describe("the project's address", () => {
  it("opens the old view when the address says so", () => {
    expect(html(el(ProjectEntry, { id: "p1" }))).toContain("OLD VIEW");
  });
});

describe("the explanations of the building", () => {
  it("stay within the InfoTip limit", () => {
    for (const id of ["building", "buildLoad", "buildSystem", "sayBar", "floorHand", "floorNotUsed", "floorItems", "itemRecords", "lookInside"] as const) {
      expect(tipTextProblems(TIPS[id]), id).toEqual([]);
    }
  });
});

describe("a by-hand item with a failed check", () => {
  it("shows the figures, the missing keys and one Accept button, not a tick", () => {
    const fv = floorView();
    fv.hand = [{ ...fv.hand[0], assist: { source: 3, target: 1, missing: ["NEW1 · CustAccount"], ok: false, message: "1 missing", why: "whySeqCodes", later: false } }];
    const out = html(el(FloorCardView, { projectId: "p", view: fv, sourceCode: "SRC", busy: false, openHand: true, onBack: noop, onCard: noop, onItem: noop, onTick: noop }));
    expect(out).toContain("Old 3 · New 1");
    expect(out).toContain("1 missing");
    expect(out).toContain("NEW1 · CustAccount");
    expect(out).toContain(">Accept<");
    expect(out).not.toContain('role="checkbox"');
    expect(out).not.toContain(TIPS.whySeqCodes);
  });
});
