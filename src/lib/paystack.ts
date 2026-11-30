/**
 * Paystack (card and M-Pesa) for plan payments and credit top-ups. Amounts go to Paystack in cents (KES x 100).
 * Set PAYSTACK_SECRET_KEY to turn payments on; without it the buy buttons say payments aren't available yet.
 * Docs: https://paystack.com/docs/api/transaction/
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const API = "https://api.paystack.co";
export const paystackConfigured = () => Boolean(process.env.PAYSTACK_SECRET_KEY);

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key) throw new Error("Payments are not set up yet.");
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: T } | null;
  if (!res.ok || !body?.status || body.data === undefined) throw new Error(`Paystack: ${body?.message ?? `HTTP ${res.status}`}`);
  return body.data;
}

/** Start a payment; returns the hosted checkout page to send the payer to. */
export async function initializeTransaction(p: { email: string; amountKes: number; reference: string; callbackUrl: string; metadata: Record<string, unknown> }) {
  const data = await call<{ authorization_url: string; reference: string }>("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email: p.email,
      amount: p.amountKes * 100,
      currency: "KES",
      reference: p.reference,
      callback_url: p.callbackUrl,
      channels: ["card", "mobile_money"],
      metadata: p.metadata,
    }),
  });
  return data.authorization_url;
}

export type VerifiedTransaction = {
  id: number;
  status: string; // success | failed | abandoned | ...
  reference: string;
  amount: number; // cents
  currency: string;
  channel: string; // card | mobile_money | ...
  paid_at: string | null;
  customer?: { customer_code?: string };
  authorization?: { authorization_code?: string; reusable?: boolean; channel?: string };
};

/** Ask Paystack for the transaction's real state; never trust a redirect or a webhook body on its own. */
export function verifyTransaction(reference: string) {
  return call<VerifiedTransaction>(`/transaction/verify/${encodeURIComponent(reference)}`);
}

/** Webhooks are signed with HMAC-SHA512 of the raw body, keyed with the secret key. */
export function validWebhookSignature(rawBody: string, signature: string | null) {
  const key = process.env.PAYSTACK_SECRET_KEY;
  if (!key || !signature) return false;
  const expected = Buffer.from(createHmac("sha512", key).update(rawBody).digest("hex"));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
