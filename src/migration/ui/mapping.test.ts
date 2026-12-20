import { describe, expect, it } from "vitest";
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tipTextProblems } from "../host/ui";
import type { ObjectDetail, ProposalItem } from "../contract";
import MappingTab, { bucketOf, MAPPING_TIPS, withAdded } from "./MappingTab";

const item = (o: Partial<ProposalItem>): ProposalItem => ({ id: "a1", kind: "skip", source: "X", reason: "system", why: "", confidence: "sure", status: "open", ...o } as ProposalItem);

describe("AI mapping tab", () => {
  it("keeps its explanations short", () => {
    const bad = Object.entries(MAPPING_TIPS).flatMap(([id, t]) => tipTextProblems(t).map((p) => `${id}: ${p}`));
    expect(bad).toEqual([]);
  });
  it("sorts proposals into to check, sure, not moved and decided", () => {
    expect(bucketOf(item({}))).toBe("skip");
    expect(bucketOf(item({ confidence: "check" }))).toBe("check");
    expect(bucketOf(item({ kind: "assign", confidence: "sure" } as Partial<ProposalItem>))).toBe("sure");
    expect(bucketOf(item({ status: "rejected" }))).toBe("done");
  });
  const detail: ObjectDetail = {
    object: { id: "customers" } as ObjectDetail["object"], fields: [{ field: "number", source: "No", rule: "as_is", transform: "upper", label: "Number", target_name: "CustomerAccount", required: true, list: null }],
    source_columns: ["No", "Status"], values: [], can_read_model: true, keep: { column: "Status", match: "equals", values: ["Active"] },
    model: { entity: "CustomerV3", read_at: "2026-12-20", fields: [{ name: "CustomerAccount", label: "Customer account", type: "String", required: true, key: true }, { name: "CreditRating", label: "Credit rating", type: "String", required: false, key: false }] },
    proposal: { created_at: "t", columns: 2, empty: [], note: null, items: [item({ id: "s1", source: "Status", reason: "no_match", confidence: "check", why: "Status of the row." })] },
  };
  it("shows the actions, the open proposals, the load rule and only unused D365 fields", () => {
    const out = renderToStaticMarkup(el(MappingTab, { id: "p1", object: "customers", detail, onDetail: () => undefined, view: {} as never, act: () => undefined, reload: async () => undefined, setView: () => undefined }));
    expect(out).toContain("Read fields again");
    expect(out).toContain("Propose again");
    expect(out).toContain("To check 1");
    expect(out).toContain("Status of the row.");
    expect(out).toContain("Load rule");
    expect(out).toContain("CreditRating");
    expect(out).not.toContain(">CustomerAccount<");
  });
  it("adds a D365 field without losing a clean-up already set", () => {
    const rules = withAdded(detail, detail.model!.fields[1]);
    expect(rules[0]).toMatchObject({ field: "number", transform: "upper" });
    expect(rules.at(-1)).toEqual({ field: "x:CreditRating", source: null, rule: "as_is", target: "CreditRating", label: "Credit rating" });
  });
});
