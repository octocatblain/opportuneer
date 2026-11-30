import { NextResponse, type NextRequest } from "next/server";
import { getUser } from "@/lib/auth";
import { usagePath } from "@/lib/credits";
import { db } from "@/lib/db";
import { publicOrigin } from "@/lib/origin";
import { confirmPayment } from "@/lib/payments";
import { homeFor } from "@/lib/spaces";

/** Paystack sends the payer back here after checkout. The payment is checked with Paystack before anything is granted. */
export async function GET(req: NextRequest) {
  const origin = publicOrigin(req);
  const user = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", origin));
  const reference = req.nextUrl.searchParams.get("reference") ?? req.nextUrl.searchParams.get("trxref") ?? "";
  const payment = reference ? await db.payment.findUnique({ where: { reference }, select: { userId: true } }) : null;
  const back = (key: "ok" | "error", msg: string, path = usagePath(user)) => NextResponse.redirect(new URL(`${path}?${key}=${encodeURIComponent(msg)}`, origin));
  if (!payment || payment.userId !== user.id) return back("error", "We couldn't find that payment.");
  try {
    const r = await confirmPayment(reference);
    if (!r.ok) return back("error", r.reason);
    // A plan can change the account's track access, and with it the space the usage page lives in.
    const fresh = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { role: true, trackAccess: true } });
    const path = `${homeFor(fresh)}/usage`;
    return back("ok", r.kind === "TOPUP" ? `Payment received: ${r.credits} credits added.` : `Payment received: your plan is active and ${r.credits} credits were added.`, path);
  } catch (e) {
    console.error("[billing] callback:", e);
    return back("error", "We couldn't confirm the payment yet. If you were charged, it will appear here within a few minutes.");
  }
}
