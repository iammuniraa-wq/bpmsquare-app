"use client";

import {
  createContext, useContext, useState, useEffect, useCallback, useRef,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { ROUTES } from "@/lib/constants";
import { confirmLeave, setUnsavedGuard } from "@/lib/unsavedChanges";
import { makeRoom } from "@/lib/tabsRoom";

export type Tab = {
  href: string;   // unique key — one tab per URL
  title: string;
  icon: string;
  section: string; // small type label shown below title
};

type TabsCtx = {
  tabs: Tab[];
  activeHref: string;
  openTab: (href: string, title?: string, icon?: string) => void;
  closeTab: (href: string) => void;
  closeAllTabs: () => void;
  focusTab: (href: string) => void;
  updateTabTitle: (href: string, title: string) => void;
  limitWarning: boolean;
  clearLimitWarning: () => void;
  /** Title of the tab that was closed to make room for a new one, until dismissed. */
  roomMadeFor: string | null;
  clearRoomMade: () => void;
};

const Ctx = createContext<TabsCtx | null>(null);

const noopTabs: TabsCtx = {
  tabs: [], activeHref: "",
  openTab: () => {}, closeTab: () => {}, closeAllTabs: () => {},
  focusTab: () => {}, updateTabTitle: () => {},
  limitWarning: false, clearLimitWarning: () => {},
  roomMadeFor: null, clearRoomMade: () => {},
};

export function useTabs() {
  return useContext(Ctx) ?? noopTabs;
}

// ── Derive title + icon from pathname ────────────────────────────────────────

// Returns a short human-readable ID from the last URL segment (for detail tabs).
// UUIDs are truncated to 6 chars; ref-like strings (e.g. Q-2024-001) kept as-is.
function shortId(href: string): string {
  const seg = href.split("/").filter(Boolean).pop() ?? "";
  if (seg.length === 36 && seg.includes("-")) return seg.slice(0, 6).toUpperCase();
  return seg.length > 12 ? seg.slice(0, 10) + "…" : seg;
}

const LG_TASK_TITLE: Record<string, string> = { receive: "Receive", putaway: "Put away", pick: "Pick", pack: "Pack", count: "Count" };

function tabMeta(href: string): { title: string; icon: string; section: string } {
  const p = href.split("?")[0];
  if (p === ROUTES.dashboard)           return { title: "Dashboard",           icon: "◈", section: "Home" };
  if (p === ROUTES.pipeline)            return { title: "Pipeline",            icon: "▦", section: "Sales" };
  if (p === ROUTES.leads)               return { title: "Leads",               icon: "◎", section: "Marketing" };
  if (p === ROUTES.accounts)            return { title: "Accounts",            icon: "▣", section: "Workspace" };
  if (p.startsWith("/accounts/new"))    return { title: "New Account",         icon: "▣", section: "Accounts" };
  if (p.startsWith("/accounts/"))       return { title: shortId(p),            icon: "▣", section: "Account" };
  if (p === ROUTES.contacts)            return { title: "Contacts",            icon: "◉", section: "Workspace" };
  if (p.startsWith("/contacts/new"))    return { title: "New Contact",         icon: "◉", section: "Contacts" };
  if (p.startsWith("/contacts/"))       return { title: shortId(p),            icon: "◉", section: "Contact" };
  if (p === ROUTES.assets)              return { title: "Assets",              icon: "◧", section: "Records" };
  if (p === ROUTES.suppliers)           return { title: "Suppliers",           icon: "◫", section: "Records" };
  if (p.startsWith("/suppliers/new"))   return { title: "New Supplier",        icon: "◫", section: "Suppliers" };
  if (p.startsWith("/suppliers/"))      return { title: shortId(p),            icon: "◫", section: "Supplier" };
  if (p.startsWith("/assets/new"))      return { title: "New Asset",           icon: "◧", section: "Assets" };
  if (p.startsWith("/assets/"))         return { title: shortId(p),            icon: "◧", section: "Asset" };
  if (p === ROUTES.quotations)          return { title: "Quotations",          icon: "₹", section: "Sales" };
  if (p.startsWith("/quotations/new"))  return { title: "New Quote",           icon: "₹", section: "Quotations" };
  if (p.startsWith("/quotations/"))     return { title: shortId(p),            icon: "₹", section: "Quotation" };
  if (p === ROUTES.cases)               return { title: "Cases",               icon: "◉", section: "Service" };
  if (p.startsWith("/cases/"))          return { title: shortId(p),            icon: "◉", section: "Case" };
  if (p === ROUTES.amc)                 return { title: "AMC contracts",       icon: "◫", section: "Service" };
  if (p === ROUTES.workOrders)          return { title: "Work orders",         icon: "▤", section: "Field" };
  if (p.startsWith("/work-orders/"))    return { title: shortId(p),            icon: "▤", section: "Work Order" };
  if (p === ROUTES.dispatch)            return { title: "Dispatch",            icon: "◐", section: "Field" };
  if (p === ROUTES.invoices)            return { title: "Invoices",            icon: "⊟", section: "Records" };
  if (p === ROUTES.technicians)         return { title: "Technicians",         icon: "◑", section: "Field" };
  if (p.startsWith("/technicians/"))    return { title: shortId(p),            icon: "◑", section: "Technician" };
  // Records / Sales / Marketing detail routes -- these fell back to the raw
  // UUID or last path segment (the same gap the WFM routes had). Specific
  // paths first so e.g. a template beats the generic standard-quote case.
  if (p === ROUTES.inventory)                      return { title: "Inventory",       icon: "◫", section: "Records" };
  if (p.startsWith("/inventory/"))                 return { title: shortId(p),        icon: "◫", section: "Item" };
  if (p === ROUTES.purchaseOrders)                 return { title: "Purchase Orders", icon: "▤", section: "Records" };
  if (p.startsWith("/purchase-orders/"))           return { title: shortId(p),        icon: "▤", section: "Purchase Order" };
  if (p.startsWith("/invoices/"))                  return { title: shortId(p),        icon: "⊟", section: "Invoice" };
  if (p === "/standard-quotes/templates")          return { title: "Quote Templates", icon: "₹", section: "Sales" };
  if (p.startsWith("/standard-quotes/templates/")) return { title: "Template",        icon: "₹", section: "Template" };
  if (p === ROUTES.standardQuotes)                 return { title: "Standard Quotes", icon: "₹", section: "Sales" };
  if (p.startsWith("/standard-quotes/"))           return { title: shortId(p),        icon: "₹", section: "Standard Quote" };
  if (p === "/marketing/segments")                 return { title: "Segments",        icon: "◎", section: "Marketing" };
  if (p.startsWith("/marketing/segments/"))        return { title: shortId(p),        icon: "◎", section: "Segment" };
  if (p === ROUTES.marketing)                      return { title: "Marketing",       icon: "◎", section: "Marketing" };
  if (p === ROUTES.marketingIntelligence)          return { title: "Intelligence",    icon: "◎", section: "Intelligence" };
  if (p === ROUTES.marketingEmail)                 return { title: "Email",           icon: "◎", section: "Marketing" };
  if (p === ROUTES.marketingNew)                   return { title: "New email",       icon: "◎", section: "Marketing" };
  if (p.startsWith("/marketing/"))                 return { title: shortId(p),        icon: "◎", section: "Campaign" };
  if (p === ROUTES.wfmMe)               return { title: "My Workforce",        icon: "◔", section: "Workforce" };
  if (p === ROUTES.wfmLiveBoard)        return { title: "Live Board",          icon: "◔", section: "Workforce" };
  if (p === ROUTES.wfmEmployees)        return { title: "Workforce employees",         icon: "◔", section: "Workforce" };
  if (p.startsWith("/wfm/employees/"))  return { title: "Employee",            icon: "◔", section: "Employee" };
  if (p === ROUTES.wfmCorrections)      return { title: "Corrections",         icon: "◔", section: "Workforce" };
  if (p === ROUTES.wfmRoster)           return { title: "Roster",              icon: "◔", section: "Workforce" };
  if (p === ROUTES.wfmLeave)            return { title: "Leave & Holidays",    icon: "◔", section: "Workforce" };
  if (p === ROUTES.wfmSummary)          return { title: "Monthly Summary",     icon: "◔", section: "Workforce" };
  // Record pages swap the short id for their ref through <TabTitle>.
  if (p === ROUTES.logistics)                             return { title: "Logistics",        icon: "▥", section: "Logistics" };
  if (p === ROUTES.logisticsStock)                        return { title: "Stock",            icon: "▨", section: "Logistics" };
  if (p === ROUTES.logisticsJournalNew)                   return { title: "New adjustment",   icon: "▨", section: "Stock" };
  if (p.startsWith(`${ROUTES.logisticsStock}/adjustments/`)) return { title: shortId(p),     icon: "▨", section: "Adjustment" };
  if (p === ROUTES.logisticsReceipts)                     return { title: "Receipts",         icon: "↓", section: "Logistics" };
  if (p === ROUTES.logisticsReceiptNew)                   return { title: "New receipt",      icon: "↓", section: "Receipts" };
  if (p.startsWith(`${ROUTES.logisticsReceipts}/`))       return { title: shortId(p),         icon: "↓", section: "Receipt" };
  if (p === ROUTES.logisticsDeliveries)                   return { title: "Deliveries",       icon: "↑", section: "Logistics" };
  if (p === ROUTES.logisticsDeliveryNew)                  return { title: "New delivery",     icon: "↑", section: "Deliveries" };
  if (p.startsWith(`${ROUTES.logisticsDeliveries}/`))     return { title: shortId(p),         icon: "↑", section: "Delivery" };
  if (p === ROUTES.logisticsTransfers)                    return { title: "Transfers",        icon: "⇄", section: "Logistics" };
  if (p === ROUTES.logisticsTransferNew)                  return { title: "New transfer",     icon: "⇄", section: "Transfers" };
  if (p.startsWith(`${ROUTES.logisticsTransfers}/`))      return { title: shortId(p),         icon: "⇄", section: "Transfer" };
  if (p === ROUTES.logisticsCounts)                       return { title: "Counts",           icon: "✓", section: "Logistics" };
  if (p === ROUTES.logisticsCountNew)                     return { title: "New count",        icon: "✓", section: "Counts" };
  if (p.startsWith(`${ROUTES.logisticsCounts}/`))         return { title: shortId(p),         icon: "✓", section: "Count" };
  if (p === ROUTES.logisticsMobile)                       return { title: "Warehouse tasks",  icon: "▥", section: "Logistics" };
  if (p.startsWith(`${ROUTES.logisticsMobile}/`))         return { title: LG_TASK_TITLE[p.split("/").pop() ?? ""] ?? "Warehouse task", icon: "▥", section: "Warehouse tasks" };
  if (p.startsWith(ROUTES.settings))   return { title: "Settings",            icon: "◈", section: "Config" };
  if (p === ROUTES.reports)             return { title: "Analytics",           icon: "◧", section: "Records" };
  if (p.startsWith(ROUTES.admin))       return { title: "Admin",               icon: "◈", section: "System" };
  if (p === ROUTES.dataWorkbench)       return { title: "Data Workbench",      icon: "⇅", section: "Admin" };
  if (p === ROUTES.migration || p.startsWith(`${ROUTES.migration}/`)) return { title: "Migration", icon: "⇉", section: "Admin" };
  return { title: p.split("/").filter(Boolean).pop() ?? "Page", icon: "◫", section: "" };
}

const MAX_TABS = 20;
const STORAGE_KEY = "vvcrm_tabs";

function load(): Tab[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}
function save(tabs: Tab[]) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(tabs)); } catch { /* noop */ }
}

