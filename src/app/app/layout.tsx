import Link from "@/components/nav-link";
import { redirect } from "next/navigation";
import { getUser, isSuper } from "@/lib/auth";
import { cfg, loadConfig } from "@/lib/config";
import { creditBalance } from "@/lib/credits";
import { onboardingSteps } from "@/lib/kyc";
import { APP } from "@/lib/workspaces";

/**
 * Public Workspace frame (members' pages and the admin area under /app/admin).
 * Gate: members finish first-login KYC (details, resume, job targets) before using the workspace.
 * Paying members that are running low on credits see a reminder above every page.
 */
export default async function PublicWorkspaceLayout({ children }: { children: React.ReactNode }) {
  const user = await getUser();
  if (user && (await onboardingSteps(user)).length) redirect("/onboarding");
  let low: number | null = null;
  if (user && !isSuper(user) && !(user.freeUntil && user.freeUntil.getTime() > Date.now())) {
    await loadConfig();
    const line = cfg().credits.lowBalanceAt;
    if (cfg().credits.enabled && line > 0) {
      const bal = await creditBalance(user.id);
      if (bal < line) low = bal;
    }
  }
  return (
    <>
      {low !== null && (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md bg-warn-soft px-4 py-2.5 text-sm text-warn-ink">
          <span>{low === 0 ? "You're out of credits, so AI actions are paused." : `You have ${low} credit${low === 1 ? "" : "s"} left.`}</span>
          <Link href={`${APP}/usage`} className="font-medium underline">
            Top up or see usage
          </Link>
        </div>
      )}
      {children}
    </>
  );
}
