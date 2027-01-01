"use client";

import Button from "@/components/ui/Button";
import { ROUTES } from "@/lib/constants";

/** A journal's entry is reversed from its journal, so the entry page links there. */
export default function EntryActions({ journalId, reversed }: { entryId: string; journalId: string | null; reversed: boolean }) {
  if (!journalId) return null;
  return <Button href={ROUTES.financeJournal(journalId)} data-guide="finance.entry.journal">{reversed ? "Open the journal" : "Open the journal to reverse"}</Button>;
}
