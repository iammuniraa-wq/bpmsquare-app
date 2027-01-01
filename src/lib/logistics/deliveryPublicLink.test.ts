import { afterEach, describe, expect, it, vi } from "vitest";
import { signDeliveryToken, verifyDeliveryToken } from "./deliveryPublicLink";

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("delivery note link", () => {
  it("opens only its own delivery, until it expires", () => {
    vi.stubEnv("QUOTE_PUBLIC_LINK_SECRET", "test-secret");
    const token = signDeliveryToken("a")!;
    expect(verifyDeliveryToken("a", token)).toBe(true);
    expect(verifyDeliveryToken("b", token)).toBe(false);
    expect(verifyDeliveryToken("a", `${Date.now() + 999999}.${token.split(".")[1]}`)).toBe(false);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 91 * 86400000);
    expect(verifyDeliveryToken("a", token)).toBe(false);
  });
  it("makes no link without the secret", () => {
    vi.stubEnv("QUOTE_PUBLIC_LINK_SECRET", "");
    expect(signDeliveryToken("a")).toBeNull();
    expect(verifyDeliveryToken("a", "1.x")).toBe(false);
  });
});
