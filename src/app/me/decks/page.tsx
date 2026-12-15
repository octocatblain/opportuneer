import type { Metadata } from "next";
import { NewDeckSheet } from "@/components/new-deck-sheet";
import Link from "@/components/nav-link";
import type { DeckStatus } from "@prisma/client";
import { DeckStyles, SlidePreview } from "@/components/slide-preview";
import { btnGhost, Card, Chip, Empty, Flash, PageHeader, Segmented } from "@/components/ui";
import { requireOwner } from "@/lib/auth";
import { actionCosts } from "@/lib/credits";
import { db } from "@/lib/db";
import { parseSlides } from "@/lib/pitch/deck-render";
import { deckBrand, DECK_STATUS_LABEL, DECK_STATUSES, listDecks } from "@/lib/pitch/decks";
import { ME } from "@/lib/workspaces";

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
    db.company.findMany({ where: { userId: user.id, OR: [{ prospect: true }, ...(companyFilter ? [{ id: companyFilter.id }] : [])] }, orderBy: [{ score: { sort: "desc", nulls: "last" } }, { name: "asc" }], select: { id: true, name: true, research: true }, take: 300 }),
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
          <div className="flex flex-wrap items-center gap-2">
            {companyFilter && (
              <Link href={`${ME}/decks`} className={btnGhost}>
                Show all companies
              </Link>
            )}
            <NewDeckSheet
              companies={companies.map((c) => ({ id: c.id, name: c.name, researched: !!c.research }))}
              defaultCompanyId={companyFilter?.id}
              cost={costs.deck}
              back={`${ME}/decks`}
              defaultOpen={!!companyFilter && decks.length === 0}
            />
          </div>
        }
      />
      <div>
        <div className="space-y-3">
          <Segmented items={[{ href: href(), label: "All", active: !status }, ...DECK_STATUSES.map((s) => ({ href: href(s), label: DECK_STATUS_LABEL[s], active: status === s }))]} />
          {decks.length === 0 ? (
            <Card>
              <Empty>No decks here yet. Click New deck to start one, or start from a company page.</Empty>
            </Card>
          ) : (
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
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
      </div>
    </div>
  );
}
