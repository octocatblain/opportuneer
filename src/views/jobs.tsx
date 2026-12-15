import type { Metadata } from "next";
import type { Prisma } from "@prisma/client";
import { Card, Chip, Empty, input, OppRow, PAGE_SIZE, PageHeader, pageParam, Pagination, Segmented, STAGE_LABEL } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";
import { db, getSetting } from "@/lib/db";
import { wsBase, type Ws } from "@/lib/workspaces";

export async function jobsMetadata({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }): Promise<Metadata> {
  const { view, q } = await searchParams;
  if (q) return { title: `Jobs matching "${q}"` };
  return { title: view === "all" ? "All jobs" : view === "archived" ? "Archived jobs" : "New jobs" };
}

/** The job board: scanned and imported jobs, best fit first. Same screen in both workspaces, each with its own jobs. */
export async function JobsView({ ws, searchParams }: { ws: Ws; searchParams: Promise<{ view?: string; q?: string; page?: string }> }) {
  const user = await requireWorkspace(ws);
  const base = wsBase(ws);

  const sp = await searchParams;
  const view = sp.view ?? "new";
  // "New" is what the latest scan brought in (newest scan first, best fit first within it); older jobs live under "All".
  const lastScan = await getSetting<{ startedAt?: string; at: string } | null>(`lastScan:${user.id}`, null);
  const since = lastScan ? new Date(lastScan.startedAt ?? lastScan.at) : null;
  const stageFilter =
    view === "archived"
      ? { stage: "ARCHIVED" as const }
      : view === "all"
        ? {}
        : { stage: { in: ["FOUND" as const, "SHORTLISTED" as const] }, ...(since ? { createdAt: { gte: since } } : {}) };
  const where: Prisma.OpportunityWhereInput = {
      userId: user.id,
      track: "JOB" as const,
      ...stageFilter,
      ...(sp.q ? { OR: [{ title: { contains: sp.q, mode: "insensitive" } }, { company: { name: { contains: sp.q, mode: "insensitive" } } }] } : {}),
  };
  const total = await db.opportunity.count({ where });
  const page = Math.min(pageParam(sp.page), Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const jobs = await db.opportunity.findMany({
    where,
    orderBy: view === "new" ? [{ fitScore: "desc" }, { createdAt: "desc" }] : [{ createdAt: "desc" }, { fitScore: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    include: { company: { select: { name: true } } },
  });
  const hrefFor = (n: number) => `${base}/jobs?view=${view}${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ""}${n > 1 ? `&page=${n}` : ""}`;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`${total} job${total === 1 ? "" : "s"}`}
        title="Jobs"
        actions={
          <form className="w-72 max-w-full" action={`${base}/jobs`} role="search">
            <input type="hidden" name="view" value={view} />
            <input name="q" defaultValue={sp.q} placeholder="Search title or company" aria-label="Search jobs" className={input} />
          </form>
        }
      />
      <Segmented
        items={[
          ["new", "New from last scan"],
          ["all", "All"],
          ["archived", "Auto-archived (pay, location or unclear post)"],
        ].map(([v, l]) => ({ href: `${base}/jobs?view=${v}${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ""}`, label: l, active: view === v }))}
      />
      <Card>
        {jobs.length === 0 ? (
          <Empty>{view === "new" && since ? `No new jobs from the last scan (${new Date(lastScan!.at).toLocaleString("en-GB")}). Older jobs are under All.` : "No jobs here yet."}</Empty>
        ) : (
          <div className="divide-y divide-rule">
            {jobs.map((o) => (
              <div key={o.id} className="flex items-center gap-2">
                <div className="flex-1">
                  <OppRow o={o} base={base} />
                </div>
                <span className="hidden w-28 justify-end sm:flex">
                  <Chip>{STAGE_LABEL[o.stage]}</Chip>
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
      <Pagination page={page} total={total} hrefFor={hrefFor} />
    </div>
  );
}
