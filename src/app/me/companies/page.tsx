import type { Metadata } from "next";
import { Select } from "@/components/select";
import Link from "@/components/nav-link";
import { addCompanyAction, discoverCompaniesAction, saveTargetIndustriesAction } from "@/app/pitch-actions";
import { SubmitButton } from "@/components/submit-button";
import { btn, btnSignal, Card, Empty, Flash, input, PAGE_SIZE, PageHeader, pageParam, Pagination, ScorePill, Segmented, TrackBadge } from "@/components/ui";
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
export default async function Companies({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string; filter?: string; page?: string }> }) {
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
  const where = { userId: user.id, ...filter };
  const total = await db.company.count({ where });
  const page = Math.min(pageParam(sp.page), Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const hrefFor = (n: number) => `${base}/companies${sp.filter || n > 1 ? "?" : ""}${[sp.filter ? `filter=${sp.filter}` : "", n > 1 ? `page=${n}` : ""].filter(Boolean).join("&")}`;
  const companies = await db.company.findMany({ where, orderBy: [{ score: "desc" }, { name: "asc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, include: { _count: { select: { opportunities: true } } } });

  return (
    <div className="space-y-6">
      <Flash ok={sp.ok} error={sp.error} />
      <PageHeader
        eyebrow={`${total} compan${total === 1 ? "y" : "ies"}`}
        title="Companies"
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
            ).map(([f, l]) => ({ href: f ? `${base}/companies?filter=${f}` : `${base}/companies`, label: l, active: sp.filter === f }))}
          />
          <Card>
            {companies.length === 0 ? (
              <Empty>No companies yet. Use “Scan for companies” on the right, add a prospect by hand, or scan for jobs: their companies show up here too.</Empty>
            ) : (
              <div className="divide-y divide-rule">
                {companies.map((c) => (
                  <Link key={c.id} href={`${base}/companies/${c.id}`} className="group -mx-3 flex items-center gap-3 rounded-md px-3 py-2 transition-colors hover:bg-paper active:bg-paper-2">
                    <ScorePill score={c.score} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium group-hover:underline">{c.name}</div>
                      <div className="flex flex-wrap gap-x-3 text-xs text-muted">
                        <span>{industries.find((i) => i.key === c.industry)?.label ?? "Industry unknown"}</span>
                        <span>
                          {c._count.opportunities} opportunit{c._count.opportunities === 1 ? "y" : "ies"}
                        </span>
                        {!c.research && <span>not researched</span>}
                      </div>
                    </div>
                    <TrackBadge track={c.recommendation} both={c.recommendBoth} />
                  </Link>
                ))}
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
        <Card tone="dark" title="Add a prospect">
          <form action={addCompanyAction} className="space-y-3">
            <input name="name" required placeholder="Company name" className={input} />
            <input name="website" placeholder="Website (e.g. example.co.ke)" className={input} />
            <textarea name="notes" rows={5} placeholder="What you know: where you found them, branches, staff size, pain points, contacts…" className={input} />
            <SubmitButton className={btnSignal}>Add company</SubmitButton>
          </form>
          <p className="mt-4 text-xs leading-relaxed text-muted">
            Places to find prospects: trade associations and member directories in your target industries, chambers of commerce, Google Maps searches by industry and town, LinkedIn company searches, and companies whose job posts show a need your services could fill.
          </p>
        </Card>
        </div>
      </div>
    </div>
  );
}
