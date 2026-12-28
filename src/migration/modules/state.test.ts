import { describe, expect, it } from "vitest";
import { floorCounts, itemState, type ItemInput } from "./state";

const base: ItemInput = {
  floorUnavailable: false, off: false, how: "odata", start: "copy", sameSystem: true, shared: false, hasList: true, read: true, loaded: false, loading: false, refused: false, asks: false,
  plan: { hasSource: true, problems: 0, differsOpen: 0 },
};
const s = (o: Partial<ItemInput>) => itemState({ ...base, ...o });

describe("itemState", () => {
  it("follows the order of the rules", () => {
    expect(s({ floorUnavailable: true, off: true })).toBe("na");
    expect(s({ off: true, how: "hand" })).toBe("off");
    expect(s({ how: "hand", loaded: true })).toBe("hand");
    expect(s({ how: "checked" })).toBe("checked");
    expect(s({ shared: true })).toBe("shared");
    expect(s({ shared: true, how: "checked" })).toBe("shared");
    expect(s({ read: false })).toBe("unread");
    expect(s({ loaded: true, loading: true })).toBe("loaded");
    expect(s({ loading: true, refused: true })).toBe("loading");
    expect(s({ refused: true, asks: true })).toBe("refused");
    expect(s({ asks: true })).toBe("asks");
    expect(s({})).toBe("ready");
  });
  it("asks while the plan has problems, differences or no source", () => {
    expect(s({ plan: { hasSource: true, problems: 1, differsOpen: 0 } })).toBe("asks");
    expect(s({ plan: { hasSource: true, problems: 0, differsOpen: 1 } })).toBe("asks");
    expect(s({ plan: { hasSource: false, problems: 0, differsOpen: 0 } })).toBe("asks");
  });
  it("counts a floor", () => {
    expect(floorCounts([{ state: "ready" }, { state: "loaded" }, { state: "hand" }, { state: "off" }, { state: "asks" }, { state: "checked", there: true }])).toEqual({ total: 4, ready: 3, loaded: 2, hand: 1 });
  });
});
