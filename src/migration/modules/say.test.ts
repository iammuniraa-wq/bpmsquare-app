import { describe, expect, it } from "vitest";
import type { Card } from "./cardTypes";
import { floorFrom, say } from "./say";

const card = (later = true): Card => ({
  id: "decide:gl:history", rule: "decide", module: "gl", floor: "gl", company: null, title: "t", why: "w", counts: {}, records: 0, blocks: true, later,
  options: [
    { id: "Only the balances", label: "Only the balances", effects: [], words: ["balances", "only"] },
    { id: "Balances and monthly history", label: "Balances and monthly history", effects: [], words: ["history", "monthly"] },
  ],
});

describe("say", () => {
  it("undoes and defers", () => {
    expect(say("undo", card())).toEqual({ do: "undo" });
    expect(say("ask me later", card())).toEqual({ do: "later" });
    expect(say("later", card(false))).toEqual({ do: "none" });
  });
  it("shows a floor", () => {
    expect(say("show tax", null)).toEqual({ do: "show", floor: "tax" });
    expect(floorFrom("open the general ledger floor")).toBe("gl");
  });
  it("chooses by number, label or a word that points to one option", () => {
    expect(say("2", card())).toEqual({ do: "choose", option: "Balances and monthly history" });
    expect(say("only the balances", card())).toEqual({ do: "choose", option: "Only the balances" });
    expect(say("monthly please", card())).toEqual({ do: "choose", option: "Balances and monthly history" });
  });
  it("does nothing when it is not sure", () => {
    expect(say("hello", card())).toEqual({ do: "none" });
    expect(say("balances history", card())).toEqual({ do: "none" });
    expect(say("3", card())).toEqual({ do: "none" });
    expect(say("", card())).toEqual({ do: "none" });
  });
});
