"use client";

import { FeedbackButton } from "@/components/feedback-button";
import { SubmitButton } from "@/components/submit-button";
import { ThemeToggle } from "@/components/theme-toggle";
import Link from "@/components/nav-link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AddJobSheet } from "@/components/add-job-sheet";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { logoutAction } from "@/app/auth-actions";
import { BusyGuard } from "@/components/busy-screen";
import { BrandMark, Wordmark } from "@/components/brand-mark";
import { btnSignal, input } from "@/components/ui";
import { ADMIN, APP, CHOOSE, inAdmin as isAdminPath, inMe, ME } from "@/lib/workspaces";

const ICONS: Record<string, string> = {
  today: "M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z",
  pipeline: "M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v6h-4z",
  jobs: "M3 8h18v12H3zM8 8V5h8v3M3 13h18",
  companies: "M4 21V5l8-2v18M12 9l8 2v10M8 9h1M8 13h1M8 17h1M16 15h1M16 18h1",
  decks: "M3 4h18v12H3zM12 16v4M8 20h8M7 12l3-3 2 2 4-4",
  switch: "M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7",
  profile: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21v-1a6 6 0 016-6h4a6 6 0 016 6v1",
  settings: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4",
  accounts: "M16 20v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM21 20v-1a4 4 0 00-3-3.9M16 4.1a3.5 3.5 0 010 6.8",
  waitlist: "M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  credits: "M12 3v18M16.5 7.5c-.6-1-1.8-1.5-4.5-1.5-2.5 0-4 1-4 2.8 0 4.2 9 1.8 9 6.2 0 1.8-1.5 3-4.5 3-2.7 0-4-.8-4.8-2",
  feedback: "M21 12a8 8 0 01-11.6 7.1L3 21l1.9-5.4A8 8 0 1121 12z",
  analytics: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  config: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z",
  add: "M12 5v14M5 12h14",
  search: "M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3",
  out: "M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9",
};

