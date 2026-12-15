/**
 * Credits, caps and the usage ledger.
 *  - Spendable credits live in lots (CreditLot): a plan allowance that expires at the end of its billing period, top-ups and
 *    signup credits that never expire, and admin grants that may expire. A charge draws from the lot that expires first, so
 *    the allowance is used before credits the user paid for separately.
 *  - Every movement is a ledger row (CreditLedger): charges, refunds, grants, purchases, allowances and expiries.
 *    Once expired lots are swept, the ledger sum equals the spendable balance.
 *  - Each track has a monthly cap on charged actions. The superuser is never limited but is still recorded.
 *  - Admins can override the limits and prices for one account (User.creditOverrides).
 *  - Accounts inside their free window (freeUntil) are not charged credits; the action and its estimated cost are still logged.
 *  - A failed action is refunded with a compensating row that puts the credits back in the lots they came from.
 *  - The AI calls an action makes are linked to its ledger row (AiCall.ledgerId), which gives its real cost.
 */
import type { Prisma, Track } from "@prisma/client";
import { cfg, loadConfig, type AppConfig } from "@/lib/config";
import { db, setSetting } from "@/lib/db";
import { rateLimited } from "@/lib/rate-limit";
import { logEvent } from "@/lib/analytics";
import { alertAdminsOnce, withAiContext } from "@/lib/ai/usage";
import { APP } from "@/lib/workspaces";

/** pitch, research and deck are owner-only actions (My Workspace): recorded for cost tracking, never charged (the owner is exempt). */
export type CreditAction = "application" | "import" | "pitch" | "research" | "deck" | "followup";
export const ACTION_TRACK: Partial<Record<CreditAction, Track>> = { application: "JOB", import: "JOB", pitch: "PITCH", research: "PITCH", deck: "PITCH" };
export const ALL_ACTIONS: CreditAction[] = ["application", "import", "pitch", "research", "deck", "followup"];
/** The actions a Public Workspace member can run (and is charged for). */
export const MEMBER_ACTIONS: CreditAction[] = ALL_ACTIONS.filter((a) => ACTION_TRACK[a] !== "PITCH");
const GRANT_ACTIONS = ["grant", "signup_grant", "purchase", "allowance"];

type Tx = Prisma.TransactionClient | typeof db;
export type LotSource = "allowance" | "topup" | "grant" | "signup" | "legacy";
type LotUse = { lot: string; n: number }[];

/** Plain-language names for ledger actions, for the usage pages and the CSV export. */
export const ACTION_LABEL: Record<string, string> = {
  application: "Application (CV, cover letter, email)",
  import: "Job import",
  pitch: "Pitch and proposal",
  research: "Company research",
  deck: "Pitch deck",
  followup: "Follow-up email",
  grant: "Credits from the team",
  signup_grant: "Welcome credits",
  purchase: "Top-up",
  allowance: "Monthly plan allowance",
  expire: "Credits expired",
};
export function actionLabel(action: string) {
  if (action.startsWith("refund:")) return `Refund: ${ACTION_LABEL[action.slice(7)] ?? action.slice(7)}`;
  return ACTION_LABEL[action] ?? action;
}
export const LOT_LABEL: Record<string, string> = { allowance: "Plan allowance", topup: "Top-up", grant: "From the team", signup: "Welcome credits", legacy: "Earlier balance" };

// ---------- Per-account limits ----------

export type CreditOverrides = { dailyLimit?: number; perMinute?: number; monthlyCaps?: { JOB?: number; PITCH?: number }; costs?: Record<string, number> };
export type CreditRules = Pick<AppConfig["credits"], "costs" | "dailyLimit" | "perMinute" | "monthlyCaps">;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);

