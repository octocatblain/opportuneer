/**
 * Real AI usage: one AiCall row per provider call, with tokens and cost from the model price table (config "ai").
 *  - The row is written before the call, so a call that fails but is still billed counts towards the daily cap.
 *  - The daily paid-call cap (AI_DAILY_PAID_CALL_LIMIT) and each provider's monthly budget are checked from these rows,
 *    so the web app and the scan share them, on any number of servers.
 *  - Calls made inside withAiContext() are linked to the account and to the credit charge they served.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { cfg, scopedUserId } from "@/lib/config";
import { dailyLimit, refreshAi } from "@/lib/ai/keys";
import { db, getSetting, setSetting } from "@/lib/db";

export type Usage = { input: number; output: number; searches?: number };
export type Tracked<T> = { value: T; model: string; usage: Usage };

/** Providers that bill per call (Gemini's free tier does not). */
export const PAID_PROVIDERS = ["claude", "openai", "deepseek"];

type Ctx = { userId?: string; ledgerId?: string; task?: string };
const ctx = new AsyncLocalStorage<Ctx>();

/** Link the AI calls made inside fn to an account and, optionally, the credit charge they serve. */
export function withAiContext<T>(c: Ctx, fn: () => Promise<T>): Promise<T> {
  return ctx.run({ ...ctx.getStore(), ...c }, fn);
}

const dayStart = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};
const monthStart = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1);
};
const monthKey = () => new Date().toISOString().slice(0, 7);

/** Price per million tokens for a model: exact id, else the longest key the id starts with, else zero. */
export function modelPrice(model: string): { input: number; output: number } {
  const table = cfg().ai.pricesUsd ?? {};
  if (table[model]) return table[model];
  const key = Object.keys(table)
    .filter((k) => model.startsWith(k))
    .sort((a, b) => b.length - a.length)[0];
  return key ? table[key] : { input: 0, output: 0 };
}

export function callCostUsd(provider: string, model: string, u: Usage): number {
  const p = modelPrice(model);
  const search = (cfg().ai.searchUsd?.[provider] ?? 0) * (u.searches ?? 0);
  return (u.input * p.input + u.output * p.output) / 1_000_000 + search;
}

export function dailyPaidLimit() {
  return dailyLimit();
}

export function paidCallsToday() {
  return db.aiCall.count({
    where: { provider: { in: PAID_PROVIDERS }, createdAt: { gte: dayStart() } },
  });
}

/** Real cost (KES) per provider so far this calendar month. */
export async function providerSpendThisMonth(): Promise<
  Record<string, number>
> {
  const rows = await db.aiCall.groupBy({
    by: ["provider"],
    where: { createdAt: { gte: monthStart() } },
    _sum: { costKes: true },
  });
  return Object.fromEntries(
    rows.map((r) => [r.provider, Number(r._sum.costKes ?? 0)]),
  );
}

