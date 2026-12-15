"use server";

import { revalidatePath } from "next/cache";
import { startBusy } from "@/lib/busy";
import { redirect } from "next/navigation";
import type { Stage } from "@prisma/client";
import { currentBase, isSuper, requireOwner, requireSuper, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { disconnectGmail } from "@/lib/gmail";
import { resetConfigSection, saveConfigSection } from "@/lib/config";
import * as svc from "@/lib/services";

/** Run a task; on failure, bounce back to the page with the error in the URL. */
async function attempt(back: string, fn: () => Promise<unknown>, success?: string, hash = "") {
  let error: string | null = null;
  try {
    await fn();
  } catch (e) {
    error = (e as Error).message;
    console.error(e);
  }
  revalidatePath("/", "layout");
  const sep = back.includes("?") ? "&" : "?";
  if (error) redirect(`${back}${sep}error=${encodeURIComponent(error.slice(0, 500))}`);
  if (success) redirect(`${back}${sep}ok=${encodeURIComponent(success)}${hash}`);
}

/** Redirect prefix: My Workspace (/me) for the owner, the Public Workspace (/app) for members. */
const baseFor = currentBase;

/**
 * Job search actions are shared by both workspaces: members run them in the Public Workspace, the owner in My Workspace.
 * Administrators have no job search of their own, except the owner, who must be in their Google session.
 */
async function actor() {
  const u = await requireUser();
  return isSuper(u) ? requireOwner() : u;
}

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
const int = (f: FormData, k: string) => {
  const v = str(f, k);
  return v === null ? null : parseInt(v, 10);
};

export async function scanAction() {
  const user = await actor();
  const base = await baseFor(user);
  let summary = "";
  await attempt(base, async () => {
    const r = await svc.runScan(user.id);
    const added = Object.values(r.counts).reduce((a, c) => a + c.added, 0);
    summary = `Scan done: ${added} new matching job(s).${r.errors.length ? ` Some sources failed: ${r.errors.join("; ")}` : ""}`;
  });
  redirect(`${base}?ok=${encodeURIComponent(summary)}`);
}

export async function importJobAction(form: FormData) {
  const user = await actor();
  const base = await baseFor(user);
  let id = "";
  await attempt(`${base}/jobs?add=1`, async () => {
    const opp = await svc.importJob(user.id, { text: str(form, "text") ?? undefined, url: str(form, "url") ?? undefined });
    id = opp.id;
  });
  redirect(`${base}/opportunities/${id}`);
}

/** "About this company" paragraph, searched live on the web. Returns to the page it was started from. */
export async function aboutCompanyAction(form: FormData) {
  const user = await actor();
  const base = await baseFor(user);
  const id = str(form, "id")!;
  const oppId = str(form, "oppId");
  await attempt(oppId ? `${base}/opportunities/${oppId}` : `${base}/companies/${id}`, () => svc.aboutCompanyById(user.id, id), "Company profile updated");
}

export async function setStageAction(form: FormData) {
  const user = await actor();
  const base = await baseFor(user);
  const id = str(form, "id")!;
  const back = str(form, "back") ?? `${base}/opportunities/${id}`;
  await attempt(back, () => svc.setStage(user.id, id, str(form, "stage") as Stage));
}

export async function generateAction(form: FormData) {
  const user = await actor();
  const base = await baseFor(user);
  const id = str(form, "id")!;
  const what = str(form, "what");
  await attempt(
    `${base}/opportunities/${id}`,
    async () => {
      const release = startBusy(user.id, what === "pitch" ? "pitch" : what === "followup" ? "follow-up" : "application");
      try {
        await (what === "pitch" ? requireOwner().then(() => svc.generatePitch(user.id, id)) : what === "followup" ? svc.generateFollowUp(user.id, id) : svc.generateApplication(user.id, id));
      } finally {
        release();
      }
    },
    what === "followup" ? "Follow-up drafted" : "Drafts ready",
  );
}

export async function saveDocAction(form: FormData) {
  const user = await actor();
  const base = await baseFor(user);
  const id = str(form, "oppId")!;
  await attempt(`${base}/opportunities/${id}`, () => svc.updateDocument(user.id, str(form, "docId")!, str(form, "subject"), str(form, "content") ?? ""), "Saved");
}

export async function gmailDraftAction(form: FormData) {
  const user = await actor();
  const base = await baseFor(user);
  const id = str(form, "oppId")!;
  await attempt(
    `${base}/opportunities/${id}`,
    async () => {
      await svc.updateDocument(user.id, str(form, "docId")!, str(form, "subject"), str(form, "content") ?? "");
      await svc.gmailDraft(user.id, str(form, "docId")!, str(form, "to"));
    },
    "Draft created in Gmail. Review and send it there, then mark this as Sent.",
  );
}

export async function updateOpportunityAction(form: FormData) {
  const user = await actor();
  const base = await baseFor(user);
  const id = str(form, "id")!;
  await attempt(`${base}/opportunities/${id}`, async () => {
    await db.opportunity.findFirstOrThrow({ where: { id, userId: user.id }, select: { id: true } });
    await db.opportunity.update({
      where: { id },
      data: {
        employment: str(form, "employment"),
        location: str(form, "location"),
        remote: form.get("remote") === "on",
        salaryMin: int(form, "salaryMin"),
        salaryMax: int(form, "salaryMax"),
        currency: str(form, "currency"),
        salaryPeriod: str(form, "salaryPeriod"),
        followUpAt: str(form, "followUpAt") ? new Date(str(form, "followUpAt")!) : null,
      },
    });
    const o = await db.opportunity.findUniqueOrThrow({ where: { id } });
    if (o.track === "JOB") await svc.rescoreJob(user.id, id);
  }, "Saved");
}

export async function deleteOpportunityAction(form: FormData) {
  const user = await actor();
  const base = await baseFor(user);
  const id = str(form, "id")!;
  await db.opportunity.deleteMany({ where: { id, userId: user.id } });
  revalidatePath("/", "layout");
  redirect(`${base}/pipeline`);
}

export async function disconnectGmailAction() {
  const user = await actor();
  await disconnectGmail(user.id);
  revalidatePath("/", "layout");
}

export async function saveConfigAction(form: FormData) {
  await requireSuper();
  const section = str(form, "section") ?? "";
  await attempt("/app/admin/config", () => saveConfigSection(section, String(form.get("json") ?? "")), `Saved "${section}"`);
}

export async function resetConfigAction(form: FormData) {
  await requireSuper();
  const section = str(form, "section") ?? "";
  await attempt("/app/admin/config", () => resetConfigSection(section), `Reset "${section}" to defaults`);
}