/** Reads an overrides value from the database, keeping only well-formed numbers. */
export function parseOverrides(v: unknown): CreditOverrides {
  if (!v || typeof v !== "object") return {};
  const o = v as Record<string, unknown>;
  const caps = (o.monthlyCaps ?? {}) as Record<string, unknown>;
  const costs = Object.fromEntries(Object.entries((o.costs ?? {}) as Record<string, unknown>).flatMap(([k, n]) => (num(n) === undefined ? [] : [[k, num(n)!]])));
  const out: CreditOverrides = {};
  if (num(o.dailyLimit) !== undefined) out.dailyLimit = num(o.dailyLimit);
  if (num(o.perMinute) !== undefined) out.perMinute = num(o.perMinute);
  if (num(caps.JOB) !== undefined || num(caps.PITCH) !== undefined) out.monthlyCaps = { JOB: num(caps.JOB), PITCH: num(caps.PITCH) };
  if (Object.keys(costs).length) out.costs = costs;
  return out;
}

/** The global credit rules with this account's overrides applied. */
export function rulesFor(overrides: unknown): CreditRules {
  const c = cfg().credits;
  const o = parseOverrides(overrides);
  return {
    costs: { ...c.costs, ...o.costs },
    dailyLimit: o.dailyLimit ?? c.dailyLimit,
    perMinute: o.perMinute ?? c.perMinute,
    monthlyCaps: { JOB: o.monthlyCaps?.JOB ?? c.monthlyCaps.JOB, PITCH: o.monthlyCaps?.PITCH ?? c.monthlyCaps.PITCH },
  };
}

const monthStart = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1);
};
const dayStart = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};

