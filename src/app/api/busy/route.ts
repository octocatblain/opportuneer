import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { getBusy } from "@/lib/busy";

export const dynamic = "force-dynamic";

/** Is a generation running for the signed-in account, and which stage is it at? Polled by the loading screen. */
export async function GET() {
  const user = await getUser();
  const b = user ? getBusy(user.id) : null;
  return NextResponse.json(b ? { busy: true, label: b.label, stage: b.stage ?? null, step: b.step ?? null, total: b.total ?? null, since: b.startedAt } : { busy: false }, { headers: { "Cache-Control": "no-store" } });
}
