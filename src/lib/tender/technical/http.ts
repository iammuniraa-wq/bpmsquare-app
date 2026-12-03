import { NextResponse } from "next/server";
import type { BidResult } from "./shared";

// The thin end of a technical-bid route: a refused gate or a failed result becomes { error } with its status.

const PRIVATE = { "Cache-Control": "private, no-store" };

export const refused = (r: { status: number; error: string }) => NextResponse.json({ error: r.error }, { status: r.status });

export const answer = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: PRIVATE });

export function reply<T extends object>(result: BidResult<T>, status = 200) {
  if (!result.ok) return refused(result);
  const { ok, ...body } = result;
  return answer(Object.keys(body).length ? body : { ok }, status);
}
