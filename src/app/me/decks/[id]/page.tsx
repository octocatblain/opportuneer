import type { Metadata } from "next";
import { Select } from "@/components/select";
import Link from "@/components/nav-link";
import { notFound } from "next/navigation";
import { deleteDeckAction, duplicateDeckAction, exportDeckAction, generateDeckAction, slideOpAction, updateDeckAction, updateSlideAction } from "@/app/pitch-actions";
import { DeckStyles, SlidePreview } from "@/components/slide-preview";
import { SubmitButton } from "@/components/submit-button";
import { btn, btnGhost, btnSignal, Card, Chip, CostTag, Flash, input } from "@/components/ui";
import { getUser, requireOwner } from "@/lib/auth";
import { actionCosts } from "@/lib/credits";
import { db } from "@/lib/db";
import { LAYOUT_HINT, LAYOUT_LABEL, LAYOUTS } from "@/lib/pitch/deck-render";
import { deckBrand, DECK_STATUS_LABEL, DECK_STATUSES, getDeck } from "@/lib/pitch/decks";
import { ME } from "@/lib/workspaces";


export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const u = await getUser();
  const d = u ? await db.pitchDeck.findFirst({ where: { id, userId: u.id }, select: { title: true } }) : null;
  return { title: d ? `Deck: ${d.title}` : "Not found" };
}

const small = "rounded-md border border-rule px-2.5 py-1 text-xs font-medium transition-colors hover:bg-paper-2 disabled:opacity-40";

/**
 * My Workspace: the deck editor. Left: the slide list. Right: deck details and actions, then every slide as a live preview
 * (the same renderer as the presenter and the PDF) next to its edit form.
 */
