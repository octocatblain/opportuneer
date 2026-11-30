import { NextResponse, type NextRequest } from "next/server";
import { applyWebhookCharge } from "@/lib/payments";
import { validWebhookSignature } from "@/lib/paystack";

/**
 * Paystack webhook (set https://<your domain>/api/billing/webhook in the Paystack dashboard). Signed with the secret key;
 * the charge is re-checked with Paystack's API before it is applied, and applying is idempotent.
 */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!validWebhookSignature(raw, req.headers.get("x-paystack-signature"))) return NextResponse.json({ error: "bad signature" }, { status: 401 });
  let event: { event?: string; data?: { reference?: string } };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "bad body" }, { status: 400 });
  }
  if (event.event === "charge.success" && event.data?.reference) {
    try {
      await applyWebhookCharge(event.data.reference);
    } catch (e) {
      console.error("[billing] webhook:", e);
      return NextResponse.json({ error: "retry" }, { status: 500 }); // Paystack retries failed deliveries
    }
  }
  return NextResponse.json({ ok: true });
}
