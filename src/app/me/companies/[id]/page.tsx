import type { Metadata } from "next";
import { Select } from "@/components/select";
import Link from "@/components/nav-link";
import { notFound } from "next/navigation";
import { addToProspectsAction, createDeckAction, researchCompanyAction, startPitchAction, updateCompanyAction } from "@/app/pitch-actions";
import { SubmitButton } from "@/components/submit-button";
import { Breakdown, btn, btnGhost, Card, Chip, CostTag, Flash, input, OppRow, ScorePill, TrackBadge } from "@/components/ui";
import { actionCosts } from "@/lib/credits";
import { getUser, requireOwner } from "@/lib/auth";
import { DECK_STATUS_LABEL } from "@/lib/pitch/decks";
import { ME } from "@/lib/workspaces";
import { loadUserConfig } from "@/lib/config";
import { db } from "@/lib/db";
import type { ScoreLine } from "@/lib/scoring";

/** Older briefs are one paragraph: split it into the same sections by sentence (overview, weak spots, "Opportunity N", ability to pay). */
function legacyBrief(text: string): string {
  const s = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+(?=[A-Z])/);
  const firstOpp = s.findIndex((x) => /^Opportunit(y|ies) \d/i.test(x));
  if (firstOpp < 0) return s.length > 3 ? s.join("\n\n") : text;
  let lastOpp = firstOpp;
  s.forEach((x, i) => { if (/^Opportunit(y|ies) \d/i.test(x)) lastOpp = i; });
  const weak = s.findIndex((x, i) => i < firstOpp && /weak/i.test(x));
  const overview = s.slice(0, weak >= 0 ? weak : firstOpp);
  const weakSpots = weak >= 0 ? s.slice(weak, firstOpp) : [];
  const opps = s.slice(firstOpp, lastOpp + 1).map((x) => "- " + x.replace(/^Opportunit(y|ies) \d+\s*(is|:)?\s*/i, "").replace(/^./, (c) => c.toUpperCase()));
  const pay = s.slice(lastOpp + 1);
  return [
    overview.length ? `## Overview\n${overview.join(" ")}` : "",
    weakSpots.length ? `## Weak spots\n${weakSpots.join(" ")}` : "",
    `## Opportunities\n${opps.join("\n")}`,
    pay.length ? `## Can they pay?\n${pay.join(" ")}` : "",
  ].filter(Boolean).join("\n\n");
}

