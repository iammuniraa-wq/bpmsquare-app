// A body from a host a tenant typed is read up to a byte cap, never whole: a hostile
// or broken receiver can stream hundreds of MB into a warm shared instance.

export class BodyTooLargeError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`The answer is larger than ${Math.round(maxBytes / 1024 / 1024 * 10) / 10} MB`);
    this.name = "BodyTooLargeError";
  }
}

async function readUpTo(res: Response, maxBytes: number, onOverflow: "throw" | "truncate"): Promise<{ bytes: Buffer; truncated: boolean }> {
  const declared = Number(res.headers.get("content-length"));
  if (onOverflow === "throw" && Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLargeError(maxBytes);
  const reader = res.body?.getReader();
  if (!reader) {
    const all = Buffer.from(await res.arrayBuffer());
    if (all.length > maxBytes) {
      if (onOverflow === "throw") throw new BodyTooLargeError(maxBytes);
      return { bytes: all.subarray(0, maxBytes), truncated: true };
    }
    return { bytes: all, truncated: false };
  }
  const chunks: Buffer[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBytes) {
      await reader.cancel().catch(() => {});
      if (onOverflow === "throw") throw new BodyTooLargeError(maxBytes);
      chunks.push(Buffer.from(value.subarray(0, maxBytes - total)));
      truncated = true;
      break;
    }
    total += value.byteLength;
    chunks.push(Buffer.from(value));
  }
  return { bytes: Buffer.concat(chunks), truncated };
}

/** The whole body as text, or BodyTooLargeError past `maxBytes` (the reader is cancelled at the cap). */
export async function readBounded(res: Response, maxBytes: number): Promise<string> {
  return new TextDecoder().decode((await readUpTo(res, maxBytes, "throw")).bytes);
}

/** The same for a file: the whole body as bytes, or BodyTooLargeError. */
export async function readBoundedBytes(res: Response, maxBytes: number): Promise<Buffer> {
  return (await readUpTo(res, maxBytes, "throw")).bytes;
}

/** The first `maxBytes` of the body; the rest is dropped, not an error. For logging an answer we never act on. */
export async function readTruncated(res: Response, maxBytes: number): Promise<string> {
  return new TextDecoder().decode((await readUpTo(res, maxBytes, "truncate")).bytes);
}
