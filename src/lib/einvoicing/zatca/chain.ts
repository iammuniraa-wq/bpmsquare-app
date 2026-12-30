import { createPublicKey } from "node:crypto";
import { parseCsidCertificate } from "./cert";
import { loadPrivateKey } from "./csr";
import { FIRST_PREVIOUS_HASH } from "./hash";
import { signInvoice } from "./sign";
import { ChainConflict, type NewDocument, type UnitRow, type UnitSecrets, type ZatcaStore } from "./types";
import type { ZatcaSnapshot } from "./xml";

// The hash chain in Node (design 6): read the head, build and sign with counter+1 and the head's hash, then the database
// compare-and-append (einvoice_append_document) either takes it or says the head moved (40001) -- then rebuild and retry.
// Nothing is reserved before the append succeeds, so a crash leaves no gap.

export const APPEND_TRIES = 5;
export const REPORTING_DEADLINE_MS = 24 * 3600_000;

/**
 * The certificate documents are signed with: the production certificate when ZATCA issued it for the unit's own key,
 * else the compliance certificate. The Developer Portal answers the production-CSID call with one fixed test certificate
 * that is not ours (S0), so a sandbox unit signs with its compliance certificate; authentication still uses the
 * production CSID.
 */
export function signingCertificatePem(unit: Pick<UnitRow, "certificate_pem" | "compliance_cert_pem">, privateKeyPem: string): string {
  const own = createPublicKey(loadPrivateKey(privateKeyPem)).export({ type: "spki", format: "der" });
  for (const pem of [unit.certificate_pem, unit.compliance_cert_pem]) {
    if (pem && parseCsidCertificate(pem).publicKeyDer.equals(own)) return pem;
  }
  throw new Error("No certificate of this unit matches its key. Connect the unit again.");
}

/** Snapshot (without counter and previous hash) + head -> the signed document the chain appends. */
export function prepareDocument(
  base: Omit<ZatcaSnapshot, "icv" | "previousHash">,
  unit: Pick<UnitRow, "certificate_pem" | "compliance_cert_pem">,
  secrets: Pick<UnitSecrets, "privateKeyPem">,
  head: { lastSeq: number; chainHash: string | null },
  signingTime: Date,
): NewDocument {
  if (!secrets.privateKeyPem) throw new Error("The unit has no key. Connect it again.");
  const snapshot: ZatcaSnapshot = { ...base, icv: head.lastSeq + 1, previousHash: head.chainHash ?? FIRST_PREVIOUS_HASH };
  const signed = signInvoice({ snapshot, privateKeyPem: secrets.privateKeyPem, certificate: signingCertificatePem(unit, secrets.privateKeyPem), signingTime });
  const flow = snapshot.path === "standard" ? "clearance" : "reporting";
  return {
    uuid: snapshot.uuid,
    icv: snapshot.icv,
    pih: snapshot.previousHash,
    invoice_hash: signed.invoiceHash,
    xml_signed: signed.xml,
    qr: signed.qr,
    snapshot,
    doc_type: snapshot.docType,
    flow,
    deadline_at: flow === "reporting" ? new Date(new Date(snapshot.issuedAt).getTime() + REPORTING_DEADLINE_MS).toISOString() : null,
  };
}

export class ChainBusy extends Error {}

/** Appends one document for the invoice, rebuilding on a moved head. Idempotent through the store (existing: true). */
export async function appendWithRetry(
  store: ZatcaStore,
  unit: UnitRow,
  invoiceId: string,
  build: (head: { lastSeq: number; chainHash: string | null }) => NewDocument,
  tries = APPEND_TRIES,
): Promise<{ id: string; icv: number; existing: boolean }> {
  for (let i = 0; i < tries; i++) {
    const head = await store.readHead(unit);
    const doc = build(head);
    try {
      return await store.append(unit, invoiceId, head.lastSeq, doc);
    } catch (e) {
      if (!(e instanceof ChainConflict)) throw e;
    }
  }
  throw new ChainBusy("Many invoices are being sent at once. Try again in a moment.");
}