export default async function DeckEditor({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const user = await requireOwner();
  const { id } = await params;
  const sp = await searchParams;
  const deck = await getDeck(user.id, id);
  if (!deck) notFound();
  const [brand, costs, companies] = await Promise.all([
    deckBrand(user.id, deck.company?.name ?? null),
    actionCosts(user.id),
    db.company.findMany({ where: { userId: user.id }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 300 }),
  ]);
  const slides = deck.slides;
  const base = `${ME}/decks/${deck.id}`;

  return (
    <div className="space-y-4">
      <DeckStyles />
      <Flash ok={sp.ok} error={sp.error} />
      <Link href={`${ME}/decks`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        ← All decks
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="page-title">{deck.title}</h1>
            <Chip tone={deck.status === "READY" ? "mint" : deck.status === "SENT" ? "sky" : "light"}>{DECK_STATUS_LABEL[deck.status]}</Chip>
          </div>
          <p className="mt-1 text-sm text-muted">
            {slides.length} slides
            {deck.company ? (
              <>
                {" · for "}
                <Link href={`${ME}/companies/${deck.company.id}`} className="link">
                  {deck.company.name}
                </Link>
              </>
            ) : (
              " · general capabilities deck"
            )}
            {deck.opportunity && (
              <>
                {" · pitch: "}
                <Link href={`${ME}/opportunities/${deck.opportunity.id}`} className="link">
                  {deck.opportunity.title}
                </Link>
              </>
            )}
            {deck.provider && ` · drafted by ${deck.provider}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`${base}/present`} className={btnSignal}>
            Present
          </Link>
          <form action={exportDeckAction}>
            <input type="hidden" name="id" value={deck.id} />
            <SubmitButton className={btn} pending="Rendering PDF…" blocking={{ title: "Rendering the PDF…", detail: "One 16:9 page per slide." }}>
              {deck.pdfPath ? "Re-export PDF" : "Export PDF"}
            </SubmitButton>
          </form>
          {deck.pdfPath && (
            <a href={`/api/decks/${deck.id}/pdf`} target="_blank" rel="noreferrer" className={btnGhost}>
              Open PDF
            </a>
          )}
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[13rem_1fr]">
        {/* Slide list */}
        <nav aria-label="Slides" className="space-y-2 lg:sticky lg:top-24">
          {slides.map((s, i) => (
            <a key={s.id} href={`#s-${s.id}`} className="group block">
              <SlidePreview slide={s} brand={brand} index={i} total={slides.length} className="transition-shadow group-hover:ring-signal" />
              <span className="mt-0.5 block truncate text-xs text-muted group-hover:text-ink">
                {i + 1}. {s.title || "Untitled"}
              </span>
            </a>
          ))}
          <form action={slideOpAction} className="flex gap-1 pt-1">
            <input type="hidden" name="id" value={deck.id} />
            <input type="hidden" name="op" value="add" />
            <Select name="layout" defaultValue="bullets" aria-label="Layout of the new slide" className={`${input} !py-1 text-xs`}>
              {LAYOUTS.map((l) => (
                <option key={l} value={l}>
                  {LAYOUT_LABEL[l]}
                </option>
              ))}
            </Select>
            <SubmitButton className={small} pending="…">
              Add
            </SubmitButton>
          </form>
        </nav>

        <div className="min-w-0 space-y-6">
          <div className="grid gap-6 xl:grid-cols-2">
            <Card title="Deck details">
              <form action={updateDeckAction} className="space-y-2 text-sm">
                <input type="hidden" name="id" value={deck.id} />
                <label className="block text-xs font-medium text-ink-3">
                  Title
                  <input name="title" required maxLength={120} defaultValue={deck.title} className={`${input} mt-1`} />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs font-medium text-ink-3">
                    Prospect
                    <Select name="companyId" defaultValue={deck.companyId ?? ""} className={`${input} mt-1`}>
                      <option value="">None (general)</option>
                      {companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <label className="block text-xs font-medium text-ink-3">
                    Status
                    <Select name="status" defaultValue={deck.status} className={`${input} mt-1`}>
                      {DECK_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {DECK_STATUS_LABEL[s]}
                        </option>
                      ))}
                    </Select>
                  </label>
                </div>
                <label className="block text-xs font-medium text-ink-3">
                  Audience and goal
                  <textarea name="audience" rows={2} maxLength={400} defaultValue={deck.audience ?? ""} className={`${input} mt-1`} />
                </label>
                <label className="block text-xs font-medium text-ink-3">
                  Notes for the AI
                  <textarea name="brief" rows={3} maxLength={2000} defaultValue={deck.brief ?? ""} className={`${input} mt-1`} />
                </label>
                <SubmitButton className={btnGhost} pending="Saving…">
                  Save details
                </SubmitButton>
              </form>
            </Card>
            <Card title="Draft with AI">
              <p className="text-sm text-ink-3">
                Builds 8 to 12 slides from {deck.company ? <b>{deck.company.name}</b> : "your offer"}
                {deck.company && !deck.company.research ? " (not researched yet: research it first for a specific deck)" : deck.company ? "'s research" : ""}
                {deck.opportunity ? ", the pitch email and proposal" : ""}, your packages and prices, and the notes on the left. It replaces the current slides.
              </p>
              {deck.angle && (
                <p className="mt-3 rounded-md bg-signal-soft px-3 py-2 text-xs text-ink-3">
                  <b>Angle:</b> {deck.angle}
                </p>
              )}
              <form action={generateDeckAction} className="mt-4">
                <input type="hidden" name="id" value={deck.id} />
                <SubmitButton
                  className={btnSignal}
                  pending="Drafting… (1–2 min)"
                  confirm={slides.length ? "Replace all slides with a new AI draft?" : undefined}
                  blocking={{ title: "Drafting your pitch deck…", detail: "This usually takes 1 to 2 minutes. The app is locked until the slides are ready." }}
                >
                  {deck.provider ? "Redraft all slides" : "Draft all slides"}
                  <CostTag n={costs.deck} />
                </SubmitButton>
              </form>
              <div className="mt-6 flex flex-wrap gap-2 border-t border-rule pt-4">
                <form action={duplicateDeckAction}>
                  <input type="hidden" name="id" value={deck.id} />
                  <SubmitButton className={small} pending="Copying…">
                    Duplicate deck
                  </SubmitButton>
                </form>
                <form action={deleteDeckAction}>
                  <input type="hidden" name="id" value={deck.id} />
                  <SubmitButton className={`${small} border-error/40 text-error hover:bg-error/10`} pending="Deleting…" confirm="Delete this deck and its PDF? This cannot be undone.">
                    Delete deck
                  </SubmitButton>
                </form>
              </div>
            </Card>
          </div>

          {slides.length === 0 && (
            <Card>
              <p className="text-sm text-muted">No slides. Add one from the list, or draft the deck with AI.</p>
            </Card>
          )}

          {slides.map((s, i) => (
            <section key={s.id} id={`s-${s.id}`} className="scroll-mt-24 rounded-md bg-white p-4 shadow-[var(--shadow-card)]">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  Slide {i + 1} <span className="font-normal text-muted">· {LAYOUT_LABEL[s.layout]}</span>
                </h2>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ["up", "Move up", i === 0],
                      ["down", "Move down", i === slides.length - 1],
                      ["duplicate", "Duplicate", false],
                    ] as const
                  ).map(([op, label, off]) => (
                    <form key={op} action={slideOpAction}>
                      <input type="hidden" name="id" value={deck.id} />
                      <input type="hidden" name="slideId" value={s.id} />
                      <input type="hidden" name="op" value={op} />
                      <SubmitButton className={small} disabled={off} pending="…">
                        {label}
                      </SubmitButton>
                    </form>
                  ))}
                  <form action={slideOpAction}>
                    <input type="hidden" name="id" value={deck.id} />
                    <input type="hidden" name="slideId" value={s.id} />
                    <input type="hidden" name="op" value="remove" />
                    <SubmitButton className={`${small} text-error`} pending="…" confirm="Remove this slide?">
                      Remove
                    </SubmitButton>
                  </form>
                </div>
              </div>
              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
                <SlidePreview slide={s} brand={brand} index={i} total={slides.length} />
                <form action={updateSlideAction} className="space-y-2 text-sm">
                  <input type="hidden" name="id" value={deck.id} />
                  <input type="hidden" name="slideId" value={s.id} />
                  <div className="grid grid-cols-[8.5rem_1fr] gap-2">
                    <Select name="layout" defaultValue={s.layout} aria-label="Layout" className={input}>
                      {LAYOUTS.map((l) => (
                        <option key={l} value={l}>
                          {LAYOUT_LABEL[l]}
                        </option>
                      ))}
                    </Select>
                    <input name="title" defaultValue={s.title} maxLength={160} placeholder="Title" aria-label="Title" className={`${input} font-medium`} />
                  </div>
                  <textarea name="subtitle" rows={2} maxLength={400} defaultValue={s.subtitle} placeholder="Subtitle or statement" aria-label="Subtitle" className={input} />
                  <textarea name="bullets" rows={5} defaultValue={s.bullets.join("\n")} placeholder={LAYOUT_HINT[s.layout]} aria-label="Points, one per line" className={`${input} font-mono text-xs`} />
                  <p className="text-xs text-muted">{LAYOUT_HINT[s.layout]}</p>
                  <textarea name="notes" rows={2} maxLength={2000} defaultValue={s.notes} placeholder="Speaker notes (only you see these)" aria-label="Speaker notes" className={input} />
                  <SubmitButton className={btn} pending="Saving…">
                    Save slide
                  </SubmitButton>
                </form>
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
