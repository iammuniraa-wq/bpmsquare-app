"use client";

// The mechanism now lives in components/ui/HeaderActions (every page has the slot); these names stay for the settings screens.
import { HeaderActions, HeaderSave, HeaderInstantStatus } from "@/components/ui/HeaderActions";

/** Renders its children into the page header's actions slot. */
export const SettingsHeaderActions = HeaderActions;

/** Save, top right: disabled until something changed, with the state beside it. One per page. */
export function SettingsSave(props: { dirty: boolean; saving?: boolean; saved?: boolean; error?: string; onSave: () => void; label?: string }) {
  return <HeaderSave {...props} />;
}

/** For a page whose choices apply the moment they are made. */
export function SettingsInstantStatus(props: { saved: boolean; saving?: boolean }) {
  return <HeaderInstantStatus {...props} />;
}
