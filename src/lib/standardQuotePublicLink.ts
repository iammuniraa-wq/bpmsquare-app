import crypto from "crypto";

// Signed, stateless links so a Standard Quote PDF can be opened without a login (a WhatsApp message): same trust model as
// salesOrderPublicLink.ts. The token embeds its expiry and is HMAC-signed over a "standard_quote" label plus the quote id, so a
// token minted for a quotation or an order can never open a standard quote. Without QUOTE_PUBLIC_LINK_SECRET no token is made.

const DEFAULT_TTL_DAYS = 90;
const LABEL = "standard_quote";

const secret = (): string | null => process.env.QUOTE_PUBLIC_LINK_SECRET || null;
const sign = (payload: string, key: string): string => crypto.createHmac("sha256", key).update(payload).digest("base64url");

export function signStandardQuoteToken(quoteId: string, ttlDays = DEFAULT_TTL_DAYS): string | null {
  const key = secret();
  if (!key) return null;
  const expiresAt = Date.now() + ttlDays * 24 * 60 * 60 * 1000;
  return `${expiresAt}.${sign(`${LABEL}.${quoteId}.${expiresAt}`, key)}`;
}

export function verifyStandardQuoteToken(quoteId: string, token: string): boolean {
  const key = secret();
  if (!key || typeof token !== "string") return false;
  const [expiresAtStr, sig] = token.split(".");
  if (!expiresAtStr || !sig) return false;
  const expiresAt = Number(expiresAtStr);
  if (!Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(`${LABEL}.${quoteId}.${expiresAt}`, key));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const standardQuotePublicPrintPath = (id: string, token: string): string => `/standard-quotes/${id}/print-public/${token}`;
export const standardQuotePublicPdfPath = (id: string, token: string): string => `/api/standard-quotes/${id}/pdf-public/${token}`;
