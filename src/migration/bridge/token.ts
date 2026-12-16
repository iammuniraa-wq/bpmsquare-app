import { createHash, randomBytes } from "node:crypto";

/** A bridge token: 32 random bytes, base64url, prefix mig_. Shown once; only its hash is stored. */
export function newToken(): string {
  return `mig_${randomBytes(32).toString("base64url")}`;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