function Icon({ name, className = "h-[18px] w-[18px]" }: { name: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

type Item = { href: string; label: string; icon: string; exact?: boolean; badge?: number };

/**
 * The signed-in app frame: a flat full-height sidebar (brand, the owner's workspace switcher, section links, the account
 * card), a top bar with search, and the page content. Each area shows only its own links:
 *  - My Workspace (/me): the owner's jobs and pitching (companies, decks).
 *  - Public Workspace (/app): members' job board, pipeline, profile, usage, settings.
 *  - Public Workspace admin (/app/admin): accounts and the public features.
 * Members never see a link to My Workspace; the switcher exists only in the owner's Google session.
 */
export function AppShell({ children, admin = false, owner = false, name, email, locked = false, feedbackNew = 0, importCost = 0 }: { children: ReactNode; admin?: boolean; owner?: boolean; name: string; email: string; locked?: boolean; feedbackNew?: number; importCost?: number }) {
  const path = usePathname();
  // Highlight the clicked item at once; the page itself follows when the server responds.
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => setPending(null), [path]);
  // "Add job" opens a right-hand sheet; ?add=1 (old /add links, failed imports) opens it too.
  const router = useRouter();
  const params = useSearchParams();
  const [addOpen, setAddOpen] = useState(false);
  const addParam = params.get("add") === "1";
  const addError = addParam ? params.get("error") : null;
  useEffect(() => setAddOpen(addParam), [addParam, path]);
  const closeAdd = () => {
    setAddOpen(false);
    if (addParam) router.replace(path);
  };
  // Collapsible sidebar: the user's choice is remembered, but opening a job in detail folds it away to give the page room.
  const [collapsed, setCollapsed] = useState(false);
  const inDetail = /\/decks\/[^/]+/.test(path);
  useEffect(() => {
    if (inDetail) setCollapsed(true);
    else setCollapsed(localStorage.getItem("opp_sidebar") === "collapsed");
  }, [inDetail]);
  const toggleSidebar = () => {
    const next = !collapsed;
    setCollapsed(next);
    if (!inDetail) localStorage.setItem("opp_sidebar", next ? "collapsed" : "open");
  };
  // Which area this page belongs to. Members are always in the Public Workspace; administrators in its admin area unless
  // the owner is in My Workspace or on the chooser.
  const area: "me" | "app" | "admin" | "choose" = owner && inMe(path) ? "me" : admin && isAdminPath(path) ? "admin" : owner && path === CHOOSE ? "choose" : admin ? (owner ? "choose" : "admin") : "app";
  const base = area === "me" ? ME : APP;
  const showJobs = area === "me" || area === "app";
  const adminMode = area === "admin" || area === "choose";

  const meItems: Item[] = [
    { href: ME, label: "Dashboard", icon: "today", exact: true },
    { href: `${ME}/pipeline`, label: "Pipeline", icon: "pipeline" },
    { href: `${ME}/jobs`, label: "Jobs", icon: "jobs" },
    { href: `${ME}/companies`, label: "Companies", icon: "companies" },
    { href: `${ME}/decks`, label: "Pitch decks", icon: "decks" },
    { href: `${ME}/usage`, label: "AI usage", icon: "credits" },
    { href: `${ME}/profile`, label: "Profile and offer", icon: "profile" },
    { href: `${ME}/settings`, label: "Settings", icon: "settings" },
  ];
  const appItems: Item[] = [
    { href: APP, label: "Dashboard", icon: "today", exact: true },
    { href: `${APP}/pipeline`, label: "Pipeline", icon: "pipeline" },
    { href: `${APP}/jobs`, label: "Jobs", icon: "jobs" },
    { href: `${APP}/profile`, label: "Profile", icon: "profile" },
    { href: `${APP}/usage`, label: "Usage", icon: "credits" },
    { href: `${APP}/settings`, label: "Settings", icon: "settings" },
  ];
  const adminItems: Item[] = [
    { href: ADMIN, label: "Accounts", icon: "accounts", exact: true },
    { href: `${ADMIN}/waitlist`, label: "Waitlist", icon: "waitlist" },
    { href: `${ADMIN}/credits`, label: "Credits", icon: "credits" },
    { href: `${ADMIN}/feedback`, label: "Feedback", icon: "feedback", badge: feedbackNew },
    { href: `${ADMIN}/analytics`, label: "Analytics", icon: "analytics" },
    { href: `${ADMIN}/config`, label: "Configuration", icon: "config" },
  ];
  // Until first-login setup is finished the account has no menu: only the onboarding page is open.
  const items = locked || area === "choose" ? [] : area === "me" ? meItems : area === "admin" ? adminItems : appItems;
  const home = locked ? "/onboarding" : area === "me" ? ME : area === "admin" ? ADMIN : area === "choose" ? CHOOSE : APP;
  const areaLabel = area === "me" ? "My Workspace" : area === "admin" ? "Public Workspace · admin" : area === "choose" ? "Choose a workspace" : "Workspace";
  const on = (i: Item) => (pending ? i.href === pending : i.exact ? path === i.href : path === i.href || path.startsWith(`${i.href}/`));
  const initials =
    (name || email)
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "?";
  const switcher = [
    { href: ME, label: "My Workspace", on: area === "me" },
    { href: ADMIN, label: "Public", on: area === "admin" },
  ];

  return (
    <div className="flex min-h-screen">
      <BusyGuard />
      <aside data-app-shell className={`sticky top-0 hidden h-screen shrink-0 flex-col overflow-y-auto overflow-x-hidden border-r border-rule bg-white p-4 transition-[width] duration-200 lg:flex ${collapsed ? "w-[72px]" : "w-64"}`}>
        <div className={`mb-5 flex items-center ${collapsed ? "flex-col gap-3" : "justify-between"}`}>
          <Link href={home} title="Home" className="inline-flex items-center gap-2 py-1.5 text-sm font-semibold text-ink">
            <BrandMark size={32} tile={false} />
            {!collapsed && <Wordmark tone="light" />}
          </Link>
          <button type="button" onClick={toggleSidebar} aria-expanded={!collapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="grid h-8 w-8 shrink-0 place-items-center rounded text-muted hover:bg-paper hover:text-ink">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`h-[18px] w-[18px] ${collapsed ? "rotate-180" : ""}`} aria-hidden>
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
        </div>

        {owner && !collapsed && (
          <div className="mb-5">
            <div className="mb-2 flex items-center justify-between px-2 text-xs font-medium uppercase tracking-wide text-mist">
              Workspace
              <Link href={CHOOSE} className="normal-case tracking-normal text-muted hover:text-ink">
                Chooser
              </Link>
            </div>
            <div role="group" aria-label="Switch workspace" className="grid grid-cols-2 gap-1 rounded-md bg-paper p-1 text-xs">
              {switcher.map((r) => (
                <Link
                  key={r.href}
                  href={r.href}
                  aria-current={r.on ? "page" : undefined}
                  className={`rounded px-2 py-2 text-center font-medium transition-colors ${r.on ? "bg-ink text-white" : "text-muted hover:bg-white hover:text-ink"}`}
                >
                  {r.label}
                </Link>
              ))}
            </div>
          </div>
        )}

        {locked && !collapsed && <p className="rounded-md bg-paper px-3 py-3 text-sm text-muted">Finish setting up your profile to unlock the dashboard, jobs, pipeline and settings.</p>}
        <nav aria-label="Main" className="flex flex-col gap-1 text-sm">
          {items.map((i) => (
            <Link
              key={i.href}
              onClick={() => setPending(i.href)}
              href={i.href}
              title={collapsed ? i.label : undefined}
              aria-label={collapsed ? i.label : i.badge ? `${i.label}, ${i.badge} new` : undefined}
              aria-current={on(i) ? "page" : undefined}
              className={`relative flex items-center gap-3 rounded-md px-3 py-2.5 font-medium transition-colors ${collapsed ? "justify-center" : ""} ${
                on(i) ? "bg-paper text-ink before:absolute before:-left-4 before:top-2 before:h-6 before:w-1 before:bg-ink" : "text-ink-4 hover:bg-paper hover:text-ink"
              }`}
            >
              <Icon name={i.icon} />
              {!collapsed && i.label}
              {!!i.badge && (collapsed ? <span aria-hidden className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-signal" /> : <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-signal px-1.5 text-xs font-semibold text-white">{i.badge > 99 ? "99+" : i.badge}</span>)}
            </Link>
          ))}
        </nav>

        <div className="mt-auto space-y-3 pt-6">
          {!locked && !adminMode && showJobs && (
            <button type="button" onClick={() => setAddOpen(true)} aria-haspopup="dialog" title="Add job" aria-label="Add job" className={`${btnSignal} w-full`}>
              <Icon name="add" className="h-4 w-4" /> {!collapsed && "Add job"}
            </button>
          )}
          <div className={`flex items-center border-t border-rule pt-4 ${collapsed ? "flex-col gap-2" : "gap-3"}`}>
            <span title={name || email} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-signal-dark text-sm font-semibold text-white">{initials}</span>
            <div className={`min-w-0 flex-1 leading-tight ${collapsed ? "hidden" : ""}`}>
              <div className="truncate text-sm font-medium">{name || email}</div>
              <div className="truncate text-xs text-muted">{owner ? "Owner" : admin ? "Administrator" : "Member"}</div>
            </div>
            <form action={logoutAction}>
              <SubmitButton title="Sign out" ariaLabel="Sign out" pending="…" className="grid h-8 w-8 place-items-center rounded text-muted hover:bg-paper hover:text-ink disabled:opacity-60">
                <Icon name="out" />
              </SubmitButton>
            </form>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header data-app-shell className="sticky top-0 z-30 flex flex-wrap items-center gap-3 border-b border-rule bg-white px-4 py-3 lg:px-8">
          {/* Small screens: brand and the same links as the sidebar, scrollable. */}
          <Link href={home} className="inline-flex items-center gap-2 py-1.5 text-sm font-semibold text-ink lg:hidden">
            <BrandMark size={26} tile={false} />
            <Wordmark tone="light" />
          </Link>
          {locked ? (
            <div className="hidden flex-1 px-2 text-sm text-muted sm:block">Account setup</div>
          ) : showJobs && !adminMode ? (
            <form action={`${base}/jobs`} role="search" className="relative hidden min-w-0 max-w-md flex-1 sm:block">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mist">
                <Icon name="search" className="h-4 w-4" />
              </span>
              <input name="q" placeholder="Search jobs by title or company" aria-label="Search jobs" className={`${input} !border-transparent !bg-paper pl-9`} />
            </form>
          ) : (
            <div className="hidden flex-1 px-2 text-sm text-muted sm:block">{areaLabel}</div>
          )}
          <div className="ml-auto flex items-center gap-3 text-sm">
            <FeedbackButton name={name} email={email} />
            <ThemeToggle />
            {owner && area !== "choose" && <span className={`hidden rounded-md px-2.5 py-1 text-xs font-medium md:inline ${area === "me" ? "bg-ink text-white" : "bg-amber-soft text-warn-ink"}`}>{area === "me" ? "My Workspace" : "Public Workspace"}</span>}
            <span className="hidden text-right leading-tight md:block">
              <span className="block text-sm font-medium">{name || email}</span>
              <span className="block text-xs text-muted">{email}</span>
            </span>
          </div>
          <nav aria-label="Sections" className={`w-full gap-1 overflow-x-auto text-sm lg:hidden ${locked ? "hidden" : "flex"}`}>
            {items.map((i) => (
              <Link key={i.href} href={i.href} onClick={() => setPending(i.href)} aria-current={on(i) ? "page" : undefined} className={`whitespace-nowrap rounded-md px-3 py-1.5 font-medium ${on(i) ? "bg-ink text-white" : "text-muted"}`}>
                {i.label}
              </Link>
            ))}
            {owner && (
              <Link href={area === "me" ? ADMIN : ME} className="whitespace-nowrap rounded-md px-3 py-1.5 font-medium text-signal-dark">
                {area === "me" ? "Public Workspace" : "My Workspace"}
              </Link>
            )}
          </nav>
        </header>
        <main data-app-shell className="w-full flex-1 px-4 pb-10 pt-6 lg:px-8">
          {children}
        </main>
        {showJobs && !locked && !adminMode && <AddJobSheet open={addOpen} onClose={closeAdd} error={addError} cost={importCost} />}
      </div>
    </div>
  );
}
