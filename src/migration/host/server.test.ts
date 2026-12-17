import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-server", () => ({}));
vi.mock("@/lib/encryption", () => ({ sealSecret: (t: string) => `sealed:${t}`, unsealSecret: (t: string) => t }));
vi.mock("@/lib/net/safeHost", () => ({}));
vi.mock("@/lib/cronSecret", () => ({}));
vi.mock("@/lib/changeLog", () => ({}));
vi.mock("./rows", () => ({}));

const { seal } = await import("./server");

afterEach(() => { vi.unstubAllEnvs(); });

describe("secrets and copied data", () => {
  it("are not stored at all while the server has no encryption key", () => {
    vi.stubEnv("FIELD_ENCRYPTION_KEY", "");
    expect(() => seal("books")).toThrow(/encryption key/);
    vi.stubEnv("FIELD_ENCRYPTION_KEY", "k");
    expect(seal("books")).toBe("sealed:books");
  });
});
