"use client";

import { createContext, useContext, type MouseEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";

// A link that sets the home's project filter. Inside the home (DrawingToSiteHomeClient) it switches the view in the browser at once and only
// rewrites the address, so a reload or a shared link still opens on that project; anywhere else (tests, a stray render) it is a plain link.

export const HomeFilter = createContext<((projectId: string | null) => void) | null>(null);

export function HomeFilterLink({ href, project, className, title, guide, ariaLabel, children }: {
  href: string; project: string | null; className?: string; title?: string; guide?: string; ariaLabel?: string; children: ReactNode;
}) {
  const select = useContext(HomeFilter);
  const router = useRouter();
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    const menu = e.currentTarget.closest("details");
    if (menu) menu.open = false;
    if (select) {
      select(project);
      window.history.pushState(null, "", href);
    } else {
      router.push(href, { scroll: false });
    }
  };
  return <a href={href} className={className} title={title} aria-label={ariaLabel} data-guide={guide} onClick={go}>{children}</a>;
}
