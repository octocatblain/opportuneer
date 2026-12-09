import type { Metadata } from "next";
import Link from "next/link";
import { requireOwner } from "@/lib/auth";
import { cfg, loadConfig } from "@/lib/config";
import { db } from "@/lib/db";
import { ADMIN, inMe, ME, resumePath } from "@/lib/workspaces";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Choose a workspace" };

const ARROW = "M5 12h14M13 6l6 6-6 6";

/**
 * The owner's workspace chooser, shown after sign-in when there is no recent page to resume (and any time from the
 * sidebar switcher). Nobody else can open it: requireOwner answers 404.
 */
export default async function ChooseWorkspace() {
  const user = await requireOwner();
  await loadConfig();
  const [jobs, decks, members, newFeedback] = await Promise.all([
    db.opportunity.count({ where: { userId: user.id, stage: { notIn: ["ARCHIVED", "LOST"] } } }),
    db.pitchDeck.count({ where: { userId: user.id } }),
    db.user.count({ where: { role: "USER" } }),
    db.feedback.count({ where: { status: "NEW" } }),
  ]);
  const last = resumePath(user, Math.max(cfg().auth.resumeDays, 30));
  const cards = [
    {
      href: ME,
      eyebrow: "Private · only you",
      title: "My Workspace",
      body: "Your job search (scan, shortlist, apply) and Red Star Standard pitching: prospects, pitches and pitch decks.",
      stats: [`${jobs} open opportunities`, `${decks} pitch deck${decks === 1 ? "" : "s"}`],
      tone: "bg-ink text-white",
      sub: "text-white/70",
    },
    {
      href: ADMIN,
      eyebrow: "Public · members",
      title: "Public Workspace",
      body: "The job board and applications pipeline your members use, and the admin area for accounts, waitlist, credits and configuration.",
      stats: [`${members} member${members === 1 ? "" : "s"}`, `${newFeedback} new feedback`],
      tone: "bg-white text-ink",
      sub: "text-muted",
    },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-6">
      <div>
        <p className="text-sm text-muted">Signed in as {user.email}</p>
        <h1 className="page-title">Where do you want to work?</h1>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {cards.map((c) => (
          <Link key={c.href} href={c.href} className={`group flex flex-col rounded-md p-6 shadow-[var(--shadow-card)] ring-1 ring-rule transition-transform hover:-translate-y-0.5 ${c.tone}`}>
            <span className={`text-xs font-semibold uppercase tracking-widest ${c.sub}`}>{c.eyebrow}</span>
            <span className="mt-2 text-2xl font-semibold">{c.title}</span>
            <span className={`mt-2 text-sm leading-relaxed ${c.sub}`}>{c.body}</span>
            <span className={`mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs ${c.sub}`}>
              {c.stats.map((s) => (
                <span key={s}>{s}</span>
              ))}
            </span>
            <span className="mt-6 inline-flex items-center gap-2 text-sm font-semibold">
              Open
              <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 transition-transform group-hover:translate-x-1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d={ARROW} />
              </svg>
            </span>
          </Link>
        ))}
      </div>
      {last && (
        <p className="text-sm text-muted">
          Last time you were in {inMe(last) ? "My Workspace" : "the Public Workspace"}:{" "}
          <Link href={last} className="link">
            continue where you left off
          </Link>
          .
        </p>
      )}
    </div>
  );
}
