import type { Specimen } from "./types";

// Compressive strength of concrete specimens. Pure; the server calculates, a typed strength is never accepted.

export type SampleShape = { specimen: Specimen; diameter_mm?: number | null; height_mm?: number | null; side_mm?: number | null };
export type SampleBasis = SampleShape & { cast_date: string; ages: number[]; specimens_per_age: number; required_mpa: number };
export type ResultRow = { age_days: number; specimen_no: number; strength_mpa: number };

export const areaMm2 = (s: SampleShape): number => (s.specimen === "cube" ? Number(s.side_mm) ** 2 : (Math.PI * Number(s.diameter_mm) ** 2) / 4);
export const heightMm = (s: SampleShape): number => Number(s.specimen === "cube" ? s.side_mm : s.height_mm);
export const strengthMpa = (loadKn: number, area: number): number => Math.round(((loadKn * 1000) / area) * 100) / 100;
export const densityKgM3 = (weightG: number, area: number, height: number): number => Math.round((weightG / 1000 / ((area * height) / 1e9)) * 10) / 10;

export function dueDate(castDate: string, ageDays: number): string {
  const d = new Date(`${castDate.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ageDays);
  return d.toISOString().slice(0, 10);
}

export type AgeState = "waiting" | "due" | "overdue" | "partial" | "complete";
export type AgeSummary = { age: number; due: string; done: number; expected: number; average: number | null; state: AgeState };

export function ageSummary(sample: SampleBasis, results: readonly ResultRow[], today: string = new Date().toISOString().slice(0, 10)): AgeSummary[] {
  return sample.ages.map((age) => {
    const rows = results.filter((r) => r.age_days === age);
    const due = dueDate(sample.cast_date, age);
    const done = rows.length;
    const average = done ? Math.round((rows.reduce((s, r) => s + Number(r.strength_mpa), 0) / done) * 100) / 100 : null;
    const state: AgeState = done >= sample.specimens_per_age ? "complete" : done > 0 ? "partial" : due < today ? "overdue" : due === today ? "due" : "waiting";
    return { age, due, done, expected: sample.specimens_per_age, average, state };
  });
}

/** Decided only when the LAST age is complete: the average of its specimens against the required strength. */
export function sampleStatus(sample: SampleBasis, results: readonly ResultRow[]): "open" | "passed" | "failed" {
  const last = Math.max(...sample.ages);
  const rows = results.filter((r) => r.age_days === last);
  if (rows.length < sample.specimens_per_age) return "open";
  const average = rows.reduce((s, r) => s + Number(r.strength_mpa), 0) / rows.length;
  return Math.round(average * 100) / 100 >= Number(sample.required_mpa) ? "passed" : "failed";
}

export const agesProblem = (ages: unknown): string | null => {
  if (!Array.isArray(ages) || ages.length < 1 || ages.length > 6) return "Give 1 to 6 test ages";
  if (!ages.every((a) => Number.isInteger(a) && a >= 1 && a <= 365)) return "A test age is a whole number of days from 1 to 365";
  if (!ages.every((a, i) => i === 0 || a > ages[i - 1])) return "Test ages go from the youngest to the oldest, each once";
  return null;
};
