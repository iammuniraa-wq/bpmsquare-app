import crypto from "crypto";

// A signed, no-login link to one delivery note, the same trust model as salesOrderPublicLink.ts: the token carries its
// expiry and is signed against the delivery id with its own label, so a token of another document never opens it.

const key = () => process.env.QUOTE_PUBLIC_LINK_SECRET || null;
const sign = (payload: string, secret: string) => crypto.createHmac("sha256", secret).update(payload).digest("base64url");

export function signDeliveryToken(deliveryId: string, ttlDays = 90): string | null {
  const secret = key();
  if (!secret) return null;
  const expiresAt = Date.now() + ttlDays * 86400000;
  return `${expiresAt}.${sign(`delivery.${deliveryId}.${expiresAt}`, secret)}`;
}

export function verifyDeliveryToken(deliveryId: string, token: string): boolean {
  const secret = key();
  if (!secret || typeof token !== "string") return false;
  const [at, sig] = token.split(".");
  const expiresAt = Number(at);
  if (!sig || !Number.isFinite(expiresAt) || Date.now() > expiresAt) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(`delivery.${deliveryId}.${expiresAt}`, secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const deliveryPublicPdfPath = (deliveryId: string, token: string) => `/api/logistics/deliveries/${deliveryId}/pdf-public/${token}`;
