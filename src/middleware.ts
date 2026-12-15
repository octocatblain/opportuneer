import { NextResponse, type NextRequest } from "next/server";
import { inviteForToken, SESSION_COOKIE, userForToken } from "@/lib/auth";
import { cfg, loadConfig } from "@/lib/config";
import { db } from "@/lib/db";
import { onboardingSteps } from "@/lib/kyc";
import { ADMIN, APP, CHOOSE, homeFor, inAdmin, inApp, inMe, isOwnerSession, isResumable, landingFor, ME, mayOpen, resumePath } from "@/lib/workspaces";

// Two separate workspaces behind one sign-in (/login):
//   /me/**         My Workspace: the owner's Google session only (jobs + Red Star Standard pitching). Anyone else: 404.
//   /choose        the owner's workspace chooser. Anyone else: 404.
//   /app/**        Public Workspace for members (job board, applications pipeline, profile, usage, settings).
//   /app/admin/**  the administrator's area of the Public Workspace.
// Signed-out visitors can only reach the public pages, the sign-in pages, the Google sign-in routes and app icons.
// Each signed-in page view under a workspace is remembered (User.lastPath) so the next sign-in can resume there.
// Runs on the Node.js runtime so it can check the session in the database.
export const config = {
  runtime: "nodejs",
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|ico|css|js)$).*)"],
};

const PUBLIC = ["/", "/manifest.webmanifest", "/apple-icon", "/login", "/register", "/waitlist", "/waitlist/confirm", "/pricing", "/privacy", "/terms", "/api/auth/google/start", "/api/auth/google/callback", "/api/billing/webhook"];
// Old URLs: /client/<space>/... (the member workspace) and /admin/... (now /app/admin/...).
const LEGACY_CLIENT = /^\/client(?:\/(?:jobs|pitches|duo))?(\/.*)?$/;
const LEGACY_FLAT = /^\/(pipeline|jobs|companies|opportunities|add|settings)(\/|$)/;
const REMEMBER_EVERY_MS = 60 * 1000;

// Short-lived per-process cache of the session lookup and the "onboarding finished" check, so each click does not
// cost database round trips. Only sessions already known to be onboarded are served from it, and the front-door pages
// (/, /login, /register, /onboarding) always look fresh, so sign-out and finishing setup are never delayed. A sign-out or role change takes effect within SESSION_TTL_MS; pages and actions still
// re-check the session themselves (getUser/requireUser), so this only affects routing decisions.
const SESSION_TTL_MS = 10_000;
type Session = NonNullable<Awaited<ReturnType<typeof userForToken>>>;
type Entry = { at: number; value: Session; onboarded?: boolean };
const sessions = new Map<string, Entry>();

async function cachedSession(token: string | undefined, fresh = false): Promise<{ session: Session | null; entry: Entry | null }> {
  if (!token) return { session: null, entry: null };
  const hit = sessions.get(token);
  if (!fresh && hit?.onboarded && Date.now() - hit.at < SESSION_TTL_MS) return { session: hit.value, entry: hit };
  const value = await userForToken(token);
  if (!value) {
    sessions.delete(token);
    return { session: null, entry: null };
  }
  if (sessions.size > 500) for (const [k, v] of sessions) if (Date.now() - v.at >= SESSION_TTL_MS) sessions.delete(k);
  const entry: Entry = { at: Date.now(), value };
  sessions.set(token, entry);
  return { session: value, entry };
}

/** True once the member has finished first-login setup (remembered for the life of the cache entry). */
async function isOnboarded(user: Session["user"], entry: Entry | null) {
  if (entry?.onboarded) return true;
  const done = (await onboardingSteps(user)).length === 0;
  if (entry && done) entry.onboarded = true;
  return done;
}

/** A 404 that looks exactly like any unknown URL, so the private workspace does not reveal that it exists. */
const hidden = (req: NextRequest) => NextResponse.rewrite(new URL("/__not-found", req.url), { status: 404 });

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const { session, entry } = await cachedSession(req.cookies.get(SESSION_COOKIE)?.value, pathname === "/" || pathname === "/login" || pathname === "/register" || pathname === "/onboarding");

  if (!session) {
    // The sign-up page exists only behind a valid invitation link.
    if (pathname === "/register" && !(await inviteForToken(req.nextUrl.searchParams.get("invite")))) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent("Sign-up is by invitation only. Use the invitation link you were sent.")}`, req.url));
    if (PUBLIC.includes(pathname)) return NextResponse.next();
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    const login = new URL("/login", req.url);
    // Old admin URLs (including the retired /admin/login) sign in and continue to the same page under /app/admin.
    const old = pathname === "/admin/login" ? ADMIN : pathname === "/admin" || pathname.startsWith("/admin/") ? `${ADMIN}${pathname.slice("/admin".length)}` : pathname;
    login.searchParams.set("next", (old === pathname ? pathname + search : old));
    return NextResponse.redirect(login);
  }

  const { user, method } = session;
  const go = (to: string) => NextResponse.redirect(new URL(to, req.url));
  const owner = isOwnerSession(user, method);

  // Signed in and at the front door: resume the last workspace page if it is recent, else go home (the chooser for the owner).
  if (pathname === "/" || pathname === "/login" || pathname === "/register" || pathname === "/admin/login") {
    await loadConfig();
    return go(landingFor(user, method, "/", resumePath(user, cfg().auth.resumeDays)));
  }

  // First-login KYC: members finish onboarding before the Public Workspace opens; once done (or for admins) /onboarding leads home.
  if (pathname === "/onboarding") return (await isOnboarded(user, entry)) ? go(homeFor(user, method)) : NextResponse.next();

  // Old URLs.
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return go(`${ADMIN}${pathname.slice("/admin".length)}${search}`);
  const legacy = LEGACY_CLIENT.exec(pathname);
  if (legacy) return go(`${owner ? ME : APP}${legacy[1] ?? ""}${search}`);
  if (LEGACY_FLAT.test(pathname)) return go(`${owner ? ME : APP}${pathname}${search}`);

  // My Workspace and the chooser: the owner's Google session only.
  if (pathname === CHOOSE || inMe(pathname)) {
    if (!owner) return hidden(req);
    return remember(req, user, pathname, NextResponse.next());
  }

  if (inAdmin(pathname)) {
    if (!mayOpen(user, method, pathname)) return go(homeFor(user, method));
    return remember(req, user, pathname, NextResponse.next());
  }

  if (inApp(pathname)) {
    // Administrators have no job search in the Public Workspace: its admin area is their part of it.
    if (user.role === "SUPERUSER") return go(ADMIN);
    if (!(await isOnboarded(user, entry))) return go("/onboarding");
    return remember(req, user, pathname, NextResponse.next());
  }

  return NextResponse.next();
}

/** Remember the page for "resume where you left off" (real page views only: not prefetches; written at most once a minute per page). */
function remember(req: NextRequest, user: { id: string; lastPath: string | null; lastPathAt: Date | null }, pathname: string, res: NextResponse) {
  const prefetch = req.headers.get("next-router-prefetch") || req.headers.get("purpose") === "prefetch" || req.headers.get("sec-purpose")?.includes("prefetch");
  if (req.method !== "GET" || prefetch || !isResumable(pathname)) return res;
  const fresh = user.lastPath === pathname && user.lastPathAt && Date.now() - user.lastPathAt.getTime() < REMEMBER_EVERY_MS;
  if (!fresh) void db.user.update({ where: { id: user.id }, data: { lastPath: pathname.slice(0, 300), lastPathAt: new Date() } }).catch(() => {});
  return res;
}
