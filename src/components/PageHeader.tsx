// Page-header convention: paddingLeft + accent left border. Pass `action` for a top-right CTA.
//
// The title/subtitle carry their look in `.bpm-page-header-title` /
// `.bpm-page-header-sub` (globals.css) rather than inline, because a theme has
// to be able to restyle them: Spectacular paints a navy band across the top of
// <main> and needs this text white and unbarred on it, and an inline style
// always beats a stylesheet rule. The class on the wrapper is also what that
// band's `main:has(.bpm-page-header)` selector looks for -- a page without
// this component deliberately gets no band.
import InfoTip from "@/components/ui/InfoTip";
import { HEADER_ACTIONS_ID } from "@/components/ui/headerActionsId";

export default function PageHeader({
  title,
  subtitle,
  action,
  badge,
  info,
  icon,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  /** Status chip(s) shown beside the title (record pages). Absent, the markup is exactly as before. */
  badge?: React.ReactNode;
  /** An explanation of the page, behind an "i" after the title (docs/design/ux-simplification.md §2a). */
  info?: React.ReactNode;
  /** An IconChip before the title (docs/design/colour-system.md). Absent, the markup is exactly as before. */
  icon?: React.ReactNode;
}) {
  return (
    <div
      className="bpm-page-header"
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        // wrap + gap is purely additive: on any page where title+action
        // already fit on one line (every existing caller, at normal widths)
        // this changes nothing -- it only kicks in once the combined
        // content is wider than the viewport, wrapping the action below
        // the title instead of forcing horizontal overflow.
        flexWrap: "wrap",
        gap: 10,
        marginBottom: 16,
      }}
    >
      <div style={{ minWidth: 0 }}>
        {badge || info || icon ? (
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {icon}
            <h1 className="bpm-page-header-title" style={{ margin: 0 }}>
              {title}
            </h1>
            {info && <InfoTip label={title}>{info}</InfoTip>}
            {badge}
          </div>
        ) : (
          <h1 className="bpm-page-header-title" style={{ margin: 0 }}>
            {title}
          </h1>
        )}
        {subtitle && <div className="bpm-page-header-sub">{subtitle}</div>}
      </div>
      {/* The decorative avatar that used to sit here hardcoded "VP" (a
          prototype-era Vikas Pioneers leftover, shown to every tenant) --
          removed rather than dynamized: it carried no information. */}
      {/* Top right: the slot carries Save / Cancel and its status (HeaderActions portals into it), then the page's own action. */}
      <div className="bpm-page-header-actions" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "flex-end" }}>
        <div id={HEADER_ACTIONS_ID} className="bpm-header-actions" />
        {action}
      </div>
    </div>
  );
}
