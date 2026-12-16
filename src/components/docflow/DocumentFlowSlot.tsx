import { Suspense } from "react";
import type { DocKind } from "@/lib/docflow/flow";
import DocumentFlowStrip from "./DocumentFlowStrip";
import { loadFlowColumns } from "./loadFlowColumns";

async function Flow({ kind, id }: { kind: DocKind; id: string }) {
  const columns = await loadFlowColumns(kind, id);
  if (!columns) return null;
  return <DocumentFlowStrip columns={columns} />;
}

/**
 * The document flow strip for one record, placed under the record header on every transaction object. Streams in on its
 * own (the page never waits for it), draws nothing when the record stands alone, and never breaks the page: any failure
 * reads as "no strip".
 */
export default function DocumentFlowSlot({ kind, id }: { kind: DocKind; id: string }) {
  return (
    <Suspense fallback={null}>
      <Flow kind={kind} id={id} />
    </Suspense>
  );
}
