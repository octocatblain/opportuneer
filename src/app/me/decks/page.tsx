import type { Metadata } from "next";
import Link from "next/link";
import type { DeckStatus } from "@prisma/client";
import { createDeckAction } from "@/app/pitch-actions";
import { DeckStyles, SlidePreview } from "@/components/slide-preview";
import { SubmitButton } from "@/components/submit-button";
import { btnGhost, btnSignal, Card, Chip, CostTag, Empty, Flash, input, PageHeader, Segmented } from "@/components/ui";
import { requireOwner } from "@/lib/auth";
import { actionCosts } from "@/lib/credits";
import { db } from "@/lib/db";
import { parseSlides } from "@/lib/pitch/deck-render";
import { deckBrand, DECK_STATUS_LABEL, DECK_STATUSES, listDecks } from "@/lib/pitch/decks";
import { ME } from "@/lib/workspaces";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pitch decks" };

const STATUS_TONE: Record<DeckStatus, "light" | "mint" | "sky"> = { DRAFT: "light", READY: "mint", SENT: "sky" };

/** My Workspace: every Red Star Standard pitch deck, with a form to start a new one (for a prospect or a general capabilities deck). */
export default async function Decks({ searchParams }: { searchParams: Promise<{ status?: string; company?: string; ok?: string; error?: string }> }) {
  const user = await requireOwner();
  const sp = await searchParams;
  const status = DECK_STATUSES.find((s) => s === sp.status);
  const companyFilter = sp.company ? await db.company.findFirst({ where: { id: sp.company, userId: user.id }, select: { id: true, name: true } }) : null;
  const [decks, companies, costs, brand] = await Promise.all([
    listDecks(user.id, { ...(status ? { status } : {}), ...(companyFilter ? { companyId: companyFilter.id } : {}) }),
    db.company.findMany({ where: { userId: user.id }, orderBy: [{ score: { sort: "desc", nulls: "last" } }, { name: "asc" }], select: { id: true, name: true, research: true }, take: 300 }),
    actionCosts(user.id),
    deckBrand(user.id, null),
  ]);
  const href = (s?: DeckStatus) => {
    const q = new URLSearchParams();
    if (s) q.set("status", s);
    if (companyFilter) q.set("company", companyFilter.id);
    const qs = q.toString();
    return `${ME}/decks${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="space-y-6">
      <DeckStyles />
      <Flash ok={sp.ok} error={sp.error} />
      <PageHeader
        eyebrow={`${decks.length} deck${decks.length === 1 ? "" : "s"}${companyFilter ? ` for ${companyFilter.name}` : ""}`}
        title="Pitch decks"
        sub={`Slide decks for ${brand.company} pitches: drafted from your company research, earlier pitch emails and proposals, and your real packages. Edit every slide, present from here, or export a PDF.`}
        actions={
          companyFilter ? (
            <Link href={`${ME}/decks`} className={btnGhost}>
              Show all companies
            </Link>
          ) : undefined
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Segmented items={[{ href: href(), label: "All", active: !status }, ...DECK_STATUSES.map((s) => ({ href: href(s), label: DECK_STATUS_LABEL[s], active: status === s }))]} />
          {decks.length === 0 ? (
            <Card>
              <Empty>No decks here yet. Start one on the right, or from a company page.</Empty>
            </Card>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {decks.map((d) => {
                const slides = parseSlides(d.slides);
                return (
                  <li key={d.id}>
                    <Link href={`${ME}/decks/${d.id}`} className="group block rounded-md bg-white p-3 shadow-[var(--shadow-card)] transition-shadow hover:shadow-[var(--shadow-lift,var(--shadow-card))]">
                      {slides[0] ? <SlidePreview slide={slides[0]} brand={{ ...brand, prospect: d.company?.name ?? null }} index={0} total={slides.length} /> : <div className="aspect-video rounded-md bg-paper" />}
                      <div className="mt-3 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-medium group-hover:underline">{d.title}</div>
                          <div className="truncate text-xs text-muted">
                            {slides.length} slides · {d.company?.name ?? "General"} · updated {d.updatedAt.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                          </div>
                        </div>
                        <Chip tone={STATUS_TONE[d.status]}>{DECK_STATUS_LABEL[d.status]}</Chip>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="self-start lg:sticky lg:top-24">
          <Card tone="dark" title="New deck">
            <form action={createDeckAction} className="space-y-3">
              <input type="hidden" name="back" value={`${ME}/decks`} />
              <label className="block text-xs font-medium text-ink-3">
                Prospect
                <select name="companyId" defaultValue={companyFilter?.id ?? ""} className={`${input} mt-1`}>
                  <option value="">None: a general capabilities deck</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.research ? "" : " (not researched)"}
                    </option>
                  ))}
                </select>
              </label>
              <input name="title" placeholder="Title (optional: named after the prospect)" maxLength={120} className={input} />
              <textarea name="audience" rows={2} maxLength={400} placeholder="Who will see it and what it should achieve, e.g. 'MD and finance lead; agree a paid pilot'" className={input} />
              <textarea name="brief" rows={4} maxLength={2000} placeholder="Notes for the AI: the angle, points that must be in, things to avoid…" className={input} />
              <div className="flex flex-wrap gap-2">
                <SubmitButton name="mode" value="ai" className={btnSignal} pending="Drafting… (1–2 min)" blocking={{ title: "Drafting your pitch deck…", detail: "Building the slides from the research, your pitch and your packages. This usually takes 1 to 2 minutes." }}>
                  Draft with AI
                  <CostTag n={costs.deck} />
                </SubmitButton>
                <SubmitButton name="mode" value="blank" className={btnGhost} pending="Creating…">
                  Start from the outline
                </SubmitButton>
              </div>
            </form>
            <p className="mt-4 text-xs leading-relaxed text-muted">Research the prospect first (Companies → Research) for a specific deck. With an open pitch, its email and proposal are used too.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
