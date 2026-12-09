"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuper } from "@/lib/auth";
import { grantCredits, parseOverrides } from "@/lib/credits";
import { AUDIENCE_LABEL, bulkGrant, type Audience } from "@/lib/credits-admin";
import { db } from "@/lib/db";

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const go = (path: string, key: "ok" | "error", msg: string): never => redirect(`${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(msg)}`);
/** Where to return: the credits page, or the account page the form was on. */
const backFrom = (f: FormData) => {
  const b = text(f, "back");
  return /^\/admin\/(credits|users\/[\w-]+)$/.test(b) ? b : "/app/admin/credits";
};
/** Optional expiry in days from now (blank = never). */
const expiryFrom = (f: FormData): Date | null | "bad" => {
  const v = text(f, "expiresDays");
  if (!v) return null;
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n) || n < 1 || n > 3650) return "bad";
  return new Date(Date.now() + n * 86_400_000);
};

/** Admin: add (or remove, with a negative number) credits on an account, with a reason and an optional expiry. */
export async function grantCreditsAction(form: FormData) {
  const admin = await requireSuper();
  const back = backFrom(form);
  const n = Math.trunc(Number(text(form, "credits")));
  const userId = text(form, "userId");
  const note = text(form, "note").slice(0, 200);
  const expiresAt = expiryFrom(form);
  if (!userId || !n || Math.abs(n) > 100000) go(back, "error", "Choose a user and a whole number of credits.");
  if (!note) go(back, "error", "Add a reason: it shows in the account's history.");
  if (expiresAt === "bad") go(back, "error", "Expiry must be between 1 and 3650 days, or blank for never.");
  const exists = await db.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!exists) go(back, "error", "Unknown user.");
  let error: string | null = null;
  try {
    await grantCredits(userId, n, "grant", undefined, { source: "grant", note, actorId: admin.id, expiresAt: n > 0 ? (expiresAt as Date | null) : null });
  } catch (e) {
    error = (e as Error).message;
  }
  revalidatePath(back);
  if (error) go(back, "error", error);
  go(back, "ok", `${n > 0 ? "Added" : "Removed"} ${Math.abs(n)} credits.`);
}

/** Admin: the same positive grant for every account in an audience. */
export async function bulkGrantAction(form: FormData) {
  const admin = await requireSuper();
  const audience = text(form, "audience") as Audience;
  const n = Math.trunc(Number(text(form, "credits")));
  const note = text(form, "note").slice(0, 200);
  const expiresAt = expiryFrom(form);
  if (!(audience in AUDIENCE_LABEL)) go("/app/admin/credits", "error", "Choose who gets the credits.");
  if (!n || n < 1 || n > 10000) go("/app/admin/credits", "error", "Bulk grants add between 1 and 10,000 credits per account.");
  if (!note) go("/app/admin/credits", "error", "Add a reason: it shows in each account's history.");
  if (expiresAt === "bad") go("/app/admin/credits", "error", "Expiry must be between 1 and 3650 days, or blank for never.");
  const count = await bulkGrant(audience, n, note, admin.id, expiresAt as Date | null);
  revalidatePath("/app/admin/credits");
  go("/app/admin/credits", "ok", `Added ${n} credits to ${count} account${count === 1 ? "" : "s"} (${AUDIENCE_LABEL[audience].toLowerCase()}).`);
}

/** Admin: per-account limits and prices. Blank fields use the app-wide value. */
export async function saveCreditOverridesAction(form: FormData) {
  await requireSuper();
  const userId = text(form, "userId");
  const back = `/app/admin/users/${userId}`;
  const n = (k: string) => {
    const v = text(form, k);
    if (!v) return undefined;
    const x = Math.trunc(Number(v));
    if (!Number.isFinite(x) || x < 0 || x > 100000) go(back, "error", `"${k}" must be a whole number from 0 (0 = unlimited for limits, free for costs).`);
    return x;
  };
  const costs = Object.fromEntries(["application", "import", "pitch", "research", "followup"].flatMap((a) => (n(`cost_${a}`) === undefined ? [] : [[a, n(`cost_${a}`)!]])));
  const raw = { dailyLimit: n("dailyLimit"), perMinute: n("perMinute"), monthlyCaps: { JOB: n("capJob"), PITCH: n("capPitch") }, costs };
  const clean = parseOverrides(raw);
  const empty = !Object.keys(clean).length;
  await db.user.update({ where: { id: userId }, data: { creditOverrides: empty ? Prisma.DbNull : (clean as Prisma.InputJsonValue) } });
  revalidatePath(back);
  go(back, "ok", empty ? "This account uses the app-wide limits." : "Limits for this account saved.");
}
