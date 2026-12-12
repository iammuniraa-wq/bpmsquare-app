/** Id of the right-hand slot in every page header. Kept in a plain module (no "use client") so server components
 *  such as PageHeader can read the value; anything that belongs top right is portalled in by HeaderActions. */
export const HEADER_ACTIONS_ID = "settings-header-actions";