/** Serialize one account's credit changes, so two parallel requests can't both pass a balance check. */
const lockUser = (tx: Tx, userId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;

/** Run fn in a transaction holding the account's credit lock (or inside the caller's transaction). */
async function inUserTx<T>(userId: string, tx: Tx | undefined, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  if (tx && tx !== db) {
    await lockUser(tx, userId);
    return fn(tx as Prisma.TransactionClient);
  }
  return db.$transaction(async (t) => {
    await lockUser(t, userId);
    return fn(t);
  });
}

// ---------- Lots ----------

/** Write off what is left in expired lots, with one ledger row each, so the history explains where the credits went. */
async function sweepExpired(tx: Prisma.TransactionClient, userId: string, now = new Date()) {
  const expired = await tx.creditLot.findMany({ where: { userId, remaining: { gt: 0 }, expiresAt: { lte: now } } });
  for (const lot of expired) {
    await tx.creditLot.update({ where: { id: lot.id }, data: { remaining: 0 } });
    await tx.creditLedger.create({
      data: { userId, action: "expire", credits: -lot.remaining, note: `${LOT_LABEL[lot.source] ?? lot.source} ended ${lot.expiresAt!.toLocaleDateString("en-GB")}`, lotUse: [{ lot: lot.id, n: lot.remaining }] },
    });
  }
}

/** Spendable lots, in the order they are used: soonest expiry first, never-expiring last, oldest first within each. */
async function liveLots(tx: Tx, userId: string, now = new Date()) {
  const lots = await tx.creditLot.findMany({ where: { userId, remaining: { gt: 0 }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } });
  return lots.sort((a, b) => (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity) || a.createdAt.getTime() - b.createdAt.getTime());
}

/** Take n credits from the live lots. Throws when there are not enough. */
async function takeFromLots(tx: Prisma.TransactionClient, userId: string, n: number): Promise<LotUse> {
  const lots = await liveLots(tx, userId);
  const have = lots.reduce((s, l) => s + l.remaining, 0);
  if (have < n) throw new Error(`Not enough credits: this needs ${n} and you have ${have}. Top up or ask the owner for more.`);
  const use: LotUse = [];
  let left = n;
  for (const lot of lots) {
    if (left <= 0) break;
    const take = Math.min(left, lot.remaining);
    await tx.creditLot.update({ where: { id: lot.id }, data: { remaining: { decrement: take } } });
    use.push({ lot: lot.id, n: take });
    left -= take;
  }
  return use;
}

/** Spendable credits right now (expired lots are written off first). */
export async function creditBalance(userId: string) {
  return inUserTx(userId, undefined, async (tx) => {
    await sweepExpired(tx, userId);
    return (await liveLots(tx, userId)).reduce((s, l) => s + l.remaining, 0);
  });
}

/** The live lots, for the usage page: what is left in each and when it expires. */
export async function creditLots(userId: string) {
  await creditBalance(userId);
  return liveLots(db, userId);
}

/**
 * Add credits (positive) or remove them (negative) with a ledger row. Positive grants create a lot; `expiresAt` makes it
 * expire. Removals take from the lots like a charge and fail if the account has fewer credits than that.
 */
export async function grantCredits(
  userId: string,
  credits: number,
  action = "grant",
  tx?: Tx,
  opts: { source?: LotSource; expiresAt?: Date | null; note?: string | null; actorId?: string | null; paymentId?: string | null } = {},
) {
  if (!Number.isInteger(credits) || credits === 0) throw new Error("Enter a whole number of credits.");
  return inUserTx(userId, tx, async (t) => {
    await sweepExpired(t, userId);
    if (credits < 0) {
      const lotUse = await takeFromLots(t, userId, -credits).catch(async () => {
        const have = (await liveLots(t, userId)).reduce((s, l) => s + l.remaining, 0);
        throw new Error(`This account only has ${have} credits to remove.`);
      });
      return t.creditLedger.create({ data: { userId, action, credits, note: opts.note ?? null, actorId: opts.actorId ?? null, lotUse } });
    }
    const source = opts.source ?? (action === "signup_grant" ? "signup" : action === "purchase" ? "topup" : action === "allowance" ? "allowance" : "grant");
    const lot = await t.creditLot.create({ data: { userId, source, credits, remaining: credits, expiresAt: opts.expiresAt ?? null, note: opts.note ?? null, paymentId: opts.paymentId ?? null } });
    return t.creditLedger.create({ data: { userId, action, credits, note: opts.note ?? null, actorId: opts.actorId ?? null, lotUse: [{ lot: lot.id, n: credits }] } });
  });
}

// ---------- Spend guard ----------

export type SpendStatus = { monthKey: string; spentKes: number; estimatedKes: number; actualKes: number; alertKes: number; pauseKes: number; state: "ok" | "alert" | "paused" };

/**
 * Global monthly AI-spend guard. Spend is the higher of the estimate in the ledger (every user, refunds netted off) and the
 * real cost of every AI call this month, so neither a low estimate nor untracked background work hides spending.
 *  - ok: below the alert level.
 *  - alert: spend reached alertKes; the owner is emailed and free-window (cohort A) usage is paused first, paying users carry on.
 *  - paused: spend reached pauseKes; new AI actions stop for everyone except the owner (superuser override).
 */
export async function spendStatus(): Promise<SpendStatus> {
  await loadConfig();
  const { alertKes, pauseKes } = cfg().credits.killSwitch;
  const since = { gte: monthStart() };
  const [est, act] = await Promise.all([
    db.creditLedger.aggregate({ where: { createdAt: since }, _sum: { costEstimateKes: true } }),
    db.aiCall.aggregate({ where: { createdAt: since }, _sum: { costKes: true } }),
  ]);
  const estimatedKes = Number(est._sum.costEstimateKes ?? 0);
  const actualKes = Number(act._sum.costKes ?? 0);
  const spentKes = Math.max(estimatedKes, actualKes);
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const state = pauseKes > 0 && spentKes >= pauseKes ? "paused" : alertKes > 0 && spentKes >= alertKes ? "alert" : "ok";
  return { monthKey, spentKes, estimatedKes, actualKes, alertKes, pauseKes, state };
}

/** Record (once per month) that the alert level was crossed, so the admin dashboard can show it, and email the owner once per level. */
async function noteSpendAlert(s: SpendStatus) {
  if (s.state === "ok") return;
  const key = `spendAlert:${s.monthKey}`;
  if (!(await db.setting.findUnique({ where: { key } }))) {
    await setSetting(key, { at: new Date().toISOString(), spentKes: s.spentKes, state: s.state });
    void logEvent("spend_alert", null, { month: s.monthKey, spentKes: Math.round(s.spentKes), state: s.state });
  }
  const kes = (n: number) => `KES ${Math.round(n).toLocaleString("en-KE")}`;
  await alertAdminsOnce(
    `spendAlertMail:${s.monthKey}:${s.state}`,
    s.state === "paused" ? "Opportuneer: AI actions are paused for all clients" : "Opportuneer: AI spend reached the alert level",
    s.state === "paused"
      ? `AI spend this month is ${kes(s.spentKes)}, at or above the pause level of ${kes(s.pauseKes)}. New AI actions are stopped for every account except yours until the 1st, or until you raise killSwitch.pauseKes in App configuration, section "credits".`
      : `AI spend this month is ${kes(s.spentKes)}, at or above the alert level of ${kes(s.alertKes)}. Free-trial accounts are paused; paying accounts carry on. AI pauses for everyone at ${kes(s.pauseKes)}.`,
  );
}

// ---------- Charging ----------

/** Where a member sees their usage (Public Workspace). */
export function usagePath() {
  return `${APP}/usage`;
}
const appUrl = () => (process.env.APP_URL || process.env.SITE_URL || "").trim().replace(/\/+$/, "");

/** Emails after a charge: the balance just dropped below the low-balance line, or a monthly cap was just reached. Never throws. */
async function notifyAfterCharge(user: { email: string }, n: { before?: number; after?: number; capTrack?: Track; cap?: number }) {
  try {
    const { sendMail } = await import("@/lib/mail");
    const link = `${appUrl()}${usagePath()}`;
    const low = cfg().credits.lowBalanceAt;
    if (low > 0 && n.before !== undefined && n.after !== undefined && n.before >= low && n.after < low) {
      await sendMail(
        user.email,
        `You have ${n.after} Opportuneer credits left`,
        `Your credit balance just dropped to ${n.after}. Each AI action (an application, an import, a follow-up) uses credits, and actions stop when they run out.\n\nSee your usage and buy a top-up here: ${link}\n\nOpportuneer`,
      );
    }
    if (n.capTrack && n.cap && cfg().credits.capEmails) {
      const track = n.capTrack === "JOB" ? "job search" : "pitching";
      await sendMail(
        user.email,
        `You've reached this month's ${track} limit`,
        `You've used all ${n.cap} ${track} actions included this month. New ${track} actions start again on the 1st; everything you've made so far stays available.\n\nYour usage: ${link}\n\nOpportuneer`,
      );
    }
  } catch (e) {
    console.error("[credits] notification failed:", (e as Error).message);
  }
}

/** What an action will cost this account right now (0 for the owner, inside a free window, or with credits switched off). */
export async function actionCosts(userId: string): Promise<Record<CreditAction, number>> {
  await loadConfig();
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, freeUntil: true, creditOverrides: true } });
  const free = Boolean(user.freeUntil && user.freeUntil.getTime() > Date.now());
  const rules = rulesFor(user.creditOverrides);
  const zero = user.role === "SUPERUSER" || !cfg().credits.enabled || free;
  return Object.fromEntries(ALL_ACTIONS.map((a) => [a, zero ? 0 : (rules.costs[a] ?? 1)])) as Record<CreditAction, number>;
}

