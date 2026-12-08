"use server";

import type { TrackAccess } from "@prisma/client";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { usagePath } from "@/lib/credits";
import { startCheckout } from "@/lib/payments";
import { paystackConfigured } from "@/lib/paystack";

/** The public address the payer is using, for Paystack's return link (APP_URL wins, as for Google sign-in). */
async function origin() {
  const fixed = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (fixed) return fixed;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/** Buy a credit top-up or pay for a plan: creates the payment and sends the user to Paystack's checkout page. */
export async function checkoutAction(form: FormData) {
  const user = await requireUser();
  const back = usagePath(user);
  const kind = String(form.get("kind") ?? "");
  const plan = String(form.get("plan") ?? "");
  if (!paystackConfigured()) redirect(`${back}?error=${encodeURIComponent("Online payments aren't available yet. Ask the owner to add credits.")}`);
  let url: string;
  try {
    const what = kind === "topup" ? { kind: "TOPUP" as const } : plan === "JOB" || plan === "PITCH" || plan === "BOTH" ? { kind: "SUBSCRIPTION" as const, plan: plan as TrackAccess } : null;
    if (!what) throw new Error("Choose a plan or a top-up.");
    url = await startCheckout(user.id, what, `${await origin()}/api/billing/callback`);
  } catch (e) {
    redirect(`${back}?error=${encodeURIComponent((e as Error).message.slice(0, 300))}`);
  }
  redirect(url);
}
