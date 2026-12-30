// The three ZATCA environments. Nothing here is typed by a tenant: a unit row only stores which of the three it is on.

export const ZATCA_ENVIRONMENTS = ["sandbox", "simulation", "production"] as const;
export type ZatcaEnvironment = (typeof ZATCA_ENVIRONMENTS)[number];

export type ZatcaEnvironmentInfo = {
  /** Base URL of the Fatoora gateway for this environment; API paths are appended to it. */
  baseUrl: string;
  /** Value of the certificate template name extension (1.3.6.1.4.1.311.20.2) in the CSR. */
  csrTemplateName: string;
  /** Documents issued while a unit is on this environment are test documents, never real tax documents. */
  isTest: boolean;
};

// Sandbox: base URL from ZATCA's OpenAPI files, template name accepted live (S0 issued a compliance CSID for it).
// Simulation and production are still UNVERIFIED (third-party sources that agree with each other; the official PDFs show
// them only in screenshots) and are settled at the first Simulation onboarding. Change them here and nowhere else.
export const ZATCA_ENV: Record<ZatcaEnvironment, ZatcaEnvironmentInfo> = {
  sandbox: {
    baseUrl: "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal",
    csrTemplateName: "TSTZATCA-Code-Signing",
    isTest: true,
  },
  simulation: {
    baseUrl: "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation",
    csrTemplateName: "PREZATCA-Code-Signing",
    isTest: true,
  },
  production: {
    baseUrl: "https://gw-fatoora.zatca.gov.sa/e-invoicing/core",
    csrTemplateName: "ZATCA-Code-Signing",
    isTest: false,
  },
};

export function isZatcaEnvironment(v: unknown): v is ZatcaEnvironment {
  return typeof v === "string" && (ZATCA_ENVIRONMENTS as readonly string[]).includes(v);
}

export function zatcaEnv(env: ZatcaEnvironment): ZatcaEnvironmentInfo {
  const info = ZATCA_ENV[env];
  if (!info) throw new Error(`Unknown ZATCA environment: ${String(env)}`);
  return info;
}