/** Charge for an action; throws a readable error when the account is out of credits or over a cap, or when spend guards are tripped. Returns the ledger row id. */
export async function chargeCredits(userId: string, action: CreditAction, track: Track | undefined = ACTION_TRACK[action], note?: string) {
  await loadConfig();
  const c = cfg().credits;
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, email: true, freeUntil: true, creditOverrides: true } });
  // Pitch actions belong to My Workspace: only the owner (who is never charged) may run them.
  if (track === "PITCH" && user.role !== "SUPERUSER") throw new Error("Pitching is not part of this workspace.");
  const rules = rulesFor(user.creditOverrides);
  const exempt = user.role === "SUPERUSER" || !c.enabled;
  const free = Boolean(user.freeUntil && user.freeUntil.getTime() > Date.now());
  const cost = exempt || free ? 0 : (rules.costs[action] ?? 1);
  const costKes = c.costKes[action] ?? 0;

  if (user.role !== "SUPERUSER") {
    if (rules.perMinute > 0 && (await rateLimited(`ai:${userId}`, rules.perMinute, 60_000))) throw new Error("You are going a bit fast. Wait a minute and try again.");
    const spend = await spendStatus();
    void noteSpendAlert(spend);
    if (spend.state === "paused") throw new Error("AI actions are paused for everyone for the rest of this month to keep costs under control. Your data is safe; tell us in the feedback box if you need this sooner.");
    if (spend.state === "alert" && free) throw new Error("Free-trial AI use is paused for the rest of this month to keep costs under control. Paid accounts are not affected.");
  }

  const notice: { before?: number; after?: number; capTrack?: Track; cap?: number } = {};
  const row = await inUserTx(userId, undefined, async (tx) => {
    let lotUse: LotUse | undefined;
    if (!exempt) {
      if (rules.dailyLimit > 0) {
        const today = { gte: dayStart() };
        const [spent, refunded] = await Promise.all([
          tx.creditLedger.count({ where: { userId, action: { in: ALL_ACTIONS }, createdAt: today } }),
          tx.creditLedger.count({ where: { userId, action: { in: ALL_ACTIONS.map((a) => `refund:${a}`) }, createdAt: today } }),
        ]);
        if (spent - refunded >= rules.dailyLimit) throw new Error(`Daily limit reached (${rules.dailyLimit} AI actions a day). It resets at midnight.`);
      }
      const cap = track ? rules.monthlyCaps[track] : 0;
      if (track && cap > 0) {
        const trackActions = (Object.keys(ACTION_TRACK) as CreditAction[]).filter((a) => ACTION_TRACK[a] === track);
        const since = { gte: monthStart() };
        const [spent, refunded] = await Promise.all([
          tx.creditLedger.count({ where: { userId, action: { in: trackActions }, createdAt: since } }),
          tx.creditLedger.count({ where: { userId, action: { in: trackActions.map((a) => `refund:${a}`) }, createdAt: since } }),
        ]);
        const used = spent - refunded;
        if (used >= cap) throw new Error(`Monthly limit reached for the ${track === "JOB" ? "job search" : "pitching"} track (${cap} actions). It resets on the 1st.`);
        if (used + 1 === cap) Object.assign(notice, { capTrack: track, cap });
      }
      if (cost > 0) {
        await sweepExpired(tx, userId);
        const before = (await liveLots(tx, userId)).reduce((s, l) => s + l.remaining, 0);
        lotUse = await takeFromLots(tx, userId, cost);
        Object.assign(notice, { before, after: before - cost });
      }
    }
    return tx.creditLedger.create({ data: { userId, action, credits: -cost, costEstimateKes: costKes, note: note ?? null, lotUse: lotUse ?? undefined } });
  });
  if (notice.capTrack || notice.before !== undefined) void notifyAfterCharge(user, notice);
  return row.id;
}

