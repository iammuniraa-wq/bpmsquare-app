import { describe, expect, it } from "vitest";
import { richTabs } from "./richTabs";

const t = (id: string, label = id) => ({ id, label, content: null });
describe("richTabs", () => {
  it("puts the work first, details late, activity last, and drops nothing", () => {
    const out = richTabs([t("overview"), t("lines"), t("extra"), t("activity")], { order: ["lines", "related", "overview", "activity"], rename: { overview: "Details" }, related: "x" });
    expect(out.map((x) => x.id)).toEqual(["lines", "related", "overview", "extra", "activity"]);
    expect(out.find((x) => x.id === "overview")?.label).toBe("Details");
    expect(out).toHaveLength(5);
  });
  it("adds a Related tab only when it is given something, and keeps an existing one", () => {
    expect(richTabs([t("lines")], { order: ["lines"] }).map((x) => x.id)).toEqual(["lines"]);
    expect(richTabs([t("lines"), t("related")], { order: ["lines", "related"], related: "x" }).map((x) => x.id)).toEqual(["lines", "related"]);
  });
});