/** Who to tell about spend alerts: ADMIN_ALERT_EMAIL, else every owner account. */
export async function adminAlertEmails(): Promise<string[]> {
  const fixed = (process.env.ADMIN_ALERT_EMAIL ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (fixed.length) return fixed;
  return (
    await db.user.findMany({
      where: { role: "SUPERUSER" },
      select: { email: true },
    })
  ).map((u) => u.email);
}

/** Send one admin alert per key (e.g. per provider per month). Never throws. */
export async function alertAdminsOnce(
  key: string,
  subject: string,
  text: string,
) {
  try {
    if (await getSetting<unknown>(key, null)) return;
    await setSetting(key, { at: new Date().toISOString() });
    const { sendMail } = await import("@/lib/mail");
    for (const to of await adminAlertEmails())
      await sendMail(to, subject, text);
  } catch (e) {
    console.error("[ai] admin alert failed:", (e as Error).message);
  }
}

/**
 * Run one provider call with the daily paid-call cap and the provider's monthly budget enforced, and log it with its
 * real tokens and cost. `model` is the model expected to answer; the call reports the one that did.
 */
export async function trackCall<T>(
  provider: string,
  kind: "text" | "research",
  model: string,
  call: () => Promise<Tracked<T>>,
): Promise<T> {
  if (PAID_PROVIDERS.includes(provider)) {
    await refreshAi();
    const limit = dailyPaidLimit();
    if ((await paidCallsToday()) >= limit)
      throw new Error(
        `daily paid-call limit reached (${limit}); raise it under My Workspace → AI usage`,
      );
  }
  const budget = cfg().ai.budgetsKes?.[provider] ?? 0;
  if (budget > 0) {
    const spent = (await providerSpendThisMonth())[provider] ?? 0;
    if (spent >= budget) {
      void alertAdminsOnce(
        `budgetAlert:${provider}:${monthKey()}`,
        `Opportuneer: ${provider} reached its monthly AI budget`,
        `${provider} has used KES ${Math.round(spent).toLocaleString("en-KE")} of its KES ${budget.toLocaleString("en-KE")} budget this month, so the app now skips it and uses the next provider. Change the budget in App configuration, section "ai" (budgetsKes).`,
      );
      throw new Error(`monthly budget reached (KES ${budget})`);
    }
  }
  const c = ctx.getStore();
  const row = await db.aiCall
    .create({
      data: {
        provider,
        model,
        kind,
        userId: c?.userId ?? scopedUserId() ?? null,
        ledgerId: c?.ledgerId ?? null,
        task: c?.task ?? null,
      },
    })
    .catch(() => null);
  const started = Date.now();
  try {
    const out = await call();
    if (row) {
      const usd = callCostUsd(provider, out.model, out.usage);
      await db.aiCall
        .update({
          where: { id: row.id },
          data: {
            model: out.model,
            ok: true,
            inputTokens: Math.round(out.usage.input),
            outputTokens: Math.round(out.usage.output),
            searches: out.usage.searches ?? 0,
            costUsd: usd,
            costKes: usd * cfg().fx.kesPerUsd,
            durationMs: Date.now() - started,
          },
        })
        .catch(() => {});
    }
    return out.value;
  } catch (e) {
    if (row)
      await db.aiCall
        .update({
          where: { id: row.id },
          data: {
            ok: false,
            error: (e as Error).message.slice(0, 500),
            durationMs: Date.now() - started,
          },
        })
        .catch(() => {});
    throw e;
  }
}

/** One account's real AI usage over the last `days` days: totals, per activity, per day and the latest calls. */
/** `account`: a user id, "all" for every account, or "none" for calls with no account (the background scan). */
export type UsageFilter = {
  days?: number;
  page?: number;
  pageSize?: number;
  provider?: string;
  task?: string;
  status?: string;
};

export async function aiUsageFor(account: string, f: UsageFilter = {}) {
  const { days = 30, page = 1, pageSize = 25 } = f;
  const who =
    account === "all"
      ? {}
      : account === "none"
        ? { userId: null }
        : { userId: account };
  const since = new Date(Date.now() - (days - 1) * 86_400_000);
  since.setHours(0, 0, 0, 0);
  const period = { ...who, createdAt: { gte: since } };
  const where = {
    ...period,
    ...(f.provider ? { provider: f.provider } : {}),
    ...(f.task ? { task: f.task === "other" ? null : f.task } : {}),
    ...(f.status === "ok"
      ? { ok: true }
      : f.status === "failed"
        ? { ok: false }
        : {}),
  };
  const prevSince = new Date(since.getTime() - days * 86_400_000);
  const sums = {
    _count: true,
    _sum: {
      inputTokens: true,
      outputTokens: true,
      searches: true,
      costKes: true,
    },
  } as const;
  const [
    byTask,
    rows,
    recentTotal,
    recent,
    byProvider,
    byModel,
    failed,
    avg,
    prev,
    costliest,
    byAccount,
    everyAccount,
    provOpts,
    taskOpts,
  ] = await Promise.all([
    db.aiCall.groupBy({
      by: ["task"],
      where,
      _count: true,
      _sum: {
        inputTokens: true,
        outputTokens: true,
        searches: true,
        costKes: true,
      },
    }),
    db.aiCall.findMany({ where, select: { createdAt: true, costKes: true } }),
    db.aiCall.count({ where }),
    db.aiCall.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { user: { select: { email: true } } },
    }),
    db.aiCall.groupBy({ by: ["provider"], where, ...sums }),
    db.aiCall.groupBy({ by: ["model"], where, ...sums }),
    f.status === "ok"
      ? Promise.resolve(0)
      : db.aiCall.count({ where: { ...where, ok: false } }),
    db.aiCall.aggregate({
      where: { ...where, ok: true },
      _avg: { durationMs: true },
    }),
    db.aiCall.aggregate({
      where: { ...where, createdAt: { gte: prevSince, lt: since } },
      _count: true,
      _sum: { costKes: true },
    }),
    db.aiCall.findFirst({
      where,
      orderBy: { costKes: "desc" },
      select: {
        createdAt: true,
        task: true,
        provider: true,
        model: true,
        costKes: true,
      },
    }),
    db.aiCall.groupBy({ by: ["userId"], where, ...sums }),
    db.aiCall.groupBy({ by: ["userId"], _count: true }),
    db.aiCall.groupBy({ by: ["provider"], where: period, _count: true }),
    db.aiCall.groupBy({ by: ["task"], where: period, _count: true }),
  ]);
  const ledgerIds = recent
    .map((c) => c.ledgerId)
    .filter((x): x is string => !!x);
  const ledger = new Map(
    (
      await db.creditLedger.findMany({
        where: { id: { in: ledgerIds } },
        select: { id: true, action: true, credits: true, note: true },
      })
    ).map((l) => [l.id, l]),
  );
  const ids = [
    ...new Set(
      [...byAccount, ...everyAccount]
        .map((r) => r.userId)
        .filter((x): x is string => !!x),
    ),
  ];
  const emails = new Map(
    (
      await db.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, email: true },
      })
    ).map((u) => [u.id, u.email]),
  );
  const nameOf = (id: string | null) =>
    id ? (emails.get(id) ?? "Deleted account") : "No account (background scan)";
  const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const per = new Map<string, number>();
  for (const r of rows)
    per.set(
      key(r.createdAt),
      (per.get(key(r.createdAt)) ?? 0) + Number(r.costKes),
    );
  const daily = Array.from({ length: days }, (_, i) => {
    const d = new Date(since.getTime() + i * 86_400_000);
    return { date: d, n: per.get(key(d)) ?? 0 };
  });
  const tasks = byTask
    .map((t) => ({
      task: t.task,
      calls: t._count,
      tokens: (t._sum.inputTokens ?? 0) + (t._sum.outputTokens ?? 0),
      searches: t._sum.searches ?? 0,
      costKes: Number(t._sum.costKes ?? 0),
    }))
    .sort((a, b) => b.costKes - a.costKes || b.calls - a.calls);
  const total = tasks.reduce(
    (s, t) => ({
      calls: s.calls + t.calls,
      tokens: s.tokens + t.tokens,
      searches: s.searches + t.searches,
      costKes: s.costKes + t.costKes,
    }),
    { calls: 0, tokens: 0, searches: 0, costKes: 0 },
  );
  const group = <K extends "provider" | "model">(
    rows: typeof byProvider | typeof byModel,
    k: K,
  ) =>
    (rows as unknown as Record<string, unknown>[])
      .map((r) => {
        const sum = r._sum as {
          inputTokens: number | null;
          outputTokens: number | null;
          searches: number | null;
          costKes: unknown;
        };
        return {
          name: String(r[k]),
          calls: r._count as number,
          tokens: (sum.inputTokens ?? 0) + (sum.outputTokens ?? 0),
          costKes: Number(sum.costKes ?? 0),
        };
      })
      .sort((a, b) => b.costKes - a.costKes || b.calls - a.calls);
  return {
    providerOptions: provOpts.map((r) => r.provider).sort(),
    taskOptions: taskOpts.map((r) => r.task ?? "other").sort(),
    accounts: everyAccount
      .map((r) => ({
        id: r.userId ?? "none",
        label: nameOf(r.userId),
        calls: r._count,
      }))
      .sort((a, b) => b.calls - a.calls),
    byAccount: byAccount
      .map((r) => ({
        name: nameOf(r.userId),
        calls: r._count,
        tokens: (r._sum.inputTokens ?? 0) + (r._sum.outputTokens ?? 0),
        costKes: Number(r._sum.costKes ?? 0),
      }))
      .sort((a, b) => b.costKes - a.costKes || b.calls - a.calls),
    days,
    total,
    tasks,
    daily,
    recent: recent.map((c) => ({
      ...c,
      ledger: c.ledgerId ? (ledger.get(c.ledgerId) ?? null) : null,
    })),
    recentTotal,
    providers: group(byProvider, "provider"),
    models: group(byModel, "model"),
    failed,
    avgMs: avg._avg.durationMs ?? 0,
    prev: { calls: prev._count, costKes: Number(prev._sum.costKes ?? 0) },
    costliest: costliest
      ? { ...costliest, costKes: Number(costliest.costKes) }
      : null,
    busiest: daily.reduce((a, b) => (b.n > a.n ? b : a), daily[0]),
  };
}