/** Undo a charge after the action failed: the credits go back into the lots they came from. */
export async function refundCredits(userId: string, ledgerId: string) {
  await inUserTx(userId, undefined, async (tx) => {
    const row = await tx.creditLedger.findFirst({ where: { id: ledgerId, userId } });
    if (!row) return;
    if (await tx.creditLedger.findFirst({ where: { refundOf: row.id }, select: { id: true } })) return; // already refunded
    for (const u of (row.lotUse as LotUse | null) ?? []) await tx.creditLot.updateMany({ where: { id: u.lot, userId }, data: { remaining: { increment: u.n } } });
    await tx.creditLedger.create({
      data: { userId, action: `refund:${row.action}`, credits: -row.credits, costEstimateKes: row.costEstimateKes.negated(), note: row.note, refundOf: row.id, lotUse: row.lotUse ?? undefined },
    });
  });
}

/**
 * Run an action, charging first and refunding if it throws. The AI calls it makes are linked to the charge.
 * `describe` names what was made ("Cover letter: Safaricom") for the usage history, from the action's result.
 */
export async function withCredits<T>(
  userId: string,
  action: CreditAction,
  run: () => Promise<T>,
  track?: Track,
  describe?: (out: T) => string | null | undefined | Promise<string | null | undefined>,
): Promise<T> {
  const id = await chargeCredits(userId, action, track ?? ACTION_TRACK[action]);
  try {
    const out = await withAiContext({ userId, ledgerId: id, task: action }, run);
    void logEvent("action_" + action, userId);
    const note = await Promise.resolve(describe?.(out)).catch(() => null);
    if (note) await db.creditLedger.update({ where: { id }, data: { note: note.slice(0, 200) } }).catch(() => {});
    return out;
  } catch (e) {
    await refundCredits(userId, id);
    throw e;
  }
}

