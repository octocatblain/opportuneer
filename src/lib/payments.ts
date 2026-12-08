/**
 * Buying a plan or a top-up, and what a successful payment does:
 *  - Top-up: a lot of TOPUP.credits that never expires.
 *  - Plan: the subscription runs one more month (from today, or from the end of the current paid period when renewing
 *    early), the account gets that plan's track access, and the plan's monthly allowance arrives as a lot that expires
 *    when the period ends (allowances don't roll over).
 * A payment is applied once, whichever arrives first: the payer's return from checkout or Paystack's webhook.
 */
import { randomBytes } from "node:crypto";
import type { TrackAccess } from "@prisma/client";
import { db } from "@/lib/db";
import { grantCredits } from "@/lib/credits";
import { logEvent } from "@/lib/analytics";
import { initializeTransaction, verifyTransaction, type VerifiedTransaction } from "@/lib/paystack";
import { PLANS, priceFor, TOPUP } from "@/lib/plans";

/** One month later on the same day of the month (clamped to the month's last day). */
export function addMonth(d: Date) {
  const out = new Date(d);
  const day = out.getDate();
  out.setDate(1);
  out.setMonth(out.getMonth() + 1);
  out.setDate(Math.min(day, new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate()));
  return out;
}

/** Create a pending payment and return Paystack's checkout page for it. */
export async function startCheckout(userId: string, what: { kind: "TOPUP" } | { kind: "SUBSCRIPTION"; plan: TrackAccess }, callbackUrl: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, role: true, freeUntil: true, foundingUntil: true } });
  if (user.role === "SUPERUSER") throw new Error("The owner account doesn't pay.");
  let amountKes: number;
  let credits: number;
  let stage: string | null = null;
  if (what.kind === "TOPUP") {
    amountKes = TOPUP.priceKes;
    credits = TOPUP.credits;
  } else {
    const price = priceFor(user, what.plan);
    if (price.stage === "free" || price.amountKes <= 0) throw new Error("You're in your free period: there's nothing to pay yet.");
    amountKes = price.amountKes;
    credits = PLANS[what.plan].credits;
    stage = price.stage;
  }
  const reference = `opp_${Date.now().toString(36)}_${randomBytes(6).toString("hex")}`;
  await db.payment.create({ data: { userId, reference, kind: what.kind, plan: what.kind === "SUBSCRIPTION" ? what.plan : null, credits, amountKes, stage } });
  return initializeTransaction({ email: user.email, amountKes, reference, callbackUrl, metadata: { userId, kind: what.kind, plan: what.kind === "SUBSCRIPTION" ? what.plan : null } });
}

export type ApplyResult = { ok: true; kind: "TOPUP" | "SUBSCRIPTION"; credits: number; already?: boolean } | { ok: false; reason: string };

/** Verify a payment with Paystack and, if it succeeded for the right amount, apply it exactly once. */
export async function confirmPayment(reference: string): Promise<ApplyResult> {
  const payment = await db.payment.findUnique({ where: { reference } });
  if (!payment) return { ok: false, reason: "Unknown payment reference." };
  if (payment.status === "SUCCESS") return { ok: true, kind: payment.kind, credits: payment.credits, already: true };
  const tx = await verifyTransaction(reference);
  return applyVerified(tx);
}

/** Apply a transaction already verified with Paystack (exported for tests). */
export async function applyVerified(t: VerifiedTransaction): Promise<ApplyResult> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"payment:" + t.reference}))`;
    const p = await tx.payment.findUnique({ where: { reference: t.reference } });
    if (!p) return { ok: false as const, reason: "Unknown payment reference." };
    if (p.status === "SUCCESS") return { ok: true as const, kind: p.kind, credits: p.credits, already: true };
    if (t.status !== "success") {
      if (t.status === "failed" || t.status === "abandoned") await tx.payment.update({ where: { id: p.id }, data: { status: "FAILED", paystackId: String(t.id) } });
      return { ok: false as const, reason: t.status === "abandoned" ? "The payment wasn't completed." : `The payment ${t.status === "failed" ? "failed" : "is still processing"}.` };
    }
    if (t.currency !== "KES" || t.amount !== p.amountKes * 100) {
      await tx.payment.update({ where: { id: p.id }, data: { status: "FAILED", paystackId: String(t.id) } });
      return { ok: false as const, reason: "The amount paid doesn't match. Contact us with your payment reference." };
    }

    // Receipt numbers run per year: OPP-2026-000123.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('payment:receipt'))`;
    const year = new Date().getFullYear();
    const n = (await tx.payment.count({ where: { receiptNo: { startsWith: `OPP-${year}-` } } })) + 1;
    const paidAt = t.paid_at ? new Date(t.paid_at) : new Date();
    await tx.payment.update({
      where: { id: p.id },
      data: { status: "SUCCESS", paidAt, paystackId: String(t.id), method: t.channel === "mobile_money" ? "mpesa" : t.channel, receiptNo: `OPP-${year}-${String(n).padStart(6, "0")}` },
    });

    if (p.kind === "TOPUP") {
      await grantCredits(p.userId, p.credits, "purchase", tx, { source: "topup", paymentId: p.id, note: `Top-up, receipt OPP-${year}-${String(n).padStart(6, "0")}` });
    } else {
      const plan = p.plan ?? "BOTH";
      const sub = await tx.subscription.findUnique({ where: { userId: p.userId } });
      const now = new Date();
      const from = sub && sub.currentPeriodEnd > now && (sub.status === "ACTIVE" || sub.status === "CANCELLED") ? sub.currentPeriodEnd : now;
      const end = addMonth(from);
      const card = t.authorization?.reusable && t.authorization.channel === "card" ? t.authorization.authorization_code : undefined;
      const data = { plan, status: "ACTIVE" as const, currentPeriodEnd: end, graceUntil: null, cancelledAt: null, paystackCustomer: t.customer?.customer_code ?? sub?.paystackCustomer ?? null, authorizationCode: card ?? sub?.authorizationCode ?? null };
      await tx.subscription.upsert({ where: { userId: p.userId }, create: { userId: p.userId, ...data }, update: data });
      await tx.user.update({ where: { id: p.userId }, data: { trackAccess: plan } });
      await grantCredits(p.userId, p.credits, "allowance", tx, {
        source: "allowance",
        expiresAt: end,
        paymentId: p.id,
        note: `${PLANS[plan].name} plan to ${end.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`,
      });
    }
    void logEvent(p.kind === "TOPUP" ? "topup_paid" : "plan_paid", p.userId, { amountKes: p.amountKes, plan: p.plan });
    return { ok: true as const, kind: p.kind, credits: p.credits };
  });
}

/** For the webhook: apply a charge.success event after checking it with Paystack. */
export async function applyWebhookCharge(reference: string) {
  const t = await verifyTransaction(reference);
  return applyVerified(t);
}
