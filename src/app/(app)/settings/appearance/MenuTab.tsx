"use client";

import Button from "@/components/ui/Button";
import InfoTip from "@/components/ui/InfoTip";
import { Toggle } from "@/components/settings/generalShared";
import { SETTINGS_TIPS } from "@/lib/settingsTips";
import { moveNavItemUp, navState, toggleNavItem } from "@/lib/navVisibility";
import type { NavItem, TenantFeatures } from "@/lib/constants";
import { menuGroups, menuRows, siblingRun, type MenuRow } from "./appearanceLogic";
import s from "./appearance.module.css";

/**
 * Which sidebar items the workspace shows: one list, grouped under the sidebar's own section names, a switch per
 * row. A parent bundles its sub-items and switches them together. No pager, no per-row captions.
 */
export default function MenuTab({ hidden, order, features, accent, onChange, onOrder, onReset }: {
  hidden: string[];
  order: string[];
  features: Partial<TenantFeatures> | undefined;
  accent: string;
  onChange: (next: string[]) => void;
  onOrder: (next: string[]) => void;
  onReset: () => void;
}) {
  // Only the sub-items this workspace has count toward a parent's state.
  const flags = features as Record<string, boolean> | undefined;
  const hasChild = (ch: NavItem) => !ch.featureKey || flags?.[ch.featureKey] === true;
  const groups = menuGroups(menuRows(features), order);

  return (
    <div className={s.card}>
      <div className={s.menuBar}>
        <span className={s.name}>Sidebar items<InfoTip label="Sidebar items">{SETTINGS_TIPS.navigation}</InfoTip></span>
        <Button size="sm" onClick={onReset}>Reset to defaults</Button>
      </div>
      <div>
        {groups.map((grp) => (
          <div key={grp.group}>
            <div className={s.groupHead}>{grp.group}</div>
            {grp.items.map((item: MenuRow, idx) => {
              const run = siblingRun(grp.items, idx);
              const state = navState(hidden, item, hasChild);
              const on = state !== "off";
              return (
                <div key={`${item.indent ? "child" : "row"}:${item.href}`} className={`${s.menuRow} ${item.indent ? s.menuRowIndent : ""}`} data-off={!on}>
                  <span className={s.menuIcon} aria-hidden="true">{item.icon}</span>
                  <span className={s.menuName}>{item.label}{state === "mixed" && <span className={s.menuMixed}>Some hidden</span>}</span>
                  {run && run.at > 0 && (
                    <button type="button" className={s.moveUp} aria-label={`Move ${item.label} up`} onClick={() => onOrder(moveNavItemUp(order, run.hrefs, item.href))}>
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 10 8 5.5 12.5 10" /></svg>
                    </button>
                  )}
                  <Toggle on={on} label={item.label} accent={accent} onChange={() => onChange(toggleNavItem(hidden, item, hasChild))} />
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
