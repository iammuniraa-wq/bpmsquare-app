import { OnlineError } from "../contract";
import type { OnlineClient } from "../contract";

// Paces the requests of one D365 system: one at a time, at least `minIntervalMs` between two starts, and after a 429 nothing is sent until the
// time D365 asked for has passed. The client is created with retryOn429 false, so a 429 reaches this file with its Retry-After.
// A call made inside a wait does not sleep (the server has a time limit): it fails at once with the seconds left, and the job stores `notBefore()`.

export const MIN_INTERVAL_MS = 1000;
export const DEFAULT_RETRY_AFTER_S = 30;

export type PacerOptions = {
  minIntervalMs?: number;
  defaultRetryAfterS?: number;
  now?: () => number;
  /** Tests only. */
  sleep?: (ms: number) => Promise<void>;
};

export type Pacer = {
  client: OnlineClient;
  /** Epoch ms before which nothing may be sent; null when D365 did not ask us to wait. */
  notBefore(): number | null;
};

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function paced(inner: OnlineClient, o: PacerOptions = {}): Pacer {
  const gap = o.minIntervalMs ?? MIN_INTERVAL_MS;
  const fallback = o.defaultRetryAfterS ?? DEFAULT_RETRY_AFTER_S;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? wait;
  let last = Number.NEGATIVE_INFINITY;
  let until: number | null = null;
  let tail: Promise<unknown> = Promise.resolve();

  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (until !== null && now() < until) {
      const left = Math.ceil((until - now()) / 1000);
      throw new OnlineError("D365 asks us to wait.", 429, true, left);
    }
    until = null;
    const pause = last + gap - now();
    if (pause > 0) await sleep(pause);
    last = now();
    try {
      return await fn();
    } catch (e) {
      if (e instanceof OnlineError && e.status === 429) {
        const seconds = e.retryAfter ?? fallback;
        until = now() + seconds * 1000;
        throw new OnlineError(e.message, 429, true, seconds);
      }
      throw e;
    }
  };
  // One at a time: each call starts when the one before it has ended, whether that one succeeded or not.
  const queue = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = tail.then(() => run(fn), () => run(fn));
    tail = next.catch(() => undefined);
    return next;
  };

  const client: OnlineClient = {
    product: inner.product,
    base: inner.base,
    get: <T>(path: string) => queue(() => inner.get<T>(path)),
    post: <T>(path: string, body?: unknown, headers?: Record<string, string>) => queue(() => inner.post<T>(path, body, headers)),
    patch: <T>(path: string, body: unknown, headers?: Record<string, string>) => queue(() => inner.patch<T>(path, body, headers)),
    putBytes: (url, bytes, opts) => queue(() => inner.putBytes(url, bytes, opts)),
    getBytes: (url, opts) => queue(() => inner.getBytes(url, opts)),
  };
  return { client, notBefore: () => (until !== null && now() < until ? until : null) };
}
