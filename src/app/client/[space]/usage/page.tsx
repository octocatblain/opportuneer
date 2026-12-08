import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { checkoutAction } from "@/app/billing-actions";
import { SubmitButton } from "@/components/submit-button";
import { btn, btnSignal, Card, Chip, Empty, Flash, PageHeader, PAGE_SIZE, pageParam, Pagination } from "@/components/ui";
import { DailyBars } from "@/components/usage-charts";
import { requireSpace } from "@/lib/auth";
import { billingState } from "@/lib/billing";
import { ACTION_LABEL, actionCosts, actionLabel, ALL_ACTIONS, dailyCreditsUsed, LOT_LABEL, usageSummary } from "@/lib/credits";
import { db } from "@/lib/db";
import { paystackConfigured } from "@/lib/paystack";
import { kes, PLANS, priceLine, TOPUP } from "@/lib/plans";
import { clientBase, isSpace } from "@/lib/spaces";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Usage and credits" };

const date = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const ACCESS_LABEL = { owner: "Owner account", free: "Free period", active: "Active", grace: "Payment overdue", needs_plan: "No active plan" } as const;

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="rounded-md bg-white p-4 shadow-[var(--shadow-card)]">
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-ink">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** The account's credits: balance by lot, limits, plan and top-ups, a 30-day chart and the full history. */
export default async function Usage({ params, searchParams }: { params: Promise<{ space: string }>; searchParams: Promise<{ ok?: string; error?: string; page?: string }> }) {
  const { space } = await params;
  if (!isSpace(space)) notFound();
  const user = await requireSpace(space);
  const sp = await searchParams;
  const [u, costs, billing, daily, total, payments] = await Promise.all([
    usageSummary(user.id),
    actionCosts(user.id),
    billingState(user.id),
    dailyCreditsUsed(30, user.id),
    db.creditLedger.count({ where: { userId: user.id } }),
    db.payment.findMany({ where: { userId: user.id, status: { in: ["SUCCESS", "REFUNDED"] } }, orderBy: { createdAt: "desc" }, take: 12 }),
  ]);
  const page = Math.min(pageParam(sp.page), Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const rows = await db.creditLedger.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE });
  const base = `${clientBase(space)}/usage`;
  const payOn = paystackConfigured();
  const low = !u.owner && !u.free && u.balance < 20;
  const cap = (n: number) => (n > 0 ? n : "∞");
  const plan = PLANS[billing.plan];

  return (
    <div className="space-y-6">
      <Flash ok={sp.ok} error={sp.error} />
      <PageHeader title="Usage and credits" sub="Each AI action uses credits. A failed action is refunded automatically. Your plan allowance is used before top-ups, and top-ups never expire." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Credits left" value={u.owner ? "Unlimited" : u.balance} sub={u.owner ? "Owner account" : u.free && u.freeUntil ? `Free until ${date(u.freeUntil)}: actions cost nothing` : low ? "Running low" : undefined} />
        <Stat label="Used this month" value={u.month.credits} sub="credits, after refunds" />
        <Stat label="AI actions today" value={`${u.today} / ${cap(u.rules.dailyLimit)}`} sub="resets at midnight" />
        <Stat label="This month's limits" value={`${u.month.JOB} / ${cap(u.rules.monthlyCaps.JOB)} · ${u.month.PITCH} / ${cap(u.rules.monthlyCaps.PITCH)}`} sub="job actions · pitch actions" />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Credits used per day (last 30 days)">
            <DailyBars series={daily} label="Credits used per day" empty="No credits used in the last 30 days." />
          </Card>

          <Card title="History">
            {rows.length === 0 ? (
              <Empty>Nothing yet.</Empty>
            ) : (
              <ul className="divide-y divide-rule text-sm">
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
                    <span className="w-32 shrink-0 text-xs text-muted">{r.createdAt.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{r.action === "grant" && r.credits < 0 ? "Credits removed by the team" : actionLabel(r.action)}</span>
                      {r.note && <span className="block truncate text-xs text-muted">{r.note}</span>}
                    </span>
                    <span className={`w-16 text-right tabular-nums ${r.credits > 0 ? "text-success" : ""}`}>{r.credits > 0 ? `+${r.credits}` : r.credits === 0 ? "free" : r.credits}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3">
              <Pagination page={page} total={total} hrefFor={(n) => (n > 1 ? `${base}?page=${n}` : base)} />
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          {!u.owner && (
            <Card title="Your credits">
              {u.lots.length === 0 ? (
                <p className="text-sm text-muted">No credits left.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {u.lots.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-3">
                      <span className="min-w-0">
                        <span className="font-medium">{LOT_LABEL[l.source] ?? l.source}</span>
                        <span className="block text-xs text-muted">{l.expiresAt ? `expires ${date(l.expiresAt)}` : "never expires"}</span>
                      </span>
                      <span className="tabular-nums">
                        {l.remaining}
                        <span className="text-xs text-muted"> / {l.credits}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {!u.owner && (
            <Card title="Plan" tone="dark">
              <div className="space-y-3 text-sm">
                <div className="flex items-center gap-2">
                  <b>{plan.name}</b>
                  <Chip tone={billing.access === "active" || billing.access === "free" ? "mint" : billing.access === "grace" ? "amber" : "light"}>{ACCESS_LABEL[billing.access]}</Chip>
                </div>
                <p className="text-ink-3">
                  {billing.subscription && billing.access === "active"
                    ? `Paid until ${date(billing.subscription.currentPeriodEnd)}. ${plan.credits} credits each month.`
                    : billing.access === "grace" && billing.subscription?.graceUntil
                      ? `Your renewal is overdue. AI actions keep working until ${date(billing.subscription.graceUntil)}.`
                      : billing.access === "free"
                        ? priceLine(billing.price, billing.plan)
                        : `${priceLine(billing.price, billing.plan)}, with ${plan.credits} credits each month.`}
                </p>
                {billing.access !== "free" && (
                  <form action={checkoutAction}>
                    <input type="hidden" name="kind" value="plan" />
                    <input type="hidden" name="plan" value={billing.plan} />
                    <SubmitButton className={btnSignal} pending="Opening checkout…" disabled={!payOn}>
                      {billing.access === "active" ? "Renew for another month" : "Pay for the plan"} ({kes(billing.price.amountKes)})
                    </SubmitButton>
                  </form>
                )}
                <form action={checkoutAction} className="border-t border-rule pt-3">
                  <input type="hidden" name="kind" value="topup" />
                  <p className="mb-2 text-ink-3">
                    Need more? {TOPUP.credits} extra credits for {kes(TOPUP.priceKes)}. They never expire.
                  </p>
                  <SubmitButton className={btn} pending="Opening checkout…" disabled={!payOn}>
                    Buy {TOPUP.credits} credits
                  </SubmitButton>
                </form>
                {!payOn && <p className="text-xs text-muted">Online payment (card or M-Pesa) isn&apos;t switched on yet. Ask the team to add credits.</p>}
              </div>
            </Card>
          )}

          <Card title="What things cost">
            <ul className="space-y-1 text-sm">
              {ALL_ACTIONS.map((a) => (
                <li key={a} className="flex justify-between gap-3">
                  <span>{ACTION_LABEL[a]}</span>
                  <span className="tabular-nums">{costs[a] === 0 ? "free" : `${costs[a]} credits`}</span>
                </li>
              ))}
            </ul>
          </Card>

          {payments.length > 0 && (
            <Card title="Payments">
              <ul className="space-y-2 text-sm">
                {payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3">
                    <span className="min-w-0">
                      <span className="font-medium">{p.kind === "TOPUP" ? "Top-up" : `${p.plan ? PLANS[p.plan].name : ""} plan`}</span>
                      <span className="block text-xs text-muted">
                        {p.receiptNo} · {date(p.paidAt ?? p.createdAt)}
                        {p.status === "REFUNDED" ? " · refunded" : ""}
                      </span>
                    </span>
                    <span className="tabular-nums">{kes(p.amountKes)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
