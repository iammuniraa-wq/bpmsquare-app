import ExcelJS from "exceljs";
import type { Canonical, FieldRule, FieldType, ModelField, ObjectDef, ObjectId, Scalar, SourceRow } from "../contract";
import { pick } from "../engine/check";
import { parseBool, parseDate, parseNumber, parseText } from "../engine/parse";
import { neutralise } from "../sources/filesTemplate";
import { norm } from "./classify";
import type { EntityField, StepDef } from "./types";

// One generic step for everything that has no object of its own in the common model. The template, the AI mapping and the check are all made from the
// entity's field list; nothing here knows what a posting profile or a charge code is. (Why, and what it costs: docs/design/migration-modules.md.)

type EntityStep = Extract<StepDef, { kind: "entity" }>;
const STEP_OBJECT = "entity" as ObjectId;

function typeOf(t: string): FieldType {
  const s = t.toLowerCase();
  if (/(int|real|decimal|double|numeric|amount|money|float)/.test(s)) return "number";
  if (/(utcdatetime|datetime|date)/.test(s)) return "date";
  if (/(noyes|boolean|bool)/.test(s)) return "bool";
  return "text";
}

/** What the template, the mapping and the check use: the entity as D365 gave it when it was read, else the fields we know. */
export function fieldsOf(step: EntityStep, model: readonly ModelField[] | null): EntityField[] {
  if (step.entity.personal) return personalFields(step, model);
  if (!model?.length) return step.entity.fields;
  const known = new Map(step.entity.fields.map((f) => [f.name.toLowerCase(), f]));
  return model.map((m) => {
    const k = known.get(m.name.toLowerCase());
    return { name: m.name, label: m.label, type: typeOf(m.type), required: m.required || !!k?.required, key: m.key || !!k?.key, max: k?.max };
  });
}

/** Least data: a personal item reads and keeps only the fields of its definition that D365 has, never the full list D365 offers. */
function personalFields(step: EntityStep, model: readonly ModelField[] | null): EntityField[] {
  if (!model?.length) return step.entity.fields;
  const byName = new Map(model.map((m) => [m.name.toLowerCase(), m]));
  const out = step.entity.fields.flatMap((f): EntityField[] => {
    const m = byName.get(f.name.toLowerCase());
    return m ? [{ ...f, name: m.name, type: typeOf(m.type), required: m.required || !!f.required, key: m.key || !!f.key }] : [];
  });
  return out.length ? out : step.entity.fields;
}

/** The entity as an ObjectDef, so the existing AI mapping (prompt, proposal, rules) works on it unchanged. Field ids are the D365 names. */
export function entityDef(step: EntityStep, fields: readonly EntityField[]): ObjectDef {
  const key = fields.filter((f) => f.key).map((f) => f.name);
  return {
    id: STEP_OBJECT, label: step.entity.name, group: "setup", key: key.length ? key : [fields[0]?.name ?? "Key"], title: fields.find((f) => !f.key && f.type === "text")?.name ?? fields[0]?.name ?? "Key",
    fields: fields.map((f) => ({ id: f.name, label: f.label, type: f.type, required: f.required, max: f.max })), needs: [],
  };
}

/** A column whose heading is the field's D365 name or its label takes it over without asking the AI. */
export function exactMapping(fields: readonly EntityField[], columns: readonly string[]): FieldRule[] {
  const rules: FieldRule[] = [];
  for (const f of fields) {
    const c = columns.find((x) => norm(x) === norm(f.name) || norm(x) === norm(f.label) || norm(x) === norm(`${f.label} *`));
    if (c) rules.push({ field: f.name, source: c, rule: "as_is" });
  }
  return rules;
}

/** Rules for fields that the new list sets, over the ones already there: a field has one rule. */
export function mergeRules(old: readonly FieldRule[], next: readonly FieldRule[]): FieldRule[] {
  const by = new Map(old.map((r) => [r.field, r]));
  for (const r of next) by.set(r.field, r);
  return [...by.values()];
}

/** One reason D365 would refuse a row. `row` counts from 0; the file's own line is row + 2. */
export type Issue = { row: number; field: string; label: string; kind: "empty" | "type" | "long" | "duplicate"; message: string; value: string };
export type EntityCheck = { ready: number; problems: number; sample: string[]; out: Canonical[]; bad: Set<number>; issues: Issue[] };

