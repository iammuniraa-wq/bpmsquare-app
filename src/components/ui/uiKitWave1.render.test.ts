import { describe, expect, it } from "vitest";
import { createElement as ce, type ComponentType } from "react";

// The components under test have required children; the render helper takes loose props so each case reads plainly.
const createElement = ce as (type: ComponentType<any> | string, props?: Record<string, unknown> | null, ...children: unknown[]) => React.ReactElement; // eslint-disable-line @typescript-eslint/no-explicit-any
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import FormFooter from "./FormFooter";
import SidePanel from "./SidePanel";
import Field from "./Field";
import PageHeader from "../PageHeader";
import { HEADER_ACTIONS_ID } from "./headerActionsId";
import { FIELD_REGISTRY, type PilotObjectType } from "@/lib/fieldRegistry";
import { contrastRatio, linkColorDark, linkColorLight, LINK_ACCENT_SHARE_DARK, LINK_ACCENT_SHARE_LIGHT } from "@/lib/linkContrast";

// UI kit wave 1 (owner decisions 2026-12-12): Save lives in the header, never in a bottom bar; links clear AA; a required field
// says so to a screen reader; every object has a few key fields.

const read = (rel: string) => readFileSync(path.join(__dirname, rel), "utf8");

describe("Save is in the header, never at the bottom", () => {
  it("FormFooter draws no bottom bar in place; its buttons go to the header slot", () => {
    const html = renderToStaticMarkup(createElement(FormFooter, { cancelHref: "/x", saveLabel: "Create" }));
    expect(html).not.toContain("bpm-form-footer");
    // The one thing left in place is the hidden submit that keeps Enter working.
    expect(html).toContain('type="submit"');
    expect(read("FormFooter.tsx")).toContain("HeaderActions");
    expect(read("FormFooter.tsx")).not.toContain("bpm-form-footer");
  });

  it("every page header carries the actions slot", () => {
    const html = renderToStaticMarkup(createElement(PageHeader, { title: "Suppliers" }));
    expect(html).toContain(`id="${HEADER_ACTIONS_ID}"`);
  });

  it("SidePanel puts its actions (footer or actions prop) in the header, not in a bar after the body", () => {
    const html = renderToStaticMarkup(createElement(SidePanel, { title: "Edit", onClose: () => {}, footer: createElement("button", null, "Save panel") }, createElement("p", null, "body")));
    const head = html.indexOf("data-side-head");
    const act = html.indexOf("Save panel");
    const body = html.indexOf("body</p>");
    expect(head).toBeGreaterThan(-1);
    expect(act).toBeGreaterThan(head);
    expect(act).toBeLessThan(body);
    expect(read("SidePanel.tsx")).not.toMatch(/s\.foot\b/);
    expect(read("SidePanel.module.css")).not.toMatch(/^\.foot\b/m);
    const alias = renderToStaticMarkup(createElement(SidePanel, { title: "Edit", onClose: () => {}, actions: createElement("button", null, "Alias save") }, "x"));
    expect(alias.indexOf("Alias save")).toBeLessThan(alias.indexOf(">x<"));
  });
});

describe("Field", () => {
  it("required sets aria-required on the control and a red marker", () => {
    const html = renderToStaticMarkup(createElement(Field, { label: "Name", required: true }, createElement("input", { className: "bpm-input" })));
    expect(html).toContain('aria-required="true"');
    expect(html).toContain("bpm-req");
  });
  it("a key field gets the key class; a plain one does not", () => {
    expect(renderToStaticMarkup(createElement(Field, { label: "A", keyField: true }, createElement("input")))).toContain("bpm-field-key");
    expect(renderToStaticMarkup(createElement(Field, { label: "A" }, createElement("input")))).not.toContain("bpm-field-key");
  });
});

describe("key fields in the registry", () => {
  it("every object has between 1 and 5 default key fields, and each is a real field", () => {
    for (const [obj, reg] of Object.entries(FIELD_REGISTRY) as [PilotObjectType, (typeof FIELD_REGISTRY)[PilotObjectType]][]) {
      const keys = reg.fields.filter((f) => f.keyField);
      expect(keys.length, obj).toBeGreaterThanOrEqual(1);
      expect(keys.length, obj).toBeLessThanOrEqual(5);
    }
  });
  it("the Adapt screen can change it (one place) and the API accepts is_key", () => {
    expect(readFileSync(path.join(__dirname, "../AdaptObjectDrawer.tsx"), "utf8")).toContain("toggleKey");
    expect(readFileSync(path.join(__dirname, "../../app/api/settings/field-overrides/route.ts"), "utf8")).toContain("is_key");
  });
});

describe("link colour", () => {
  const css = readFileSync(path.join(__dirname, "../../app/globals.css"), "utf8");
  it("the --link declarations use the shares the helper proves", () => {
    expect(css).toContain(`--link: color-mix(in srgb, var(--tenant-accent, var(--accent)) ${LINK_ACCENT_SHARE_LIGHT}%, #0b1a2b)`);
    expect(css).toContain(`--link: color-mix(in srgb, var(--tenant-accent, var(--accent)) ${LINK_ACCENT_SHARE_DARK}%, #ffffff)`);
  });
  it("is at least 4.5:1 on white for the default accent and other common accents (light mode)", () => {
    for (const accent of ["#378add", "#F47C20", "#1d9e75", "#7f77dd", "#d9442e"]) {
      expect(contrastRatio(linkColorLight(accent), "#ffffff"), accent).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("is at least 4.5:1 on the dark panel (dark mode)", () => {
    expect(contrastRatio(linkColorDark("#378add"), "#17181c")).toBeGreaterThanOrEqual(4.5);
  });
  it("the raw default accent would have failed, which is why the mix exists", () => {
    expect(contrastRatio("#378add", "#ffffff")).toBeLessThan(4.5);
  });
});
