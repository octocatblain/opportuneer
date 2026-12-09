import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JobDescription } from "@/components/job-description";
import { Breakdown, Card, Chip, ReadOnlyNotice, ScoreHeadline, ScorePill, STAGE_LABEL } from "@/components/ui";
import { requireSuper } from "@/lib/auth";
import { db } from "@/lib/db";
import type { JobFit } from "@/lib/scoring";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Admin: member job" };

const DOC_LABEL: Record<string, string> = { CV: "Tailored CV", COVER_LETTER: "Cover letter", EMAIL: "Application email", FOLLOW_UP: "Follow-up email" };

/** Read-only view of one member's job for the administrator. Members' records only; nothing here can be changed. */
export default async function AdminMemberJob({ params }: { params: Promise<{ id: string; oppId: string }> }) {
  await requireSuper();
  const { id, oppId } = await params;
  const o = await db.opportunity.findFirst({
    where: { id: oppId, userId: id, track: "JOB", user: { role: "USER" } },
    include: { user: { select: { email: true } }, company: { select: { name: true } }, documents: { orderBy: { createdAt: "desc" } }, activities: { orderBy: { createdAt: "desc" }, take: 20 } },
  });
  if (!o) notFound();
  const fit = o.fitBreakdown as JobFit | null;
  const latest = Object.values(Object.fromEntries([...o.documents].reverse().map((d) => [d.kind, d])));

  return (
    <div className="space-y-4">
      <ReadOnlyNotice owner={o.user.email} />
      <Link href={`/app/admin/users/${id}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        ← {o.user.email}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="page-title">{o.title}</h1>
        <ScorePill score={o.fitScore} />
        <Chip>{STAGE_LABEL[o.stage]}</Chip>
      </div>
      <p className="text-sm text-muted">{[o.company?.name, o.location, o.remote ? "Remote" : null, o.employment].filter(Boolean).join(" · ")}</p>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {latest.map((d) => (
            <Card key={d.id} title={DOC_LABEL[d.kind] ?? d.kind} actions={d.pdfPath ? <a href={`/api/files/${d.pdfPath}`} target="_blank" className="text-sm link">Open PDF</a> : null}>
              {d.subject && <p className="mb-2 text-sm font-medium">{d.subject}</p>}
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-paper p-3 text-xs">{d.content}</pre>
            </Card>
          ))}
          {o.description && (
            <Card title="Job description">
              <JobDescription text={o.description} title={o.title} />
            </Card>
          )}
        </div>
        <div className="space-y-6">
          {fit?.lines && (
            <Card title="Why this score">
              <ScoreHeadline score={o.fitScore} />
              <Breakdown lines={fit.lines} />
            </Card>
          )}
          <Card title="Activity">
            {o.activities.length === 0 ? (
              <p className="text-sm text-muted">Nothing yet.</p>
            ) : (
              <ol className="space-y-3 text-sm">
                {o.activities.map((a) => (
                  <li key={a.id}>
                    <div>{a.message}</div>
                    <time className="text-xs text-muted">{a.createdAt.toLocaleString("en-GB")}</time>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
