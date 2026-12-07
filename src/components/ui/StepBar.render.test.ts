import { describe, expect, it } from "vitest";
import { createElement as create, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import StepBar from "./StepBar";
import ConfidenceMeter from "./ConfidenceMeter";

const createElement = create as unknown as (c: unknown, p: object | null, ...kids: unknown[]) => ReactElement;
const html = (el: ReactElement) => renderToString(el);

describe("StepBar", () => {
  const steps = [{ id: "a", label: "Review lines", status: "done" }, { id: "b", label: "Check", status: "current" }, { id: "c", label: "Create", status: "todo" }];
  it("marks the current step and says done in words", () => {
    const out = html(createElement(StepBar, { steps, onSelect: () => undefined, label: "Review steps" }));
    expect(out).toContain('aria-current="step"');
    expect(out).toContain("(done)");
    expect(out).toContain("(current step)");
  });
  it("makes only done and current steps buttons", () => {
    const out = html(createElement(StepBar, { steps, onSelect: () => undefined }));
    expect(out.match(/<button/g)).toHaveLength(2);
  });
});

describe("ConfidenceMeter", () => {
  it("names the level and fills the right bars", () => {
    const out = html(createElement(ConfidenceMeter, { level: "medium" }));
    expect(out).toContain('aria-label="Confidence: medium"');
    expect(out.match(/class="[^"]*on[^"]*"/g)).toHaveLength(2);
  });
});
