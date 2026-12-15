import type { Metadata } from "next";
import { Select } from "@/components/select";
import Link from "@/components/nav-link";
import { bulkGrantAction, grantCreditsAction } from "@/app/credit-actions";
import { SubmitButton } from "@/components/submit-button";
import { FilterButton } from "@/components/filter-button";
import { btn, btnGhost, Card, Chip, Empty, Flash, input, PageHeader, pageParam, Pagination } from "@/components/ui";
import { BarList, DailyBars } from "@/components/usage-charts";
import { requireSuper } from "@/lib/auth";
import { cfg, loadConfig } from "@/lib/config";
import { ACTION_LABEL, actionLabel, ALL_ACTIONS, dailyCreditsUsed, spendStatus } from "@/lib/credits";
import { AUDIENCE_LABEL, ledgerWhere, type LedgerFilter } from "@/lib/credits-admin";
import { db } from "@/lib/db";

export const metadata: Metadata = { title: "Admin: credits" };

type SP = LedgerFilter & { ok?: string; error?: string; page?: string };
const PER_PAGE = 50;
const ksh = (n: number, digits = 0) => `KSh ${n.toLocaleString("en-KE", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const ACTION_FILTERS: [string, string][] = [
  ["", "All movements"],
  ["charges", "AI actions"],
  ["refunds", "Refunds"],
  ["grants", "Credits added"],
  ["expire", "Expiries"],
  ...ALL_ACTIONS.map((a): [string, string] => [a, ACTION_LABEL[a]]),
  ["purchase", "Top-ups"],
  ["allowance", "Plan allowances"],
];

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="rounded-md bg-white p-4 shadow-[var(--shadow-card)]">
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-ink">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/**
 * Admin: balances, monthly usage against the caps, estimated vs real provider cost, cost by provider and model, the
 * heaviest users, single and bulk grants, and the full ledger with filters and CSV export.
 */
export default async function AdminCredits({ searchParams }: { searchParams: Promise<SP> }) {
  await requireSuper();
  const sp = await searchParams;
  await loadConfig();
  const caps = cfg().credits.monthlyCaps;
  const now = new Date();
  const since = new Date(now.getFullYear(), now.getMonth(), 1);
  const filter: LedgerFilter = { q: sp.q, action: sp.action, from: sp.from, to: sp.to };
  const where = ledgerWhere(filter);

  const [users, balances, monthRows, spend, daily, byModel, byUserCost, byUserCredits, estimates, actuals, unlinked, ledgerTotal, monthCredits] = await Promise.all([
    db.user.findMany({ orderBy: [{ role: "asc" }, { createdAt: "asc" }], select: { id: true, email: true, name: true, role: true, freeUntil: true, creditOverrides: true } }),
    db.creditLot.groupBy({ by: ["userId"], where: { remaining: { gt: 0 }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, _sum: { remaining: true } }),
    db.creditLedger.groupBy({ by: ["userId", "action"], where: { createdAt: { gte: since }, NOT: { action: { startsWith: "refund:" } } }, _count: true }),
    spendStatus(),
    dailyCreditsUsed(30),
    db.aiCall.groupBy({ by: ["provider", "model"], where: { createdAt: { gte: since } }, _sum: { costKes: true, inputTokens: true, outputTokens: true }, _count: true }),
    db.aiCall.groupBy({ by: ["userId"], where: { createdAt: { gte: since }, userId: { not: null } }, _sum: { costKes: true }, orderBy: { _sum: { costKes: "desc" } }, take: 8 }),
    db.creditLedger.groupBy({ by: ["userId"], where: { createdAt: { gte: since }, OR: [{ action: { in: ALL_ACTIONS } }, { action: { startsWith: "refund:" } }] }, _sum: { credits: true }, orderBy: { _sum: { credits: "asc" } }, take: 8 }),
    db.creditLedger.groupBy({ by: ["action"], where: { createdAt: { gte: since }, action: { in: ALL_ACTIONS } }, _count: true, _sum: { costEstimateKes: true } }),
    db.$queryRaw<{ action: string; n: bigint; kes: string | null }[]>`
      SELECT l."action", COUNT(DISTINCT l."id") AS n, SUM(a."costKes")::text AS kes
      FROM "AiCall" a JOIN "CreditLedger" l ON l."id" = a."ledgerId"
      WHERE l."createdAt" >= ${since}
      GROUP BY l."action"`,
    db.aiCall.aggregate({ where: { createdAt: { gte: since }, ledgerId: null }, _sum: { costKes: true }, _count: true }),
    db.creditLedger.count({ where }),
    db.creditLedger.aggregate({ where: { createdAt: { gte: since }, OR: [{ action: { in: ALL_ACTIONS } }, { action: { startsWith: "refund:" } }] }, _sum: { credits: true } }),
  ]);
  const page = Math.min(pageParam(sp.page), Math.max(1, Math.ceil(ledgerTotal / PER_PAGE)));
  const ledger = await db.creditLedger.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PER_PAGE, take: PER_PAGE, include: { user: { select: { email: true } } } });
  const realByRow = ledger.length ? await db.aiCall.groupBy({ by: ["ledgerId"], where: { ledgerId: { in: ledger.map((r) => r.id) } }, _sum: { costKes: true } }) : [];
  const realOf = new Map(realByRow.map((r) => [r.ledgerId, Number(r._sum.costKes ?? 0)]));
  const actorIds = [...new Set(ledger.map((r) => r.actorId).filter((x): x is string => !!x))];
  const actorEmail = new Map((actorIds.length ? await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, email: true } }) : []).map((u) => [u.id, u.email]));

  const emailOf = new Map(users.map((u) => [u.id, u.email]));
  const bal = (id: string) => balances.find((b) => b.userId === id)?._sum.remaining ?? 0;
  const used = (id: string, actions: string[]) => monthRows.filter((r) => r.userId === id && actions.includes(r.action)).reduce((n, r) => n + r._count, 0);
  const JOB = ["application", "import"];
  const PITCH = ["pitch", "research"];
  const realTotal = byModel.reduce((s, r) => s + Number(r._sum.costKes ?? 0), 0);
  const actualOf = new Map(actuals.map((a) => [a.action, { n: Number(a.n), kes: Number(a.kes ?? 0) }]));

  const base: Record<string, string> = Object.fromEntries(Object.entries(filter).filter(([, v]) => v)) as Record<string, string>;
  const pageHref = (n: number) => `/app/admin/credits?${new URLSearchParams({ ...base, ...(n > 1 ? { page: String(n) } : {}) })}#ledger`;
  const csvHref = `/api/admin/credits?${new URLSearchParams(base)}`;

  return (
    <div className="space-y-6">
      <Flash ok={sp.ok} error={sp.error} />
      <PageHeader
        title="Credits and usage"
        sub='Costs, caps, the signup grant and the low-balance line are edited in App configuration (section "credits"); model prices and provider budgets in section "ai". The superuser is never limited.'
        actions={
          <>
            <Link href="/app/admin/config" className={btn}>
              App configuration
            </Link>
            <Link href="/app/admin" className="link text-sm font-medium">
              Back to admin
            </Link>
          </>
        }
      />

      <Card title="Monthly spend guard" tone={spend.state === "ok" ? undefined : "dark"}>
        <p className="text-sm">
          {spend.state === "paused" ? <b>AI is PAUSED for all clients.</b> : spend.state === "alert" ? <b>Alert level reached: free-trial usage is paused, paying users continue.</b> : <b>Within budget.</b>} Spend for {spend.monthKey}:{" "}
          {ksh(spend.spentKes)} (the higher of the estimate, {ksh(spend.estimatedKes)}, and the real AI cost, {ksh(spend.actualKes)}). Alert at {ksh(spend.alertKes)}, pause at {ksh(spend.pauseKes)};
          the owner is emailed at each level and is never paused. Daily limit {cfg().credits.dailyLimit} AI actions per user.
        </p>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Real AI cost this month" value={ksh(realTotal)} sub={`${byModel.reduce((s, r) => s + r._count, 0)} AI calls`} />
        <Stat label="Estimated cost" value={ksh(spend.estimatedKes)} sub="from the per-action estimates" />
        <Stat label="Credits used this month" value={-(monthCredits._sum.credits ?? 0)} sub="net of refunds" />
        <Stat label="Not tied to an action" value={ksh(Number(unlinked._sum.costKes ?? 0))} sub={`${unlinked._count} calls: scans, company profiles`} />
      </div>

      <Card title="Credits used per day, all accounts (last 30 days)">
        <DailyBars series={daily} label="Credits used per day" empty="No credits used in the last 30 days." />
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="Real cost by provider and model (this month)">
          <BarList
            empty="No AI calls this month."
            rows={byModel
              .map((r) => ({ r, kes: Number(r._sum.costKes ?? 0) }))
              .sort((a, b) => b.kes - a.kes || b.r._count - a.r._count)
              .map(({ r, kes }) => ({
                key: `${r.provider}:${r.model}`,
                label: (
                  <>
                    <b>{r.provider}</b> <span className="text-muted">{r.model}</span>
                  </>
                ),
                value: kes || r._count / 1e6,
                display: ksh(kes, kes < 10 ? 2 : 0),
                sub: `${r._count} calls · ${Math.round(((r._sum.inputTokens ?? 0) + (r._sum.outputTokens ?? 0)) / 1000)}k tokens`,
              }))}
          />
        </Card>
        <Card title="Heaviest accounts (this month)">
          <div className="grid gap-6 sm:grid-cols-2">
            <div>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Real AI cost</h3>
              <BarList
                empty="No AI calls yet."
                rows={byUserCost.map((r) => ({ key: r.userId!, label: <Link href={`/app/admin/users/${r.userId}`} className="link">{emailOf.get(r.userId!) ?? "deleted"}</Link>, value: Number(r._sum.costKes ?? 0), display: ksh(Number(r._sum.costKes ?? 0), 2) }))}
              />
            </div>
            <div>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Credits used</h3>
              <BarList
                empty="No credits used yet."
                rows={byUserCredits.filter((r) => (r._sum.credits ?? 0) < 0).map((r) => ({ key: r.userId, label: <Link href={`/app/admin/users/${r.userId}`} className="link">{emailOf.get(r.userId) ?? "deleted"}</Link>, value: -(r._sum.credits ?? 0), display: String(-(r._sum.credits ?? 0)) }))}
              />
            </div>
          </div>
        </Card>
      </div>

      <Card title="Estimated vs real cost per action (this month)">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="py-2 pr-4 font-medium">Action</th>
                <th className="py-2 pr-4 text-right font-medium">Times</th>
                <th className="py-2 pr-4 text-right font-medium">Credits each</th>
                <th className="py-2 pr-4 text-right font-medium">Estimate each</th>
                <th className="py-2 pr-4 text-right font-medium">Real average</th>
                <th className="py-2 text-right font-medium">Real per credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {ALL_ACTIONS.map((a) => {
                const est = estimates.find((e) => e.action === a);
                const act = actualOf.get(a);
                const avg = act && act.n ? act.kes / act.n : null;
                const credits = cfg().credits.costs[a] ?? 1;
                const estEach = cfg().credits.costKes[a] ?? 0;
                return (
                  <tr key={a}>
                    <td className="py-2 pr-4">{ACTION_LABEL[a]}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{est?._count ?? 0}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{credits}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{ksh(estEach)}</td>
                    <td className={`py-2 pr-4 text-right tabular-nums ${avg !== null && avg > estEach ? "font-semibold text-warn-ink" : ""}`}>{avg === null ? "no data" : ksh(avg, 2)}</td>
                    <td className="py-2 text-right tabular-nums">{avg === null ? "" : ksh(avg / credits, 2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted">
          Real cost comes from each AI call&apos;s tokens and the model prices in configuration section &quot;ai&quot;. Where the real average is above the estimate (highlighted), raise costKes or the credit price for that action.
        </p>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card title="Accounts">
            <ul className="divide-y divide-rule">
              {users.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/app/admin/users/${u.id}`} className="block truncate font-medium hover:underline">
                      {u.name ?? u.email}
                    </Link>
                    <div className="text-xs text-muted">
                      {u.email} · jobs {used(u.id, JOB)}/{caps.JOB || "∞"} · pitches {used(u.id, PITCH)}/{caps.PITCH || "∞"} this month
                      {u.freeUntil && u.freeUntil > now ? ` · free until ${u.freeUntil.toLocaleDateString("en-GB")}` : ""}
                      {u.creditOverrides ? " · custom limits" : ""}
                    </div>
                  </div>
                  <Chip>{u.role === "SUPERUSER" ? "owner" : "member"}</Chip>
                  {u.role === "SUPERUSER" ? <Chip tone="cream">unlimited</Chip> : <Chip tone={bal(u.id) > 0 ? "mint" : "cream"}>{bal(u.id)} credits</Chip>}
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <div className="space-y-6">
          <Card tone="dark" title="Grant credits">
            <form action={grantCreditsAction} className="space-y-3">
              <Select name="userId" required className={input} aria-label="User" defaultValue="">
                <option value="" disabled>
                  Choose a user
                </option>
                {users
                  .filter((u) => u.role !== "SUPERUSER")
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.email}
                    </option>
                  ))}
              </Select>
              <input name="credits" type="number" step="1" required placeholder="Credits (negative removes)" className={input} aria-label="Credits" />
              <input name="note" required maxLength={200} placeholder="Reason (shown in their history)" className={input} aria-label="Reason" />
              <input name="expiresDays" type="number" min={1} max={3650} step="1" placeholder="Expires after N days (blank = never)" className={input} aria-label="Expires after days" />
              <SubmitButton className={btn} pending="Saving…">
                Apply
              </SubmitButton>
            </form>
          </Card>
          <Card title="Bulk grant">
            <form action={bulkGrantAction} className="space-y-3">
              <Select name="audience" required className={input} aria-label="Who gets the credits" defaultValue="all">
                {Object.entries(AUDIENCE_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
              <input name="credits" type="number" min={1} max={10000} step="1" required placeholder="Credits per account" className={input} aria-label="Credits per account" />
              <input name="note" required maxLength={200} placeholder="Reason (shown in each history)" className={input} aria-label="Reason" />
              <input name="expiresDays" type="number" min={1} max={3650} step="1" placeholder="Expires after N days (blank = never)" className={input} aria-label="Expires after days" />
              <SubmitButton className={btnGhost} pending="Granting…" confirm="Give these credits to every account in this group?">
                Grant to all
              </SubmitButton>
            </form>
          </Card>
        </div>
      </div>

      <section id="ledger">
        <Card
          title={`Ledger (${ledgerTotal.toLocaleString("en-KE")})`}
          actions={
            <a href={csvHref} className={`${btnGhost} !min-h-8 !px-3 !py-1`}>
              CSV
            </a>
          }
        >
          <form method="get" action="/app/admin/credits#ledger" className="mb-4 grid gap-2 sm:grid-cols-[1fr_auto_auto_auto_auto]">
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Email or note" className={input} aria-label="Search by email or note" />
            <Select name="action" defaultValue={sp.action ?? ""} className={input} aria-label="Kind of movement">
              {ACTION_FILTERS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
            <input name="from" type="date" defaultValue={sp.from ?? ""} className={input} aria-label="From date" />
            <input name="to" type="date" defaultValue={sp.to ?? ""} className={input} aria-label="To date" />
            <div className="flex gap-2">
              <FilterButton className={btn}>Filter</FilterButton>
              {Object.keys(base).length > 0 && (
                <Link href="/app/admin/credits#ledger" className={btnGhost}>
                  Clear
                </Link>
              )}
            </div>
          </form>
          {ledger.length === 0 ? (
            <Empty>Nothing matches.</Empty>
          ) : (
            <ul className="divide-y divide-rule text-sm">
              {ledger.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
                  <span className="w-36 shrink-0 text-xs text-muted">{r.createdAt.toLocaleString("en-GB")}</span>
                  <Link href={`/app/admin/users/${r.userId}`} className="w-48 min-w-0 truncate hover:underline">
                    {r.user.email}
                  </Link>
                  <span className="min-w-0 flex-1">
                    {actionLabel(r.action)}
                    {(r.note || r.actorId) && (
                      <span className="block truncate text-xs text-muted">
                        {r.note}
                        {r.actorId ? ` · by ${actorEmail.get(r.actorId) ?? "admin"}` : ""}
                      </span>
                    )}
                  </span>
                  <span className="w-14 text-right tabular-nums">{r.credits > 0 ? `+${r.credits}` : r.credits}</span>
                  <span className="w-28 text-right text-xs text-muted tabular-nums" title="estimated · real">
                    {Number(r.costEstimateKes).toFixed(0)}
                    {realOf.has(r.id) ? ` · ${realOf.get(r.id)!.toFixed(2)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3">
            <Pagination page={page} total={ledgerTotal} pageSize={PER_PAGE} hrefFor={pageHref} />
          </div>
          <p className="mt-2 text-xs text-muted">Last column: estimated KSh · real KSh from the AI calls the action made.</p>
        </Card>
      </section>
    </div>
  );
}
