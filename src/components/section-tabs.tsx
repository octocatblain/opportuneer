"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

export type SectionItem = { id: string; label: string; badge?: string | number };

const Active = createContext<string | undefined>(undefined);

/**
 * Secondary left sidebar plus one panel at a time: only the section picked in the list is shown (the others stay mounted
 * but hidden, so unsaved edits survive a switch). The choice is kept in the URL hash, so a reload or a shared link opens
 * the same section. Below the lg breakpoint the list becomes a scrollable row of tabs above the panel.
 * Children that are not a <Panel> (e.g. a delete form) are always shown below the active panel.
 */
export function SectionTabs({ title, items, children }: { title: string; items: SectionItem[]; children: ReactNode }) {
  const first = items[0]?.id;
  const [picked, setPicked] = useState<string | undefined>(first);
  const fromHash = () => {
    const h = decodeURIComponent(window.location.hash.slice(1));
    if (h) setPicked(h);
  };
  useEffect(() => {
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  // Also on first paint and whenever the server sends fresh content (e.g. after generating: the redirect carries #doc-CV).
  useEffect(fromHash, [items]);
  // New drafts appeared (a generation finished): open the first of them.
  const seen = useRef(new Set(items.map((i) => i.id)));
  useEffect(() => {
    const fresh = items.filter((i) => !seen.current.has(i.id) && i.id.startsWith("doc-"));
    seen.current = new Set(items.map((i) => i.id));
    if (fresh.length) {
      setPicked(fresh[0].id);
      history.replaceState(null, "", `#${fresh[0].id}`);
    }
  }, [items]);
  // A section that no longer exists (e.g. drafts replaced) falls back to the first one.
  const active = items.some((i) => i.id === picked) ? picked : first;
  const pick = (id: string) => {
    setPicked(id);
    history.replaceState(null, "", `#${id}`);
  };
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
      <nav aria-label={title} className="lg:sticky lg:top-20 lg:w-56 lg:shrink-0">
        <div className="rounded-md bg-white p-2 shadow-[var(--shadow-card)]">
          <div className="hidden px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-mist lg:block">{title}</div>
          <ul role="tablist" aria-orientation="vertical" className="flex gap-1 overflow-x-auto text-sm lg:flex-col lg:gap-0.5 lg:overflow-visible">
            {items.map((i) => (
              <li key={i.id} className="shrink-0">
                <button
                  type="button"
                  role="tab"
                  aria-selected={active === i.id}
                  onClick={() => pick(i.id)}
                  className={`flex w-full items-center justify-between gap-3 whitespace-nowrap rounded-md px-3 py-2.5 text-left font-medium transition-colors ${active === i.id ? "bg-signal-soft text-signal-dark" : "text-ink-4 hover:bg-paper hover:text-ink"}`}
                >
                  <span className="truncate">{i.label}</span>
                  {i.badge !== undefined && <span className="shrink-0 rounded-full bg-paper px-2 py-0.5 text-xs tabular-nums text-ink-3">{i.badge}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </nav>
      <Active.Provider value={active}>
        <div className="min-w-0 flex-1 space-y-6">{children}</div>
      </Active.Provider>
    </div>
  );
}

/** One section's content; shown only while its entry is selected in the SectionTabs list. */
export function Panel({ id, children }: { id: string; children: ReactNode }) {
  const active = useContext(Active);
  return (
    <div role="tabpanel" hidden={active !== id}>
      {children}
    </div>
  );
}
