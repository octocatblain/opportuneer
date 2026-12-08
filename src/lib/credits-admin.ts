/** Admin views of the credit ledger: the filter shared by the ledger page and its CSV export, and bulk grants. */
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { grantCredits } from "@/lib/credits";

export type LedgerFilter = { q?: string; action?: string; from?: string; to?: string };

const day = (s: string | undefined, end = false) => {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const d = new Date(`${s}T00:00:00`);
  if (end) d.setDate(d.getDate() + 1);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/** action: an exact action, "charges" (AI actions), "refunds", "grants" (anything added) or "expire". */
export function ledgerWhere(f: LedgerFilter): Prisma.CreditLedgerWhereInput {
  const from = day(f.from);
  const to = day(f.to, true);
  const q = f.q?.trim();
  const a = f.action?.trim();
  const action: Prisma.CreditLedgerWhereInput =
    !a ? {}
    : a === "charges" ? { action: { in: ["application", "import", "pitch", "research", "followup"] } }
    : a === "refunds" ? { action: { startsWith: "refund:" } }
    : a === "grants" ? { action: { in: ["grant", "signup_grant", "purchase", "allowance"] } }
    : { action: a };
  return {
    ...action,
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
    ...(q ? { OR: [{ user: { email: { contains: q, mode: "insensitive" } } }, { note: { contains: q, mode: "insensitive" } }, { userId: q }] } : {}),
  };
}

export type Audience = "all" | "paying" | "free" | "JOB" | "PITCH" | "BOTH";
export const AUDIENCE_LABEL: Record<Audience, string> = {
  all: "Every client account",
  paying: "Accounts with an active plan",
  free: "Accounts in their free period",
  JOB: "Jobs-only accounts",
  PITCH: "Pitches-only accounts",
  BOTH: "Duo accounts",
};

/** The client accounts in an audience (never the owner). */
export function audienceWhere(a: Audience): Prisma.UserWhereInput {
  const now = new Date();
  const base: Prisma.UserWhereInput = { role: "USER" };
  if (a === "paying") return { ...base, subscription: { status: { in: ["ACTIVE", "CANCELLED", "GRACE"] }, currentPeriodEnd: { gt: now } } };
  if (a === "free") return { ...base, freeUntil: { gt: now } };
  if (a === "JOB" || a === "PITCH" || a === "BOTH") return { ...base, trackAccess: a };
  return base;
}

/** Give every account in an audience the same credits. Returns how many accounts got them. */
export async function bulkGrant(a: Audience, credits: number, note: string, actorId: string, expiresAt: Date | null) {
  const users = await db.user.findMany({ where: audienceWhere(a), select: { id: true } });
  for (const u of users) await grantCredits(u.id, credits, "grant", undefined, { source: "grant", note, actorId, expiresAt });
  return users.length;
}
