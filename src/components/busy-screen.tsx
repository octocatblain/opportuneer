"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/loading-overlay";

type Status = { busy: boolean; stage?: string | null; step?: number | null; total?: number | null };

/** Show the "taking longer than expected" options after this long. */
const SLOW_AFTER_S = 240;

/**
 * Full-screen loading screen for a long task. While it is up:
 *  - everything else on the page is inert (clicks and keyboard), including elements added later such as toasts;
 *  - focus moves into the dialog and returns to where it was when the screen closes;
 *  - the server is asked every 2 seconds which stage the task is at (real progress, shared by every tab);
 *  - after SLOW_AFTER_S a way out appears (keep waiting, reload, or close the screen), so a lost connection or a proxy
 *    timeout can never trap the user.
 * `onFree` fires when the server says nothing is running any more (used when the screen was opened by a reload or another tab).
 */
export function BusyScreen({ title, detail, onFree }: { title: string; detail?: string; onFree?: () => void }) {
  const [secs, setSecs] = useState(0);
  const [status, setStatus] = useState<Status>({ busy: true });
  const [dismissed, setDismissed] = useState(false);
  const [slowSeen, setSlowSeen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const seenBusy = useRef(false);
  const freed = useRef(onFree);
  freed.current = onFree;

  useEffect(() => {
    if (dismissed) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const mine = box.current?.parentElement ?? null;
    // Lock every other top-level element, now and when new ones appear (toasts, sheets, portals).
    const locked = new Map<Element, boolean>();
    const lock = (el: Element) => {
      if (el === mine || !(el instanceof HTMLElement) || locked.has(el) || el.tagName === "SCRIPT") return;
      locked.set(el, el.inert);
      el.inert = true;
    };
    Array.from(document.body.children).forEach(lock);
    const mo = new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => n instanceof Element && lock(n))));
    mo.observe(document.body, { childList: true });
    box.current?.focus();

    const tick = setInterval(() => setSecs((s) => s + 1), 1000);
    let stop = false;
    const poll = async () => {
      try {
        const r = await fetch("/api/busy", { cache: "no-store" });
        if (!r.ok || stop) return;
        const j = (await r.json()) as Status;
        setStatus(j);
        if (j.busy) seenBusy.current = true;
        else if (seenBusy.current) freed.current?.();
      } catch {
        /* offline: keep the screen, the slow-task options will appear */
      }
    };
    void poll();
    const pollId = setInterval(poll, 2000);
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);

    return () => {
      stop = true;
      mo.disconnect();
      locked.forEach((was, el) => ((el as HTMLElement).inert = was));
      clearInterval(tick);
      clearInterval(pollId);
      window.removeEventListener("beforeunload", warn);
      prevFocus?.isConnected && prevFocus.focus();
    };
  }, [dismissed]);

  useEffect(() => {
    if (secs >= SLOW_AFTER_S) setSlowSeen(true);
  }, [secs]);

  if (dismissed) return null;
  const slow = secs >= SLOW_AFTER_S;
  const elapsed = secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`;
  const pct = status.step && status.total ? Math.min(100, Math.round(((status.step - 1) / status.total) * 100)) : null;
  return createPortal(
    <div data-blocking className="fixed inset-0 z-[110] grid cursor-wait place-items-center bg-white/95 p-6 backdrop-blur-sm motion-safe:animate-[sheet-fade_.2s_ease-out]">
      <div ref={box} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="busy-title" aria-describedby="busy-detail" className="w-full max-w-md text-center outline-none">
        <Spinner className="mx-auto h-10 w-10 text-signal" />
        <h2 id="busy-title" className="mt-6 text-2xl font-semibold leading-tight text-ink">
          {title}
        </h2>
        <p id="busy-detail" className="mt-2 text-sm text-ink-4">
          {detail ?? "The app is locked until this finishes."} Please keep this tab open.
        </p>
        <div aria-live="polite" className="mt-6 min-h-[3.5rem]">
          {status.stage && (
            <>
              <p className="text-sm font-medium text-ink">
                {status.step && status.total ? `Step ${status.step} of ${status.total}: ` : ""}
                {status.stage}…
              </p>
              {pct !== null && (
                <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Progress" className="mx-auto mt-2 h-1.5 w-full overflow-hidden rounded-full bg-paper-2">
                  <div className="h-full rounded-full bg-signal transition-[width] duration-500" style={{ width: `${Math.max(pct, 8)}%` }} />
                </div>
              )}
            </>
          )}
        </div>
        <div className="mt-4 flex items-end justify-between border border-rule p-4 text-left">
          <span className="text-sm text-ink-4">Elapsed</span>
          <span className="text-5xl font-semibold leading-none tabular-nums text-ink">{elapsed}</span>
        </div>
        {(slow || slowSeen) && (
          <div role="alert" className="mt-4 rounded-md bg-amber-soft px-4 py-3 text-left text-sm text-warn-ink">
            <p className="font-medium">This is taking longer than expected.</p>
            <p className="mt-1">It may still finish: the server keeps working even if this page loses touch. You can wait, reload to check, or close this screen.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => window.location.reload()} className="rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-white">
                Reload page
              </button>
              <button type="button" onClick={() => setDismissed(true)} className="rounded-md border border-ink/20 px-3 py-1.5 text-xs font-semibold text-ink">
                Close this screen
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Mounted once in the app frame. If a generation is already running for this account (page reloaded, second tab, came
 * back to the tab), show the loading screen until it finishes, then refresh the page, instead of letting the user start another.
 */
export function BusyGuard() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const check = async () => {
      if (document.querySelector("[data-blocking]")) return; // a button on this page already shows its own screen
      try {
        const r = await fetch("/api/busy", { cache: "no-store" });
        if (r.ok) setBusy(((await r.json()) as Status).busy);
      } catch {
        /* ignore */
      }
    };
    void check();
    const onVisible = () => document.visibilityState === "visible" && void check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);
  if (!busy) return null;
  return (
    <BusyScreen
      title="Your drafts are still being prepared"
      detail="A generation you started is still running (in another tab, or before this page was reloaded)."
      onFree={() => {
        setBusy(false);
        router.refresh();
      }}
    />
  );
}
