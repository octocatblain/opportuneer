/**
 * Real AI usage: one AiCall row per provider call, with tokens and cost from the model price table (config "ai").
 *  - The row is written before the call, so a call that fails but is still billed counts towards the daily cap.
 *  - The daily paid-call cap (AI_DAILY_PAID_CALL_LIMIT) and each provider's monthly budget are checked from these rows,
 *    so the web app and the scan share them, on any number of servers.
 *  - Calls made inside withAiContext() are linked to the account and to the credit charge they served.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { cfg, scopedUserId } from "@/lib/config";
import { db, getSetting, setSetting } from "@/lib/db";

export type Usage = { input: number; output: number; searches?: number };
export type Tracked<T> = { value: T; model: string; usage: Usage };

/** Providers that bill per call (Gemini's free tier does not). */
export const PAID_PROVIDERS = ["claude", "openai", "deepseek"];

type Ctx = { userId?: string; ledgerId?: string };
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
  const n = Number(process.env.AI_DAILY_PAID_CALL_LIMIT || 60);
  return Number.isFinite(n) && n >= 0 ? n : 60;
}

export function paidCallsToday() {
  return db.aiCall.count({ where: { provider: { in: PAID_PROVIDERS }, createdAt: { gte: dayStart() } } });
}

/** Real cost (KES) per provider so far this calendar month. */
export async function providerSpendThisMonth(): Promise<Record<string, number>> {
  const rows = await db.aiCall.groupBy({ by: ["provider"], where: { createdAt: { gte: monthStart() } }, _sum: { costKes: true } });
  return Object.fromEntries(rows.map((r) => [r.provider, Number(r._sum.costKes ?? 0)]));
}

/** Who to tell about spend alerts: ADMIN_ALERT_EMAIL, else every owner account. */
export async function adminAlertEmails(): Promise<string[]> {
  const fixed = (process.env.ADMIN_ALERT_EMAIL ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (fixed.length) return fixed;
  return (await db.user.findMany({ where: { role: "SUPERUSER" }, select: { email: true } })).map((u) => u.email);
}

/** Send one admin alert per key (e.g. per provider per month). Never throws. */
export async function alertAdminsOnce(key: string, subject: string, text: string) {
  try {
    if (await getSetting<unknown>(key, null)) return;
    await setSetting(key, { at: new Date().toISOString() });
    const { sendMail } = await import("@/lib/mail");
    for (const to of await adminAlertEmails()) await sendMail(to, subject, text);
  } catch (e) {
    console.error("[ai] admin alert failed:", (e as Error).message);
  }
}

/**
 * Run one provider call with the daily paid-call cap and the provider's monthly budget enforced, and log it with its
 * real tokens and cost. `model` is the model expected to answer; the call reports the one that did.
 */
export async function trackCall<T>(provider: string, kind: "text" | "research", model: string, call: () => Promise<Tracked<T>>): Promise<T> {
  if (PAID_PROVIDERS.includes(provider)) {
    const limit = dailyPaidLimit();
    if ((await paidCallsToday()) >= limit) throw new Error(`daily paid-call limit reached (${limit}); raise AI_DAILY_PAID_CALL_LIMIT in .env`);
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
  const row = await db.aiCall.create({ data: { provider, model, kind, userId: c?.userId ?? scopedUserId() ?? null, ledgerId: c?.ledgerId ?? null } }).catch(() => null);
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
    if (row) await db.aiCall.update({ where: { id: row.id }, data: { ok: false, error: (e as Error).message.slice(0, 500), durationMs: Date.now() - started } }).catch(() => {});
    throw e;
  }
}
