import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Landing } from "@/components/landing";
import { currentSession } from "@/lib/auth";
import { homeFor } from "@/lib/workspaces";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Opportuneer" };

/** "/" is the public landing page; signed-in accounts go to their workspace (the middleware normally does this first). */
export default async function Home() {
  const s = await currentSession();
  if (!s) return <Landing />;
  redirect(homeFor(s.user, s.method));
}
