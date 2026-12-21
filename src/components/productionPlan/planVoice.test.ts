import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Voice, type Msg } from "./planVoice";

describe("the message line", () => {
  let now: Msg | null = null;
  let v: Voice;
  beforeEach(() => { vi.useFakeTimers(); now = null; v = new Voice((m) => { now = m; }); });
  afterEach(() => vi.useRealTimers());

  it("a message goes away, a question stays until it is answered or its screen changes", () => {
    v.say("Placed."); vi.advanceTimersByTime(60_000); expect(now).toBeNull();
    v.ask("Release 1 piece?", [{ label: "Release", run: () => {} }]); vi.advanceTimersByTime(3_600_000); expect(now?.text).toBe("Release 1 piece?");
    v.dropQuestion(); expect(now).toBeNull();
  });
  it("leaving the week drops only a question", () => {
    v.say("Placed.", [{ label: "Undo", run: () => {} }]); v.dropQuestion(); expect(now?.text).toBe("Placed.");
  });
  it("an answer after a question is a normal message again", () => {
    v.ask("Release?", []); v.say("Released."); vi.advanceTimersByTime(60_000); expect(now).toBeNull();
  });
  it("a change by someone else ends an open question, which counted the old plan, but not a message with Undo", () => {
    v.ask("Release 70 pieces?", []); v.changed("Someone changed the plan."); expect(now?.text).toBe("Someone changed the plan.");
    v.say("Placed.", [{ label: "Undo", run: () => {} }]); v.changed("Someone changed the plan."); expect(now?.text).toBe("Placed.");
    v.dismiss(); v.changed("Someone changed the plan."); expect(now?.text).toBe("Someone changed the plan.");
  });
});
