import { describe, expect, it } from "vitest";
import { ZATCA_ENV } from "./env";
import { UNVERIFIED_POINTS, ZATCA_UNVERIFIED } from "./unverified";

describe("UNVERIFIED register", () => {
  it("lists every open point with where it lives and what settles it", () => {
    for (const key of Object.keys(ZATCA_UNVERIFIED)) expect(UNVERIFIED_POINTS).toHaveProperty(key);
    for (const point of Object.values(UNVERIFIED_POINTS)) {
      expect(point.where).toMatch(/\.ts /);
      expect(point.by.length).toBeGreaterThan(5);
    }
  });

  it("environment base URLs and CSR template names (sandbox settled by S0; simulation and production UNVERIFIED until onboarding)", () => {
    expect(ZATCA_ENV.sandbox.baseUrl).toBe("https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal");
    expect(ZATCA_ENV.simulation.baseUrl).toBe("https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation");
    expect(ZATCA_ENV.production.baseUrl).toBe("https://gw-fatoora.zatca.gov.sa/e-invoicing/core");
    expect(ZATCA_ENV.production.csrTemplateName).toBe("ZATCA-Code-Signing");
    expect(ZATCA_ENV.simulation.csrTemplateName).toBe("PREZATCA-Code-Signing");
    expect(ZATCA_ENV.sandbox.isTest && ZATCA_ENV.simulation.isTest && !ZATCA_ENV.production.isTest).toBe(true);
  });
});
