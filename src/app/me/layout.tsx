import { requireOwner } from "@/lib/auth";

/**
 * My Workspace: the owner's private area (job search + Red Star Standard pitching and decks).
 * The middleware already hides it from everyone else; this guard repeats the check for every page render.
 */
export default async function MyWorkspaceLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  return <>{children}</>;
}
