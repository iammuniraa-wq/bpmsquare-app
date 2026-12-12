"use client";

import { useRef } from "react";
import Button from "./Button";
import { HeaderActions } from "./HeaderActions";

/**
 * Cancel and Save of every create/edit form. They render in the page header, top right, never in a bar at the
 * bottom (owner decision 2026-12-12). The component stays where it always was in the form, so it can find its
 * enclosing <form>: the header button submits it with requestSubmit(), and a hidden submit button left in place
 * keeps Enter-to-submit working. Cancel is a link (`cancelHref`) or a handler (`onCancel`). `left` takes a
 * validation summary or a status, shown just before the buttons.
 */
export default function FormFooter({
  onCancel, cancelHref, saving = false, saveLabel = "Save", disabled = false, left, dirty,
}: {
  onCancel?: () => void;
  cancelHref?: string;
  saving?: boolean;
  saveLabel?: string;
  disabled?: boolean;
  left?: React.ReactNode;
  /** When the form knows it has edits, "Unsaved changes" shows beside Save. */
  dirty?: boolean;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const hidden = useRef<HTMLButtonElement>(null);
  const submit = () => {
    const form = anchor.current?.closest("form");
    if (form) form.requestSubmit(hidden.current ?? undefined);
  };
  return (
    <>
      <span ref={anchor} hidden />
      <button ref={hidden} type="submit" tabIndex={-1} aria-hidden="true" className="bpm-sr-only" disabled={saving || disabled} />
      <HeaderActions>
        {left && <div className="bpm-header-left">{left}</div>}
        {!left && dirty && !saving && <span role="status" aria-live="polite" className="bpm-save-status" data-dirty="true">Unsaved changes</span>}
        {cancelHref ? (
          <Button href={cancelHref} variant="quiet" data-guide="form.cancel">Cancel</Button>
        ) : (
          <Button variant="quiet" onClick={onCancel} disabled={saving} data-guide="form.cancel">Cancel</Button>
        )}
        <Button type="button" variant="primary" onClick={submit} loading={saving} disabled={disabled} data-guide="form.save">
          {saving ? "Saving…" : saveLabel}
        </Button>
      </HeaderActions>
    </>
  );
}
