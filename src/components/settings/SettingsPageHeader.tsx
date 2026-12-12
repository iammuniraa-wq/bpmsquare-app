import PageHeader from "@/components/PageHeader";
import { HEADER_ACTIONS_ID } from "@/components/ui/headerActionsId";

/** Id of the right-hand slot in a settings page header (the same slot every PageHeader now carries). */
export const SETTINGS_ACTIONS_ID = HEADER_ACTIONS_ID;

/**
 * The header every settings page uses: title and subtitle on the left, the actions slot on the right
 * (Save is always top right). Server-safe; the slot is filled client-side.
 */
export default function SettingsPageHeader({ title, subtitle, info, icon }: { title: string; subtitle?: string; info?: React.ReactNode; icon?: React.ReactNode }) {
  return <PageHeader title={title} subtitle={subtitle} info={info} icon={icon} />;
}
