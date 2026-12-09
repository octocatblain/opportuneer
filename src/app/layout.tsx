import type { Metadata, Viewport } from "next";
import { Inter_Tight } from "next/font/google";
import { MotionProvider } from "@/components/motion";
import { currentSession, isSuper } from "@/lib/auth";
import { actionCosts } from "@/lib/credits";
import { db } from "@/lib/db";
import { onboardingSteps } from "@/lib/kyc";
import { isOwnerSession } from "@/lib/workspaces";
import "./globals.css";
import { ScanOverlay } from "@/components/scan-overlay";
import { AppShell } from "@/components/nav-links";
import { PublicNav } from "@/components/public-nav";
import { Footer } from "@/components/footer";
import { SmoothScroll } from "@/components/gsap-motion";
import { BackToTop } from "@/components/back-to-top";

const interTight = Inter_Tight({ subsets: ["latin"], variable: "--font-inter-tight", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Opportuneer", template: "%s · Opportuneer" },
  description: "Job search that fits: a job board and applications pipeline",
};

export const viewport: Viewport = { themeColor: "#0e1014" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const session = await currentSession();
  const user = session?.user ?? null;
  const owner = !!session && isOwnerSession(session.user, session.method);
  const locked = user ? (await onboardingSteps(user)).length > 0 : false;
  const feedbackNew = user && isSuper(user) ? await db.feedback.count({ where: { status: "NEW" } }) : 0;
  const importCost = user && !locked ? (await actionCosts(user.id)).import : 0;
  return (
    <html lang="en" className={interTight.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem("theme");if(!t&&matchMedia("(prefers-color-scheme: dark)").matches)t="dark";if(t)document.documentElement.dataset.theme=t}catch(e){}` }} />
      </head>
      <body className="min-h-screen bg-paper text-ink antialiased">
        {user ? (
          <MotionProvider>
            <AppShell admin={isSuper(user)} owner={owner} name={user.name ?? ""} email={user.email} locked={locked} feedbackNew={feedbackNew} importCost={importCost}>
              {children}
            </AppShell>
            <ScanOverlay />
          </MotionProvider>
        ) : (
          <div className="flex min-h-screen flex-col">
            <header data-app-shell className="sticky top-0 z-40 border-b border-rule bg-white">
              <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2">
                <PublicNav />
              </div>
            </header>
            <MotionProvider>
              <main data-app-shell className="mx-auto w-full max-w-7xl flex-1 px-4 pb-16 pt-8">
                {children}
              </main>
            </MotionProvider>
            <Footer signedIn={false} />
          </div>
        )}
        <SmoothScroll />
        <BackToTop />
      </body>
    </html>
  );
}
