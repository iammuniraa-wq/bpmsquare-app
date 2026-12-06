/**
 * Precast Building Systems (PCBS) tenant extension. Everything PCBS-specific lives here: its estimate templates (hollow-core slabs
 * and precast elements by the BCC method), as data the standard estimator runs. Standard product code is untouched.
 */
import type { TenantExtension } from "@/extensions/types";
import { PCBS_ELEMENTS_STARTER } from "./estimator/elements";
import { PCBS_HOLLOW_CORE_STARTER } from "./estimator/hollowCore";

const pcbs: TenantExtension = {
  estimateStarters: () => [
    { ...PCBS_HOLLOW_CORE_STARTER, locked: true },
    { ...PCBS_ELEMENTS_STARTER, locked: true },
  ],
};

export default pcbs;
