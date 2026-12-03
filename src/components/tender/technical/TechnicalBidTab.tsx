"use client";

import { useEffect } from "react";
import { useUrlTab } from "@/components/ui/useUrlTab";
import { useCards } from "@/components/tender/useCards";
import type { BidStore } from "./useBidWorkspace";
import Gate from "./Gate";
import RequirementsView from "./RequirementsView";
import ScheduleView from "./ScheduleView";
import ReviewView from "./ReviewView";
import { technicalViews, type BidFocus, type TechnicalViewId } from "./view";
import { Segmented } from "./kit";
import s from "./technical.module.css";

// The Technical bid tab: Requirements, and for a complex bid also Schedule and resources and Internal review.

const VIEWS: readonly TechnicalViewId[] = ["requirements", "schedule", "review"];

export default function TechnicalBidTab({ opportunityId, store, pending = false, currentUserId, today, focus, layout }: {
  opportunityId: string;
  store: BidStore;
  pending?: boolean;
  currentUserId: string;
  today: string;
  focus?: (BidFocus & { n: number }) | null;
  layout?: "table" | "cards";
}) {
  const [view, setView] = useUrlTab(VIEWS, "view", focus?.view ?? "requirements");
  const cards = useCards(layout);
  useEffect(() => {
    if (focus?.view) setView(focus.view);
    // Only a new press moves the person.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);

  return (
    <Gate store={store} pending={pending}>
      {(w) => {
        const views = technicalViews(w.setup);
        const shown = views.some((v) => v.id === view) ? (view as TechnicalViewId) : "requirements";
        return (
          <div className={s.tech}>
            {views.length > 1 && <Segmented<TechnicalViewId> label="Technical bid" guide="tender.bid.view" items={views} value={shown} onChange={setView} />}
            {shown === "requirements" && <RequirementsView opportunityId={opportunityId} store={store} workspace={w} currentUserId={currentUserId} today={today} cards={cards} focus={focus} />}
            {shown === "schedule" && <ScheduleView opportunityId={opportunityId} store={store} workspace={w} cards={cards} />}
            {shown === "review" && <ReviewView opportunityId={opportunityId} store={store} workspace={w} />}
          </div>
        );
      }}
    </Gate>
  );
}
