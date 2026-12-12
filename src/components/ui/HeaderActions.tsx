"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Button from "./Button";
import { HEADER_ACTIONS_ID } from "./headerActionsId";

/**
 * Renders its children into the page header's actions slot (top right, before the record menu).
 * A deeply nested client component can put Save there without lifting its state to the page.
 * Owner decision 2026-12-12: no prominent Save at the bottom of any screen.
 */
export function HeaderActions({ children }: { children: React.ReactNode }) {
  // undefined = not looked up yet; null = this page has no header slot, so the actions render in place rather than vanish.
  const [slot, setSlot] = useState<HTMLElement | null | undefined>(undefined);
  useEffect(() => { setSlot(document.getElementById(HEADER_ACTIONS_ID)); }, []);
  if (slot === undefined) return null;
  return slot ? createPortal(children, slot) : <div className="bpm-header-actions" data-inline="true">{children}</div>;
}

/** Warns before a reload or tab close while there are unsaved edits. */
export function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
}

/** The state line beside Save: "Saving…", "Saved", "Unsaved changes", or nothing. */
export function saveStatusText({ dirty, saving = false, saved = false }: { dirty: boolean; saving?: boolean; saved?: boolean }): string {
  return saving ? "Saving…" : saved && !dirty ? "✓ Saved" : dirty ? "Unsaved changes" : "";
}

/**
 * Save, top right: disabled until something changed, with the state beside it
 * ("Unsaved changes" / "Saving…" / "Saved" / the server's error). One per page.
 */
export function HeaderSave({
  dirty, saving = false, saved = false, error = "", onSave, label = "Save", cancel,
}: {
  dirty: boolean;
  saving?: boolean;
  saved?: boolean;
  error?: string;
  onSave: () => void;
  label?: string;
  /** A quiet Cancel before Save (a link or a handler). */
  cancel?: { href?: string; onClick?: () => void; label?: string };
}) {
  useUnsavedWarning(dirty);
  const status = error ? null : saveStatusText({ dirty, saving, saved });
  return (
    <HeaderActions>
      <span role="status" aria-live="polite" className="bpm-save-status" data-dirty={dirty && !saving ? "true" : undefined}>
        {status}
      </span>
      {error && <span role="alert" className="bpm-save-error">{error}</span>}
      {cancel && (cancel.href
        ? <Button href={cancel.href} variant="quiet" data-guide="form.cancel">{cancel.label ?? "Cancel"}</Button>
        : <Button variant="quiet" onClick={cancel.onClick} disabled={saving} data-guide="form.cancel">{cancel.label ?? "Cancel"}</Button>)}
      <Button variant="primary" onClick={onSave} disabled={!dirty} loading={saving} data-guide="form.save">
        {label}
      </Button>
    </HeaderActions>
  );
}

/** For a page whose choices apply the moment they are made: no Save to press, but the header still says what happened. */
export function HeaderInstantStatus({ saved, saving = false }: { saved: boolean; saving?: boolean }) {
  return (
    <HeaderActions>
      <span role="status" aria-live="polite" className="bpm-save-status">
        {saving ? "Applying…" : saved ? "✓ Saved" : "Changes apply as you make them"}
      </span>
    </HeaderActions>
  );
}
