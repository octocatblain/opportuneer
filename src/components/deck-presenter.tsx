"use client";

import Link from "@/components/nav-link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DECK_CSS, slideClass, slideInnerHtml, type DeckBrand, type DeckSlide } from "@/lib/pitch/deck-render";

/**
 * Presenter: one slide at a time, keyboard (arrows, space, Home/End, N for notes, F for full screen) and click navigation.
 * Speaker notes stay on this screen; full screen shows only the slide.
 */
export function DeckPresenter({ title, slides, brand, back }: { title: string; slides: DeckSlide[]; brand: DeckBrand; back: string }) {
  const [i, setI] = useState(0);
  const [notes, setNotes] = useState(true);
  const stage = useRef<HTMLDivElement>(null);
  const go = useCallback((n: number) => setI((cur) => Math.min(slides.length - 1, Math.max(0, typeof n === "number" ? n : cur))), [slides.length]);
  const full = () => {
    const el = stage.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key)) {
        e.preventDefault();
        setI((c) => Math.min(slides.length - 1, c + 1));
      } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key)) {
        e.preventDefault();
        setI((c) => Math.max(0, c - 1));
      } else if (e.key === "Home") setI(0);
      else if (e.key === "End") setI(slides.length - 1);
      else if (e.key.toLowerCase() === "n") setNotes((v) => !v);
      else if (e.key.toLowerCase() === "f") full();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [slides.length]);

  if (!slides.length) return <p className="text-sm text-muted">This deck has no slides yet.</p>;
  const s = slides[i];
  return (
    <div className="space-y-4">
      <style dangerouslySetInnerHTML={{ __html: `${DECK_CSS}\n.deck-stage:fullscreen{display:flex;align-items:center;justify-content:center;background:#000}.deck-stage:fullscreen .deck-slide{width:min(100vw,177.78vh)}` }} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link href={back} className="text-sm text-muted hover:text-ink">
            ← Back to editing
          </Link>
          <h1 className="page-title truncate">{title}</h1>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <button type="button" onClick={() => setNotes((v) => !v)} className="rounded-md border border-rule px-3 py-1.5 font-medium hover:bg-paper">
            {notes ? "Hide notes" : "Show notes"}
          </button>
          <button type="button" onClick={full} className="rounded-md bg-ink px-3 py-1.5 font-medium text-white">
            Full screen
          </button>
        </div>
      </div>
      <div className={`grid gap-4 ${notes ? "xl:grid-cols-[1fr_20rem]" : ""}`}>
        <div ref={stage} className="deck-stage">
          <button type="button" aria-label="Next slide" onClick={() => go(i + 1)} className="block w-full cursor-pointer overflow-hidden rounded-md text-left shadow-[var(--shadow-card)]">
            <div className={slideClass(s)} dangerouslySetInnerHTML={{ __html: slideInnerHtml(s, brand, i, slides.length) }} />
          </button>
        </div>
        {notes && (
          <aside className="rounded-md bg-white p-4 text-sm shadow-[var(--shadow-card)]">
            <div className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">Speaker notes · slide {i + 1}</div>
            <p className="whitespace-pre-wrap leading-relaxed text-ink-3">{s.notes || "No notes for this slide."}</p>
            {i + 1 < slides.length && (
              <p className="mt-4 border-t border-rule pt-3 text-xs text-muted">
                Next: <span className="font-medium text-ink">{slides[i + 1].title || "Untitled slide"}</span>
              </p>
            )}
          </aside>
        )}
      </div>
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => go(i - 1)} disabled={i === 0} className="rounded-md border border-rule px-3 py-1.5 text-sm font-medium disabled:opacity-40">
          ← Previous
        </button>
        <div className="flex flex-wrap justify-center gap-1" role="tablist" aria-label="Slides">
          {slides.map((x, n) => (
            <button key={x.id} type="button" role="tab" aria-selected={n === i} aria-label={`Slide ${n + 1}`} onClick={() => go(n)} className={`h-2.5 w-2.5 rounded-full ${n === i ? "bg-signal" : "bg-paper-3 hover:bg-ink-4"}`} />
          ))}
        </div>
        <button type="button" onClick={() => go(i + 1)} disabled={i === slides.length - 1} className="rounded-md border border-rule px-3 py-1.5 text-sm font-medium disabled:opacity-40">
          Next →
        </button>
      </div>
      <p className="text-center text-xs text-muted">Arrow keys or space to move · N notes · F full screen</p>
    </div>
  );
}
