import type { Metadata } from "next";
import { Select } from "@/components/select";
import Link from "@/components/nav-link";
import { UsageFilters } from "@/components/usage-filters";
import { AddProspectSheet } from "@/components/add-prospect-sheet";
import { discoverCompaniesAction, saveTargetIndustriesAction } from "@/app/pitch-actions";
import { SubmitButton } from "@/components/submit-button";
import { btn, btnSignal, Card, Chip, Empty, Flash, input, PAGE_SIZE, PageHeader, pageParam, Pagination, ScorePill, Segmented, TrackBadge } from "@/components/ui";
import { requireOwner } from "@/lib/auth";
import { loadConfig, loadUserConfig } from "@/lib/config";
import { db } from "@/lib/db";
import { formDefaults, getProfile, PRESET_INDUSTRIES } from "@/lib/kyc";
import { DISCOVER_MAX_INDUSTRIES } from "@/lib/services";
import { ME } from "@/lib/workspaces";


export async function generateMetadata({ searchParams }: { searchParams: Promise<{ filter?: string }> }): Promise<Metadata> {
  const { filter } = await searchParams;
  return { title: filter === "pitch" ? "Companies worth pitching" : filter === "researched" ? "Researched companies" : "Companies" };
}

/** My Workspace: prospects for Red Star Standard, best fit first. */
export default async function Companies({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; filter?: string; industry?: string; opps?: string; sort?: string; page?: string }> }) {
  const user = await requireOwner();
  const base = ME;

  const { industries } = await loadUserConfig(user.id);
  const pitch = formDefaults(await loadConfig(), user, await getProfile(user.id)).pitch;
  const sp = await searchParams;
  const filter =
    sp.filter === "pitch"
      ? { OR: [{ recommendation: "PITCH" as const }, { recommendBoth: true }] }
      : sp.filter === "researched"
        ? { research: { not: null } }
        : {};
  const industryCounts = await db.company.groupBy({ by: ["industry"], where: { userId: user.id, prospect: true }, _count: { _all: true } });
  const labelOf = (k: string) => industries.find((i) => i.key === k)?.label ?? PRESET_INDUSTRIES.find((i) => i.key === k)?.label ?? k;
  const known = industryCounts.filter((r) => r.industry);
  const unknownCount = industryCounts.filter((r) => !r.industry).reduce((n, r) => n + r._count._all, 0);
  const industry = sp.industry === "none" ? "none" : known.some((r) => r.industry === sp.industry) ? sp.industry : undefined;
  // Opportunity counts per company, for the filter and its options.
  const oppGroups = await db.opportunity.groupBy({ by: ["companyId"], where: { userId: user.id, companyId: { not: null } }, _count: { _all: true } });
  const oppCount = new Map(oppGroups.map((g) => [g.companyId!, g._count._all]));
  const OPP_BUCKETS = [
    { value: "0", label: "No opportunities", test: (n: number) => n === 0 },
    { value: "1", label: "1 opportunity", test: (n: number) => n === 1 },
    { value: "2", label: "2 opportunities", test: (n: number) => n === 2 },
    { value: "3", label: "3 or more", test: (n: number) => n >= 3 },
  ];
  const allCompanyIds = await db.company.findMany({ where: { userId: user.id, prospect: true }, select: { id: true } });
  const bucketSize = (t: (n: number) => boolean) => allCompanyIds.filter((c) => t(oppCount.get(c.id) ?? 0)).length;
  const opps = OPP_BUCKETS.find((b) => b.value === sp.opps);
  const oppIds = opps ? allCompanyIds.filter((c) => opps.test(oppCount.get(c.id) ?? 0)).map((c) => c.id) : null;
  const sort = sp.sort === "opps" || sp.sort === "name" ? sp.sort : "score";
  const orderBy =
    sort === "opps" ? [{ opportunities: { _count: "desc" as const } }, { score: "desc" as const }, { name: "asc" as const }]
    : sort === "name" ? [{ name: "asc" as const }]
    : [{ score: "desc" as const }, { name: "asc" as const }];
  const where = { userId: user.id, prospect: true, ...filter, ...(industry === "none" ? { industry: null } : industry ? { industry } : {}), ...(oppIds ? { id: { in: oppIds } } : {}) };
  const total = await db.company.count({ where });
  const page = Math.min(pageParam(sp.page), Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const qs = (f?: string, n = 1) => {
    const q = [f ? `filter=${f}` : "", industry ? `industry=${industry}` : "", opps ? `opps=${opps.value}` : "", sort !== "score" ? `sort=${sort}` : "", n > 1 ? `page=${n}` : ""].filter(Boolean).join("&");
    return `${base}/companies${q ? `?${q}` : ""}`;
  };
  const hrefFor = (n: number) => qs(sp.filter, n);
  const companies = await db.company.findMany({ where, orderBy, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, include: { _count: { select: { opportunities: true } } } });

  return (
    <div className="space-y-6">
      <Flash ok={sp.ok} error={sp.error} />
      <PageHeader
        eyebrow={`${total} compan${total === 1 ? "y" : "ies"}`}
        title="Companies"
        sub="Prospects for your services: companies that could need what Red Star Standard sells. Open one to research it: the AI reads their website and writes a brief you can turn into a pitch or a deck."
        actions={<AddProspectSheet />}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <Segmented
            items={(
              [
                [undefined, "All"],
                ["pitch", "Worth pitching"],
                ["researched", "Researched"],
              ] as const
            ).map(([f, l]) => ({ href: qs(f), label: l, active: sp.filter === f }))}
          />
          <UsageFilters
            active={Boolean(industry || opps || sort !== "score")}
            filters={[
              {
                name: "industry",
                label: "Industry",
                value: industry ?? "",
                options: [
                  { value: "", label: `All industries (${industryCounts.reduce((n, r) => n + r._count._all, 0)})` },
                  ...known.map((r) => ({ value: r.industry!, label: `${labelOf(r.industry!)} (${r._count._all})` })).sort((a, b) => a.label.localeCompare(b.label)),
                  ...(unknownCount ? [{ value: "none", label: `Industry unknown (${unknownCount})` }] : []),
                ],
              },
              {
                name: "opps",
                label: "Opportunities",
                value: opps?.value ?? "",
                options: [{ value: "", label: "Any number" }, ...OPP_BUCKETS.map((b) => ({ value: b.value, label: `${b.label} (${bucketSize(b.test)})` }))],
              },
              {
                name: "sort",
                label: "Sort by",
                value: sort,
                options: [
                  { value: "score", label: "Best fit first" },
                  { value: "opps", label: "Most opportunities" },
                  { value: "name", label: "Name A to Z" },
                ],
              },
            ]}
          />
          <Card>
            {companies.length === 0 ? (
              <Empty>{industry || sp.filter ? "No companies match these filters." : "No prospects yet."} Use “Scan for companies” on the right, click Add a prospect, Employers from your job board are not listed here: only companies you could sell to.</Empty>
            ) : (
              <div>
                <div className="hidden grid-cols-[3rem_minmax(0,1fr)_minmax(0,14rem)_5.5rem_7rem_6rem] items-center gap-3 px-3 pb-2 text-xs font-medium uppercase tracking-wide text-muted md:grid">
                  <span>Fit</span>
                  <span>Company</span>
                  <span>Industry</span>
                  <span className="text-center">Opps</span>
                  <span>Research</span>
                  <span className="text-right">Verdict</span>
                </div>
                <div className="divide-y divide-rule">
                  {companies.map((c) => (
                    <Link
                      key={c.id}
                      href={`${base}/companies/${c.id}`}
                      className="group -mx-3 grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-3 py-2.5 transition-colors hover:bg-paper active:bg-paper-2 md:grid-cols-[3rem_minmax(0,1fr)_minmax(0,14rem)_5.5rem_7rem_6rem]"
                    >
                      <ScorePill score={c.score} />
                      <div className="min-w-0">
                        <div className="truncate font-medium group-hover:underline">{c.name}</div>
                        <div className="truncate text-xs text-muted md:hidden">{c.industry ? labelOf(c.industry) : "Industry unknown"}</div>
                      </div>
                      <div className="hidden min-w-0 md:block">
                        {c.industry ? <Chip>{labelOf(c.industry)}</Chip> : <span className="text-xs text-muted">Unknown</span>}
                      </div>
                      <div className="flex justify-center">
                        <span
                          title={`${c._count.opportunities} opportunit${c._count.opportunities === 1 ? "y" : "ies"}`}
                          className={`inline-flex min-w-8 justify-center rounded-md px-2 py-0.5 text-sm font-semibold tabular-nums ${c._count.opportunities ? "bg-info-soft text-info-ink" : "bg-paper text-muted"}`}
                        >
                          {c._count.opportunities}
                        </span>
                      </div>
                      <div className="hidden md:block">{c.research ? <Chip tone="mint">Researched</Chip> : <Chip tone="amber">To research</Chip>}</div>
                      <div className="hidden justify-end md:flex">
                        <TrackBadge track={c.recommendation} both={c.recommendBoth} />
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </Card>
          <Pagination page={page} total={total} hrefFor={hrefFor} />
        </div>
        <div className="space-y-6 self-start lg:sticky lg:top-24">
        <Card title="Find new companies">
          <form action={discoverCompaniesAction} className="space-y-3">
            <p className="text-xs leading-relaxed text-muted">
              Searches the web for real companies in your target industries and adds the ones you do not have yet, scored and ready to research.
            </p>
            {industries.length === 0 ? (
              <p className="text-sm text-ink-3">No industries selected. Choose some below.</p>
            ) : (
              <Select name="industry" defaultValue="" className={input} aria-label="Industry to scan">
                <option value="">{industries.length > DISCOVER_MAX_INDUSTRIES ? `First ${DISCOVER_MAX_INDUSTRIES} of ${industries.length} industries` : `All ${industries.length} industries`}</option>
                {industries.map((i) => (
                  <option key={i.key} value={i.key}>
                    {i.label}
                  </option>
                ))}
              </Select>
            )}
            <SubmitButton className={btnSignal} disabled={industries.length === 0} pending="Scanning…" blocking={{ title: "Scanning for new companies…", detail: "Searching the web for companies in your industries. This can take a minute or two." }}>
              Scan for companies
            </SubmitButton>
          </form>
          <details className="mt-4 border-t border-rule pt-3" open={industries.length === 0}>
            <summary className="cursor-pointer text-sm font-medium text-ink">Industries to scan ({industries.length})</summary>
            <form action={saveTargetIndustriesAction} className="mt-3 space-y-3 text-sm">
              <div className="space-y-1.5">
                {PRESET_INDUSTRIES.map((i) => (
                  <label key={i.key} className="flex items-start gap-2">
                    <input type="checkbox" name="industryKeys" value={i.key} defaultChecked={pitch.industryKeys.includes(i.key)} className="mt-1" />
                    <span>{i.label}</span>
                  </label>
                ))}
              </div>
              <div className="space-y-1">
                <label htmlFor="c-ind" className="text-xs font-medium text-ink-3">
                  Other industries (one per line, optionally “Name: keyword, keyword”)
                </label>
                <textarea id="c-ind" name="customIndustries" rows={3} defaultValue={pitch.customIndustries.join("\n")} placeholder="Energy: solar, utilities, power" className={input} />
              </div>
              <SubmitButton className={btn} pending="Saving…">
                Save industries
              </SubmitButton>
            </form>
          </details>
        </Card>
        </div>
      </div>
    </div>
  );
}
