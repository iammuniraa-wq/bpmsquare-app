// The model calls of one file, one per part, in order. The call itself is injected (the route passes the metered one).
// A failure on the first part is the file's failure. A failure later keeps what was read and says only part of it was.

import type Anthropic from "@anthropic-ai/sdk";
import { READ_LIMITS } from "./limits";
import { mergeReadings, parseReading, type Reading } from "./parse";
import type { Part } from "./prepare";
import { readPrompt } from "./prompt";

export type AskPart = (prompt: string, blocks: Anthropic.ContentBlockParam[]) => Promise<unknown>;

export class UnreadableAnswer extends Error {
  constructor() { super("The AI's answer could not be read."); }
}

export type RunResult = { reading: Reading; partsRead: number; partsTotal: number };

export async function runReading(
  ask: AskPart,
  parts: Part[],
  input: { departments: string[]; pages: number | null },
  now: () => number = Date.now,
): Promise<RunResult> {
  const started = now();
  const readings: Reading[] = [];
  for (const [i, part] of parts.entries()) {
    if (i > 0 && now() - started > READ_LIMITS.startNoPartAfterMs) break;
    try {
      const raw = await ask(readPrompt({ departments: input.departments, part: i + 1, parts: parts.length, paged: part.text === null }), part.blocks);
      const reading = parseReading(raw, { departments: input.departments, text: part.text, pages: input.pages });
      if (!reading) throw new UnreadableAnswer();
      readings.push(reading);
    } catch (e) {
      if (i === 0) throw e;
      break;
    }
  }
  return { reading: mergeReadings(readings), partsRead: readings.length, partsTotal: parts.length };
}