// ── Provider ─────────────────────────────────────────────────────────────────

export function TabsProvider({ children, trackTabs = true }: { children: React.ReactNode; trackTabs?: boolean }) {
  const pathname = usePathname();
  const router   = useRouter();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [limitWarning, setLimitWarning] = useState(false);
  const [roomMadeFor, setRoomMadeFor] = useState<string | null>(null);
  const tabsRef = useRef<Tab[]>([]);
  const initRef = useRef(false);
  const lastValidHref = useRef<string>("");

  // Load from localStorage on first mount
  useEffect(() => {
    if (!trackTabs || initRef.current) return;
    initRef.current = true;
    const stored = load();
    tabsRef.current = stored.length ? stored : [];
    setTabs(tabsRef.current);
  }, [trackTabs]);

  // Auto-register every page visit as a tab. Mobile never renders TabBar (no
  // strip, no "close a tab" UI at all -- see MobileTopBar), so trackTabs is
  // false there: without it, a phone that had accumulated MAX_TABS distinct
  // routes over time (tabs persist in localStorage indefinitely) would hit
  // the cap below and have router.replace() silently bounce every NEW page
  // back to whatever the last one was -- exactly "opens, then falls back",
  // with no toast or way to close a tab to explain why, since that UI only
  // exists on desktop.
  useEffect(() => {
    if (!trackTabs || !pathname) return;
    setTabs((prev) => {
      const exists = prev.find((t) => t.href === pathname);
      if (exists) {
        lastValidHref.current = pathname;
        return prev;
      }
      let base = prev;
      if (prev.length >= MAX_TABS) {
        const room = makeRoom(prev, pathname, MAX_TABS, ROUTES.dashboard);
        if (!room.closed) {
          setLimitWarning(true);
          // Every tab is protected: go back to the last valid tab, the user must close one first.
          const fallback = lastValidHref.current || (prev[prev.length - 1]?.href ?? ROUTES.dashboard);
          router.replace(fallback);
          return prev;
        }
        base = room.tabs;
        setRoomMadeFor(room.closed.title);
      }
      const meta = tabMeta(pathname);
      const next = [...base, { href: pathname, ...meta }];
      tabsRef.current = next;
      save(next);
      lastValidHref.current = pathname;
      return next;
    });
  }, [pathname, router, trackTabs]);

  // Prefetch all open tab routes so switching is instant
  useEffect(() => {
    tabs.forEach((t) => {
      if (t.href !== pathname) router.prefetch(t.href);
    });
  }, [tabs, pathname, router]);

  const openTab = useCallback((href: string, title?: string, icon?: string) => {
    const meta = tabMeta(href);
    setTabs((prev) => {
      const exists = prev.find((t) => t.href === href);
      if (exists) { router.push(href); return prev; }
      let base = prev;
      if (prev.length >= MAX_TABS) {
        const room = makeRoom(prev, pathname, MAX_TABS, ROUTES.dashboard);
        if (!room.closed) {
          setLimitWarning(true);
          return prev;
        }
        base = room.tabs;
        setRoomMadeFor(room.closed.title);
      }
      const tab: Tab = { href, title: title ?? meta.title, icon: icon ?? meta.icon, section: meta.section };
      const next = [...base, tab];
      tabsRef.current = next;
      save(next);
      router.push(href);
      return next;
    });
  }, [router]);

  const clearLimitWarning = useCallback(() => setLimitWarning(false), []);
  const clearRoomMade = useCallback(() => setRoomMadeFor(null), []);

  const closeTab = useCallback((href: string) => {
    // Closing the tab you are on leaves the page: a dirty editor gets to
    // object first (src/lib/unsavedChanges.tsx). Other tabs close freely.
    if (href === pathname) {
      void confirmLeave().then((ok) => { if (ok) { setUnsavedGuard(null); closeTabNow(href); } });
      return;
    }
    closeTabNow(href);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, router]);

  function closeTabNow(href: string) {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.href === href);
      if (idx === -1) return prev;
      const next = prev.filter((t) => t.href !== href);
      tabsRef.current = next;
      save(next);
      if (href === pathname) {
        const target = next[idx] ?? next[idx - 1];
        if (target) router.push(target.href);
        else router.push(ROUTES.dashboard);
      }
      return next;
    });
  }

  const closeAllTabs = useCallback(() => {
    tabsRef.current = [];
    save([]);
    setTabs([]);
    setLimitWarning(false);
    router.push(ROUTES.dashboard);
  }, [router]);

  const updateTabTitle = useCallback((href: string, title: string) => {
    setTabs((prev) => {
      const next = prev.map((t) => t.href === href ? { ...t, title } : t);
      save(next);
      return next;
    });
  }, []);

  const focusTab = useCallback((href: string) => {
    if (href === pathname) return;
    void confirmLeave().then((ok) => { if (ok) { setUnsavedGuard(null); router.push(href); } });
  }, [router, pathname]);

  return (
    <Ctx.Provider value={{ tabs, activeHref: pathname, openTab, closeTab, closeAllTabs, focusTab, updateTabTitle, limitWarning, clearLimitWarning, roomMadeFor, clearRoomMade }}>
      {children}
    </Ctx.Provider>
  );
}
