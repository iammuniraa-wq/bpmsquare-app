import { describe, expect, it } from "vitest";
import { ASK_SCHEMA } from "./ask";
import * as dxf from "./dxfDetails";
import { READ_SCHEMA } from "./readDetails";

// The API checks a schema only when it is used, so a shape it refuses passes every other test here. On 21 Dec 2026 every Ask with the model failed for
// `enum` beside a union type; no schema may carry a union type at all.
const walk = (v: unknown, path: string, bad: string[]): void => {
  if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`, bad)); return; }
  if (!v || typeof v !== "object") return;
  const o = v as Record<string, unknown>;
  if (Array.isArray(o.type)) bad.push(`${path}.type is a list`);
  if (Array.isArray(o.enum) && (typeof o.type !== "string" || o.enum.some((x) => typeof x !== o.type))) bad.push(`${path}.enum does not match its type`);
  if (o.type === "object" && (o.additionalProperties !== false || Object.keys((o.properties ?? {}) as object).some((k) => !(o.required as string[] | undefined)?.includes(k)))) bad.push(`${path} is an open object`);
  for (const [k, x] of Object.entries(o)) walk(x, `${path}.${k}`, bad);
};

describe("the answer shapes sent to the model", () => {
  for (const [name, schema] of Object.entries({ ask: ASK_SCHEMA, read: READ_SCHEMA, dxf: dxf.DXF_SCHEMA })) {
    it(`${name}: no union type, no enum of another type, every object closed`, () => {
      const bad: string[] = [];
      walk(schema, name, bad);
      expect(bad).toEqual([]);
    });
  }
});
