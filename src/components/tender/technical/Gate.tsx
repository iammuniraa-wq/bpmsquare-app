import EmptyState from "@/components/ui/EmptyState";
import type { TechnicalWorkspace } from "@/lib/tender/technical/types";
import { BID_PENDING_LINE } from "@/lib/tender/technical/tips";
import type { BidStore } from "./useBidWorkspace";
import { ErrorLine } from "./kit";
import s from "./technical.module.css";

// What every bid tab shows before it has something to show: the pending line, loading, the load error, or "choose the kind of bid".

export type ReadyWorkspace = TechnicalWorkspace & { setup: NonNullable<TechnicalWorkspace["setup"]> };

export default function Gate({ store, pending, children }: { store: BidStore; pending: boolean; children: (w: ReadyWorkspace) => React.ReactNode }) {
  const w = store.data;
  if (pending || w?.pending) return <div className={s.tech}><div role="alert" data-guide="tender.bid.pending" className={`${s.banner} ${s.warn}`}>{BID_PENDING_LINE}</div></div>;
  if (!w) return <div className={s.tech}>{store.loadError ? <ErrorLine message={store.loadError} /> : <div className={s.sub} role="status">Loading the technical bid...</div>}</div>;
  if (!w.setup) return <div className={s.tech}><EmptyState title="The kind of bid has not been chosen" text="Choose it on the Overview tab." /></div>;
  return <>{children(w as ReadyWorkspace)}</>;
}
