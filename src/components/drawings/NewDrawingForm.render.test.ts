import { describe, expect, it, vi } from "vitest";
import { createElement as create, type ReactElement } from "react";
import { renderToString } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/lib/supabase-browser", () => ({ createBrowserSupabase: () => ({}) }));

const createElement = create as unknown as (c: unknown, p: object | null) => ReactElement;

describe("New drawing", () => {
  it("has no visible native file input: the only one is the hidden control of the drop zone", async () => {
    const { default: NewDrawingForm } = await import("./NewDrawingForm");
    const html = renderToString(createElement(NewDrawingForm, null));
    const inputs = html.match(/<input[^>]*type="file"[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toContain("data-filedrop-input");
    expect(inputs[0]).toContain("opacity:0");
    expect(html).toContain("Drop the drawing here");
    expect(html).toContain("Nothing read yet");
    // Save is in the page header now (FormFooter portals it there after mount); the form keeps its hidden submit for Enter.
    expect(html).toMatch(/<button[^>]*type="submit"/);
  });
});
