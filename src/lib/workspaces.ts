import type { Role } from "@prisma/client";
import { profile } from "@/config/profile";

/**
 * Two fully separate workspaces (this module is also loaded by the middleware, so it has no database access):
 *
 *  - My Workspace       /me/**        the owner only: job search (scan, apply) and pitching for Red Star Standard
 *                                     (companies, pitches, pitch decks).
 *  - Public Workspace   /app/**       regular users: the job board, the applications pipeline, profile, usage, settings.
 *                       /app/admin/** the administrator: users and the public features of this workspace.
 *  - Workspace chooser  /choose       the owner only, shown after sign-in when there is no recent page to resume.
 *
 * "Owner" means: the SUPERUSER account whose email is the owner email (SUPERUSER_EMAIL, else the profile email)
 * AND the current session was started with Google. Anyone else asking for /me or /choose gets a 404.
 */
export const ME = "/me";
export const APP = "/app";
export const ADMIN = "/app/admin";
export const CHOOSE = "/choose";

export type Ws = "me" | "app";
export const wsBase = (ws: Ws) => (ws === "me" ? ME : APP);
export const WS_LABEL: Record<Ws, string> = { me: "My Workspace", app: "Public Workspace" };

type Who = { role: Role; email: string };

export const ownerEmail = () => (process.env.SUPERUSER_EMAIL || profile.email).trim().toLowerCase();

/** The owner's account (whatever the session). */
export const isOwnerAccount = (u: Who) => u.role === "SUPERUSER" && u.email.trim().toLowerCase() === ownerEmail();

/** The owner, signed in with Google: the only session that may open My Workspace and the chooser. */
export const isOwnerSession = (u: Who, method: string | null | undefined) => isOwnerAccount(u) && method === "google";

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);
export const inMe = (path: string) => under(path, ME);
export const inAdmin = (path: string) => under(path, ADMIN);
export const inApp = (path: string) => under(path, APP) && !inAdmin(path);

/** Where an account goes when there is nothing to resume: owner -> chooser, other admins -> admin console, users -> Public Workspace. */
export function homeFor(u: Who, method: string | null | undefined): string {
  if (isOwnerSession(u, method)) return CHOOSE;
  if (u.role === "SUPERUSER") return ADMIN;
  return APP;
}

/**
 * May this session open this workspace path? Only /me, /choose and /app paths are judged here; anything else is "no".
 * Administrators never use the member pages of the Public Workspace (they have no job search there): only its admin area.
 */
export function mayOpen(u: Who, method: string | null | undefined, path: string): boolean {
  if (inMe(path) || path === CHOOSE) return isOwnerSession(u, method);
  if (inAdmin(path)) return u.role === "SUPERUSER";
  if (inApp(path)) return u.role !== "SUPERUSER";
  return false;
}

/** The base URL a server action redirects back into: My Workspace for the owner, the Public Workspace for everyone else. */
export const baseForUser = (u: Who): string => (isOwnerAccount(u) ? ME : APP);

const pathOf = (url: string) => url.split(/[?#]/)[0];

/** The saved page to resume, if it is recent enough (resumeDays; 0 turns resuming off). */
export function resumePath(u: { lastPath: string | null; lastPathAt: Date | null }, resumeDays: number, now = Date.now()): string | null {
  if (!u.lastPath || !u.lastPathAt || resumeDays <= 0) return null;
  return now - u.lastPathAt.getTime() <= resumeDays * 86_400_000 ? u.lastPath : null;
}

/**
 * Where to send someone right after signing in (or when they open "/" while signed in):
 *  1. the page they asked for, if this session may open it;
 *  2. otherwise the page they were last on, if it is recent and still allowed (resume where you left off);
 *  3. otherwise their home.
 * The owner always gets the workspace chooser instead of step 2: the chooser itself offers "continue where you left off".
 */
export function landingFor(u: Who, method: string | null | undefined, next: string, resume?: string | null): string {
  if (next && next !== "/" && mayOpen(u, method, pathOf(next))) return next;
  if (resume && !isOwnerSession(u, method) && mayOpen(u, method, pathOf(resume))) return resume;
  return homeFor(u, method);
}

/** Workspace pages worth remembering for resume (not the chooser, not API routes). */
export const isResumable = (path: string) => inMe(path) || inApp(path) || inAdmin(path);
