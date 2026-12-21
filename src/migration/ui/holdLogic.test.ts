import { describe, expect, it } from "vitest";
import { ARM_MS, HOLD_LIVE_MS, HOLD_TEST_MS, IDLE, holdLabel, holdMs, holdStep, type HoldEvent, type HoldState } from "./holdLogic";

const run = (events: HoldEvent[], duration = HOLD_TEST_MS) => {
  let state: HoldState = IDLE;
  let fired = 0;
  for (const e of events) {
    const r = holdStep(state, e, duration);
    state = r.state;
    if (r.fire) fired++;
  }
  return { state, fired };
};

describe("hold to build", () => {
  it("holds one second for the test system and two for the live one", () => {
    expect(holdMs("test")).toBe(HOLD_TEST_MS);
    expect(holdMs("live")).toBe(HOLD_LIVE_MS);
    expect(HOLD_LIVE_MS).toBe(2 * HOLD_TEST_MS);
  });

  it("starts after the full hold and not before", () => {
    expect(run([{ t: "down", now: 0 }, { t: "tick", now: 999 }]).fired).toBe(0);
    expect(run([{ t: "down", now: 0 }, { t: "tick", now: 1000 }])).toEqual({ state: IDLE, fired: 1 });
    expect(run([{ t: "down", now: 0 }, { t: "tick", now: 1999 }], HOLD_LIVE_MS).fired).toBe(0);
    expect(run([{ t: "down", now: 0 }, { t: "tick", now: 2000 }], HOLD_LIVE_MS).fired).toBe(1);
  });

  it("cancels when let go early, and a second press starts the hold again from zero", () => {
    expect(run([{ t: "down", now: 0 }, { t: "up", now: 400 }, { t: "tick", now: 1500 }])).toEqual({ state: IDLE, fired: 0 });
    expect(run([{ t: "down", now: 0 }, { t: "up", now: 400 }, { t: "down", now: 500 }, { t: "tick", now: 1400 }]).fired).toBe(0);
    expect(run([{ t: "down", now: 0 }, { t: "up", now: 400 }, { t: "down", now: 500 }, { t: "tick", now: 1500 }]).fired).toBe(1);
  });

  it("does not restart a hold that is already going", () => {
    const r = run([{ t: "down", now: 0 }, { t: "down", now: 700 }, { t: "tick", now: 1000 }]);
    expect(r.fired).toBe(1);
  });

  it("with a keyboard: one press arms, a second within five seconds starts", () => {
    expect(run([{ t: "key", now: 0 }])).toEqual({ state: { mode: "armed", until: ARM_MS }, fired: 0 });
    expect(run([{ t: "key", now: 0 }, { t: "key", now: 4000 }])).toEqual({ state: IDLE, fired: 1 });
    expect(run([{ t: "key", now: 0 }, { t: "key", now: ARM_MS }]).fired).toBe(1);
  });

  it("disarms on Escape and after five seconds, and a late press arms again instead of starting", () => {
    expect(run([{ t: "key", now: 0 }, { t: "escape" }, { t: "key", now: 1000 }])).toEqual({ state: { mode: "armed", until: 1000 + ARM_MS }, fired: 0 });
    expect(run([{ t: "key", now: 0 }, { t: "tick", now: ARM_MS + 1 }])).toEqual({ state: IDLE, fired: 0 });
    expect(run([{ t: "key", now: 0 }, { t: "key", now: ARM_MS + 1 }])).toEqual({ state: { mode: "armed", until: 2 * ARM_MS + 1 }, fired: 0 });
  });

  it("does not let a key press interrupt a pointer hold, nor Escape cancel it", () => {
    expect(run([{ t: "down", now: 0 }, { t: "key", now: 100 }, { t: "escape" }, { t: "tick", now: 1000 }]).fired).toBe(1);
  });

  it("says what the button does in each state", () => {
    expect(holdLabel("Hold to build NEW1", "NEW1", IDLE, false)).toBe("Hold to build NEW1");
    expect(holdLabel("Hold to build NEW1", "NEW1", { mode: "armed", until: 1 }, false)).toBe("Press again to build NEW1");
    expect(holdLabel("Hold to build NEW1", "NEW1", { mode: "holding", since: 0 }, true)).toBe("Keep holding");
    expect(holdLabel("Hold to build NEW1", "NEW1", { mode: "holding", since: 0 }, false)).toBe("Hold to build NEW1");
  });
});