/** Credits spent per day (net of refunds) for the last `days` days, oldest first, zero-filled. */
export async function dailyCreditsUsed(days: number, userId?: string) {
  const since = new Date(Date.now() - (days - 1) * 86_400_000);
  since.setHours(0, 0, 0, 0);
  const rows = await db.creditLedger.findMany({
    where: { createdAt: { gte: since }, ...(userId ? { userId } : {}), OR: [{ action: { in: ALL_ACTIONS } }, { action: { startsWith: "refund:" } }] },
    select: { credits: true, createdAt: true },
  });
  const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const by = new Map<string, number>();
  for (const r of rows) by.set(key(r.createdAt), (by.get(key(r.createdAt)) ?? 0) - r.credits);
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(since.getTime() + i * 86_400_000);
    return { date: d, n: Math.max(0, by.get(key(d)) ?? 0) };
  });
}

/** Everything the usage page shows for one account: balance by lot, limits, and this month's and today's use. */
export async function usageSummary(userId: string) {
  await loadConfig();
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, freeUntil: true, creditOverrides: true } });
  const rules = rulesFor(user.creditOverrides);
  const lots = await creditLots(userId);
  const net = async (actions: string[], since: Date) => {
    const [spent, refunded] = await Promise.all([
      db.creditLedger.count({ where: { userId, action: { in: actions }, createdAt: { gte: since } } }),
      db.creditLedger.count({ where: { userId, action: { in: actions.map((a) => `refund:${a}`) }, createdAt: { gte: since } } }),
    ]);
    return spent - refunded;
  };
  const trackActions = (t: Track) => (Object.keys(ACTION_TRACK) as CreditAction[]).filter((a) => ACTION_TRACK[a] === t);
  const [today, job, pitch, creditsMonth] = await Promise.all([
    net(ALL_ACTIONS, dayStart()),
    net(trackActions("JOB"), monthStart()),
    net(trackActions("PITCH"), monthStart()),
    db.creditLedger.aggregate({ where: { userId, createdAt: { gte: monthStart() }, OR: [{ action: { in: ALL_ACTIONS } }, { action: { startsWith: "refund:" } }] }, _sum: { credits: true } }),
  ]);
  return {
    owner: user.role === "SUPERUSER",
    free: Boolean(user.freeUntil && user.freeUntil.getTime() > Date.now()),
    freeUntil: user.freeUntil,
    balance: lots.reduce((s, l) => s + l.remaining, 0),
    lots,
    rules,
    today,
    month: { JOB: job, PITCH: pitch, credits: -(creditsMonth._sum.credits ?? 0) },
  };
}

export { GRANT_ACTIONS };