export function mapAndCheck(fields: readonly EntityField[], rules: readonly FieldRule[], rows: readonly SourceRow[]): EntityCheck {
  const byField = new Map(rules.map((r) => [r.field, r]));
  const out: Canonical[] = [];
  const bad = new Set<number>();
  const sample: string[] = [];
  const seen = new Map<string, number>();
  const issues: Issue[] = [];
  const say = (i: number, msg: string, f: EntityField | null, kind: Issue["kind"], value: unknown = null): void => {
    bad.add(i);
    if (sample.length < 8) sample.push(`Row ${i + 2}: ${msg}`);
    issues.push({ row: i, field: f?.name ?? "", label: f?.label ?? "Key", kind, message: msg, value: value === null || value === undefined ? "" : String(value) });
  };
  const keys = fields.filter((f) => f.key);
  rows.forEach((raw, i) => {
    const rec: Canonical = {};
    for (const f of fields) {
      const rule = byField.get(f.name);
      let v: Scalar = null;
      if (rule?.rule === "fixed") v = rule.fixed ?? null;
      else if (rule && rule.rule !== "empty") v = pick(raw, rule);
      if (typeof v === "string") v = v.trim() === "" ? null : v.trim();
      if (v === null) {
        if (f.required) say(i, `${f.label} is empty`, f, "empty");
        rec[f.name] = null;
        continue;
      }
      if (f.type === "number") {
        const p = parseNumber(v);
        if (!p.ok) { say(i, `${f.label}: "${p.shown}" is not a number`, f, "type", p.shown); rec[f.name] = null; continue; }
        v = p.value;
      } else if (f.type === "date") {
        const p = parseDate(v);
        if (!p.ok) { say(i, `${f.label}: "${p.shown}" is not a date`, f, "type", p.shown); rec[f.name] = null; continue; }
        v = p.value;
      } else if (f.type === "bool") {
        const p = parseBool(v);
        if (!p.ok) { say(i, `${f.label}: "${p.shown}" is not yes or no`, f, "type", p.shown); rec[f.name] = null; continue; }
        v = p.value;
      } else {
        v = parseText(v);
        if (f.max && typeof v === "string" && v.length > f.max) say(i, `${f.label} is ${v.length} characters; D365 takes ${f.max}`, f, "long", v);
      }
      rec[f.name] = v;
    }
    if (keys.length) {
      const k = keys.map((f) => String(rec[f.name] ?? "")).join("|").toLowerCase();
      if (k.replace(/\|/g, "")) {
        const first = seen.get(k);
        if (first !== undefined) say(i, `the same key as row ${first + 2}`, keys[0] ?? null, "duplicate", keys.map((f) => String(rec[f.name] ?? "")).join(" · "));
        else seen.set(k, i);
      }
    }
    out.push(rec);
  });
  return { ready: rows.length - bad.size, problems: bad.size, sample, out, bad, issues };
}

const sheetName = (s: string): string => s.replace(/[:\\/?*[\]]/g, " ").slice(0, 31);

/** The template of a step: every field of the entity as a heading (required ones starred), the answers' defaults as rows, and a sheet that says what each field takes. */
export async function entityTemplate(step: EntityStep, fields: readonly EntityField[], prefill: readonly Record<string, string>[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(sheetName(step.entity.name));
  const head = fields.map((f) => f.name);
  sheet.addRow(head.map(neutralise));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.columns = fields.map((f, i) => ({ width: Math.max(14, head[i].length + 4) }));
  for (const r of prefill) sheet.addRow(fields.map((f) => neutralise(r[f.name] ?? null)));
  const help = wb.addWorksheet("Fields");
  help.addRow(["Field", "Name in D365", "Type", "Required", "Key"]);
  help.getRow(1).font = { bold: true };
  for (const f of fields) help.addRow([neutralise(f.label), neutralise(f.name), f.type, f.required ? "yes" : "", f.key ? "yes" : ""]);
  help.columns = [{ width: 34 }, { width: 34 }, { width: 10 }, { width: 10 }, { width: 8 }];
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