/** Shows the research brief: "## Heading" sections, "- " bullets (a "Title: text" bullet gets a bold title) and paragraphs. Older one-paragraph briefs still show as a paragraph. */
function ResearchBrief({ text: stored }: { text: string }) {
  const text = /^#{1,4}\s|^\s*[-*•]\s/m.test(stored) ? stored : legacyBrief(stored);
  const blocks: { heading?: string; lines: string[] }[] = [{ lines: [] }];
  for (const line of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const h = line.match(/^#{1,4}\s+(.*)$/);
    if (h) blocks.push({ heading: h[1], lines: [] });
    else blocks[blocks.length - 1].lines.push(line);
  }
  return (
    <div className="space-y-4 text-sm leading-relaxed">
      {blocks.map((b, i) => {
        const bullets = b.lines.filter((l) => /^[-*•]\s+/.test(l));
        const paras = b.lines.filter((l) => !/^[-*•]\s+/.test(l));
        if (!b.heading && !b.lines.length) return null;
        return (
          <section key={i}>
            {b.heading && <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-3">{b.heading}</h3>}
            {paras.map((p, j) => (
              <p key={j} className="mb-1.5">{p}</p>
            ))}
            {bullets.length > 0 && (
              <ul className="list-disc space-y-1.5 pl-5">
                {bullets.map((l, j) => {
                  const t = l.replace(/^[-*•]\s+/, "");
                  const m = t.match(/^([^:]{2,60}):\s+(.*)$/);
                  return <li key={j}>{m ? <><strong className="font-semibold">{m[1]}:</strong> {m[2]}</> : t}</li>;
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const viewer = await getUser();
  const c = viewer ? await db.company.findUnique({ where: { id }, select: { name: true, userId: true } }) : null;
  return { title: c && viewer && c.userId === viewer.id ? c.name : "Not found" };
}

/** My Workspace: one prospect company: research, score, pitches and decks. */
export default async function CompanyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const viewer = await requireOwner();
  const costs = await actionCosts(viewer.id);
  const base = ME;
  const { industries, company: agency } = await loadUserConfig(viewer.id);
  const sp = await searchParams;
  const c = await db.company.findUnique({
    where: { id },
    include: { opportunities: { orderBy: { createdAt: "desc" }, include: { company: { select: { name: true } } } }, decks: { where: { userId: viewer.id }, orderBy: { updatedAt: "desc" } } },
  });
  if (!c || c.userId !== viewer.id) notFound();
  const readOnly = false;
  const sb = c.scoreBreakdown as { lines: ScoreLine[]; canAffordFloor: boolean } | null;

  return (
    <fieldset disabled={readOnly} className="min-w-0 space-y-4 border-0 p-0">
      <Flash ok={sp.ok} error={sp.error} />
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="page-title">{c.name}</h1>
        <ScorePill score={c.score} />
        <TrackBadge track={c.recommendation} both={c.recommendBoth} />
        {!c.prospect && (
          <form action={addToProspectsAction} className="flex items-center gap-2">
            <input type="hidden" name="id" value={c.id} />
            <Chip>Job-board employer, not a prospect</Chip>
            <SubmitButton className={btn} pending="Adding…">
              Add to prospects
            </SubmitButton>
          </form>
        )}
        {c.website && (
          <a href={c.website.startsWith("http") ? c.website : `https://${c.website}`} target="_blank" className="text-sm link">
            {c.website}
          </a>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card index={1} title="Recommendation">
            <p className="text-sm">{c.recommendReason ?? "Add details or research the company to get a recommendation."}</p>
            {sb && !sb.canAffordFloor && <p className="mt-2 text-sm text-warn-ink">Below your client floor: no sign they can afford your minimum project ({agency.currency} {agency.clientFloorKes.toLocaleString()}) or a retainer.</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <form action={startPitchAction}>
                <input type="hidden" name="id" value={c.id} />
                <SubmitButton className={btn}>Start a Red Star Standard pitch</SubmitButton>
              </form>
            </div>
          </Card>

          <Card index={2} title="Research">
            {c.research ? <ResearchBrief text={c.research} /> :<p className="text-sm text-muted">Not researched yet.</p>}
            <form action={researchCompanyAction} className="mt-3 space-y-2">
              <input type="hidden" name="id" value={c.id} />
              <textarea name="extra" rows={3} placeholder="Optional: paste extra material (LinkedIn company page text, news article, annual report extract)…" className={input} />
              <SubmitButton className={btnGhost} pending="Reading their website and researching…" blocking={{ title: "Researching this company…", detail: "Reading their website and writing the brief. This can take a minute." }}>
                {c.research ? "Re-run research" : "Research this company"}
                <CostTag n={costs.research} />
              </SubmitButton>
              <p className="text-xs text-muted">Reads their home, about and contact pages, plus your notes, then fills in the signals below.</p>
            </form>
          </Card>

          {sb && (
            <Card index={3} title="Score breakdown">
              <Breakdown lines={sb.lines} />
            </Card>
          )}

          <Card index={4} title="Opportunities">
            {c.opportunities.length === 0 ? <p className="text-sm text-muted">None yet.</p> : c.opportunities.map((o) => <OppRow key={o.id} o={o} base={base} />)}
          </Card>

          <Card index={5} title="Pitch decks">
            {c.decks.length === 0 ? (
              <p className="mb-3 text-sm text-muted">{c.research ? "Turn the research into a slide deck for the meeting." : "Research the company first so the deck is specific to them."}</p>
            ) : (
              <ul className="mb-3 divide-y divide-rule text-sm">
                {c.decks.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 py-2">
                    <Link href={`${base}/decks/${d.id}`} className="truncate font-medium hover:underline">
                      {d.title}
                    </Link>
                    <Chip tone={d.status === "READY" ? "mint" : d.status === "SENT" ? "sky" : undefined}>{DECK_STATUS_LABEL[d.status]}</Chip>
                  </li>
                ))}
              </ul>
            )}
            <form action={createDeckAction} className="flex flex-wrap gap-2">
              <input type="hidden" name="companyId" value={c.id} />
              <input type="hidden" name="back" value={`${base}/companies/${c.id}`} />
              <SubmitButton name="mode" value="ai" className={btn} pending="Drafting the deck… (1–2 min)" blocking={{ title: "Drafting your pitch deck…", detail: "Building the slides from the research and your packages. This usually takes 1 to 2 minutes." }}>
                Draft a deck with AI
                <CostTag n={costs.deck} />
              </SubmitButton>
              <SubmitButton name="mode" value="blank" className={btnGhost} pending="Creating…">
                Start from the outline
              </SubmitButton>
            </form>
          </Card>
        </div>

        <Card index={6} title="Signals (edit to correct)">
          <form action={updateCompanyAction} className="space-y-2 text-sm">
            <input type="hidden" name="id" value={c.id} />
            <Field label="Website" name="website" value={c.website} />
            <label className="block">
              <span className="text-xs font-medium text-muted">Industry</span>
              <Select name="industry" defaultValue={c.industry ?? ""} className={input}>
                <option value="">Other / unknown</option>
                {industries.map((i) => (
                  <option key={i.key} value={i.key}>
                    {i.label}
                  </option>
                ))}
              </Select>
            </label>
            <Field label="Location" name="location" value={c.location} />
            <Field label="Staff (estimate)" name="employees" value={c.employees?.toString()} type="number" />
            <Field label="Revenue / budget signal" name="revenueNote" value={c.revenueNote} />
            <label className="block">
              <span className="text-xs font-medium text-muted">AI maturity</span>
              <Select name="aiMaturity" defaultValue={c.aiMaturity?.toString() ?? ""} className={input}>
                <option value="">Unknown</option>
                <option value="1">1: paper / Excel, no tech team</option>
                <option value="2">2: basic systems, no automation</option>
                <option value="3">3: some software, small IT team</option>
                <option value="4">4: in-house dev team</option>
                <option value="5">5: data / AI team</option>
              </Select>
            </label>
            <Area label="Growth signals (one per line)" name="growthSignals" value={c.growthSignals} />
            <Area label="Recurring needs (one per line)" name="recurringNeeds" value={c.recurringNeeds} />
            <Field label="Contact name" name="contactName" value={c.contactName} />
            <Field label="Contact role" name="contactRole" value={c.contactRole} />
            <Field label="Contact email" name="contactEmail" value={c.contactEmail} type="email" />
            <Area label="Notes" name="notes" value={c.notes} />
            <SubmitButton className={btn}>Save and re-score</SubmitButton>
          </form>
          <Link href={`${base}/companies`} className="mt-3 block text-sm link">
            All companies
          </Link>
        </Card>
      </div>
    </fieldset>
  );
}

function Field({ label, name, value, type = "text" }: { label: string; name: string; value?: string | null; type?: string }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-muted">{label}</span>
      <input name={name} type={type} defaultValue={value ?? ""} className={input} />
    </label>
  );
}

function Area({ label, name, value }: { label: string; name: string; value?: string | null }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-muted">{label}</span>
      <textarea name={name} rows={3} defaultValue={value ?? ""} className={input} />
    </label>
  );
}
