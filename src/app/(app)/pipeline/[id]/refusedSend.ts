// A send of a technical bid is refused with 409 by the server. Several of the dialogs that send (Record a send, Email to client) show
// the answer only inside themselves, so the page watches those answers and reads the envelope cards again to show why. Neither the
// request nor the answer is changed.

const SEND_PATHS = ["", "/tender/bids", "/tender/bids/sends", "/tender/interactions"];

/** A request that sends, records or marks this tender's bid. */
export function isSend(url: string, method: string, opportunityId: string): boolean {
  if (["GET", "HEAD"].includes(method.toUpperCase())) return false;
  const path = url.replace(/^[a-z]+:\/\/[^/]+/i, "").split(/[?#]/)[0];
  return SEND_PATHS.some((p) => path === `/api/opportunities/${opportunityId}${p}`);
}

/** Calls `onRefused` after a refused send. Returns the function that stops watching. */
export function watchRefusedSends(target: { fetch: typeof fetch }, opportunityId: string, onRefused: () => void): () => void {
  const original = target.fetch;
  let live = true;
  const watched: typeof fetch = async (input, init) => {
    const res = await original.call(target, input, init);
    if (live && res.status === 409) {
      const request = typeof input === "string" || input instanceof URL ? null : input;
      if (isSend(request ? request.url : String(input), init?.method ?? request?.method ?? "GET", opportunityId)) onRefused();
    }
    return res;
  };
  target.fetch = watched;
  return () => {
    live = false;
    // Someone else may have wrapped it since; then this one stays in the chain and only passes through.
    if (target.fetch === watched) target.fetch = original;
  };
}
