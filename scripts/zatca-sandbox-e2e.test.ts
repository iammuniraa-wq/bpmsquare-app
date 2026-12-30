import { describe, expect, it } from "vitest";
import { runSandboxE2e } from "./zatca-sandbox-e2e";

// Talks to ZATCA's sandbox, so it runs only when asked: ZATCA_E2E=1 npx vitest run scripts/zatca-sandbox-e2e
describe.skipIf(process.env.ZATCA_E2E !== "1")("ZATCA sandbox end to end", () => {
  it("onboards, clears, reports, rejects and chains through our server code", async () => {
    const { steps, outDir } = await runSandboxE2e();
    process.stdout.write(`\nRaw outcomes: ${outDir}\n`);
    expect(steps.filter((s) => !s.pass && !s.observation).map((s) => `${s.name}: ${s.detail}`)).toEqual([]);
  }, 300_000);
});
