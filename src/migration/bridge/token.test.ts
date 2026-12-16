import { describe, expect, it } from "vitest";
import { hashToken, newToken } from "./token";

describe("bridge token", () => {
  it("is mig_ plus 32 random bytes in base64url", () => {
    const t = newToken();
    expect(t).toMatch(/^mig_[A-Za-z0-9_-]{43}$/);
    expect(newToken()).not.toBe(t);
  });
  it("hashes to SHA-256 hex", () => {
    expect(hashToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
