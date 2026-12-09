"use server";

/**
 * My Workspace (owner only): prospect companies, Red Star Standard pitches and pitch decks.
 * Every action starts with requireOwner(): a member (or a forged request) gets a 404 and nothing runs.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { DeckStatus } from "@prisma/client";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { detectIndustry } from "@/lib/scoring";
import * as svc from "@/lib/services";
import * as decks from "@/lib/pitch/decks";
import { ME } from "@/lib/workspaces";

/** Run a task; on failure, bounce back to the page with the error in the URL. */
async function attempt(back: string, fn: () => Promise<unknown>, success?: string) {
  let error: string | null = null;
  try {
    await fn();
  } catch (e) {
    error = (e as Error).message;
    console.error(e);
  }
  revalidatePath(ME, "layout");
  const sep = back.includes("?") ? "&" : "?";
  if (error) redirect(`${back}${sep}error=${encodeURIComponent(error.slice(0, 500))}`);
  if (success) redirect(`${back}${sep}ok=${encodeURIComponent(success)}`);
}

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
const int = (f: FormData, k: string) => {
  const v = str(f, k);
  return v === null ? null : parseInt(v, 10);
};
const raw = (f: FormData, k: string) => String(f.get(k) ?? "");

// ---------------- companies and pitches ----------------

export async function addCompanyAction(form: FormData) {
  const user = await requireOwner();
  const base = ME;
  let id = "";
  await attempt(`${base}/companies`, async () => {
    const name = str(form, "name");
    if (!name) throw new Error("Company name is required.");
    const c = await svc.upsertCompany(user.id, name, {
      website: str(form, "website"),
      notes: str(form, "notes"),
      industry: detectIndustry(name, str(form, "notes")),
    });
    await svc.rescoreCompany(user.id, c.id);
    id = c.id;
  });
  redirect(`${base}/companies/${id}`);
}

export async function updateCompanyAction(form: FormData) {
  const user = await requireOwner();
  const base = ME;
  const id = str(form, "id")!;
  await attempt(`${base}/companies/${id}`, async () => {
    await db.company.findFirstOrThrow({ where: { id, userId: user.id }, select: { id: true } });
    await db.company.update({
      where: { id },
      data: {
        website: str(form, "website"),
        industry: str(form, "industry"),
        location: str(form, "location"),
        employees: int(form, "employees"),
        revenueNote: str(form, "revenueNote"),
        aiMaturity: int(form, "aiMaturity"),
        growthSignals: str(form, "growthSignals"),
        recurringNeeds: str(form, "recurringNeeds"),
        contactName: str(form, "contactName"),
        contactEmail: str(form, "contactEmail"),
        contactRole: str(form, "contactRole"),
        notes: str(form, "notes"),
      },
    });
    await svc.rescoreCompany(user.id, id);
    const jobs = await db.opportunity.findMany({ where: { userId: user.id, companyId: id, track: "JOB" }, select: { id: true } });
    for (const j of jobs) await svc.rescoreJob(user.id, j.id);
  }, "Saved and re-scored");
}

export async function researchCompanyAction(form: FormData) {
  const user = await requireOwner();
  const base = ME;
  const id = str(form, "id")!;
  await attempt(`${base}/companies/${id}`, () => svc.researchCompanyById(user.id, id, str(form, "extra") ?? ""), "Research updated");
}

export async function startPitchAction(form: FormData) {
  const user = await requireOwner();
  const base = ME;
  const id = str(form, "id")!;
  let oppId = "";
  await attempt(`${base}/companies/${id}`, async () => {
    oppId = (await svc.startPitch(user.id, id)).id;
  });
  redirect(`${base}/opportunities/${oppId}`);
}

// ---------------- pitch decks ----------------

export async function createDeckAction(form: FormData) {
  const user = await requireOwner();
  const companyId = str(form, "companyId");
  const back = str(form, "back") ?? `${ME}/decks`;
  let id = "";
  await attempt(back, async () => {
    id = (await decks.createDeck(user.id, { title: str(form, "title") ?? "", companyId, audience: str(form, "audience"), brief: str(form, "brief") })).id;
  });
  if (str(form, "mode") === "ai") {
    await attempt(`${ME}/decks/${id}`, () => decks.generateDeck(user.id, id), "Deck drafted. Review each slide, then export or present it.");
  }
  redirect(`${ME}/decks/${id}?ok=${encodeURIComponent("Deck created from the starter outline.")}`);
}

export async function generateDeckAction(form: FormData) {
  const user = await requireOwner();
  const id = str(form, "id")!;
  await attempt(`${ME}/decks/${id}`, () => decks.generateDeck(user.id, id), "Deck drafted. Review each slide, then export or present it.");
}

export async function updateDeckAction(form: FormData) {
  const user = await requireOwner();
  const id = str(form, "id")!;
  await attempt(
    `${ME}/decks/${id}`,
    () => decks.updateDeckMeta(user.id, id, { title: raw(form, "title"), audience: str(form, "audience"), brief: str(form, "brief"), status: (str(form, "status") ?? "DRAFT") as DeckStatus, companyId: str(form, "companyId") }),
    "Deck details saved",
  );
}

export async function updateSlideAction(form: FormData) {
  const user = await requireOwner();
  const id = str(form, "id")!;
  const slideId = str(form, "slideId")!;
  await attempt(
    `${ME}/decks/${id}#s-${slideId}`,
    () => decks.updateSlide(user.id, id, slideId, { layout: raw(form, "layout"), title: raw(form, "title"), subtitle: raw(form, "subtitle"), bullets: raw(form, "bullets"), notes: raw(form, "notes") }),
  );
  redirect(`${ME}/decks/${id}?ok=${encodeURIComponent("Slide saved")}#s-${slideId}`);
}

export async function slideOpAction(form: FormData) {
  const user = await requireOwner();
  const id = str(form, "id")!;
  const slideId = str(form, "slideId");
  const op = str(form, "op");
  let focus = slideId ?? "";
  await attempt(`${ME}/decks/${id}`, async () => {
    if (op === "add") focus = await decks.addSlide(user.id, id, slideId, str(form, "layout") ?? "bullets");
    else if (op === "up" || op === "down") await decks.moveSlide(user.id, id, slideId!, op);
    else if (op === "duplicate") await decks.duplicateSlide(user.id, id, slideId!);
    else if (op === "remove") {
      await decks.removeSlide(user.id, id, slideId!);
      focus = "";
    } else throw new Error("Unknown slide action.");
  });
  redirect(`${ME}/decks/${id}${focus ? `#s-${focus}` : ""}`);
}

export async function exportDeckAction(form: FormData) {
  const user = await requireOwner();
  const id = str(form, "id")!;
  await attempt(`${ME}/decks/${id}`, () => decks.exportDeckPdf(user.id, id), "PDF ready: use Open PDF.");
}

export async function duplicateDeckAction(form: FormData) {
  const user = await requireOwner();
  const id = str(form, "id")!;
  let copy = "";
  await attempt(`${ME}/decks/${id}`, async () => {
    copy = (await decks.duplicateDeck(user.id, id)).id;
  });
  redirect(`${ME}/decks/${copy}?ok=${encodeURIComponent("Copy created")}`);
}

export async function deleteDeckAction(form: FormData) {
  const user = await requireOwner();
  const id = str(form, "id")!;
  await attempt(`${ME}/decks/${id}`, () => decks.deleteDeck(user.id, id));
  redirect(`${ME}/decks?ok=${encodeURIComponent("Deck deleted")}`);
}
