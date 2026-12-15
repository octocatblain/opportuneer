/**
 * Pitch decks (My Workspace, owner only). Every function takes the acting user id and checks the owner gate itself, so a
 * deck can never be read or changed from the Public Workspace even if a request is forged.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { DeckStatus, Prisma } from "@prisma/client";
import { cfg, loadConfig, runForUser } from "@/lib/config";
import { db } from "@/lib/db";
import { withCredits } from "@/lib/credits";
import { providerChain } from "@/lib/ai";
import { refreshAi } from "@/lib/ai/keys";
import { writeDeck } from "@/lib/ai/tasks";
import { htmlToPdf, STORAGE_DIR } from "@/lib/pdf";
import { assertTrack, foundingOfferActive } from "@/lib/services";
import { deckDocument, ensureChart, LAYOUTS, newSlideId, parseSlides, starterSlides, type DeckBrand, type DeckSlide, type Layout } from "@/lib/pitch/deck-render";

export const DECK_STATUSES: DeckStatus[] = ["DRAFT", "READY", "SENT"];
export const DECK_STATUS_LABEL: Record<DeckStatus, string> = { DRAFT: "Draft", READY: "Ready", SENT: "Sent" };

const owner = (userId: string) => assertTrack(userId, "PITCH");

/** The deck, only if it belongs to this (owner) account. */
async function ownDeck(userId: string, id: string) {
  await owner(userId);
  const d = await db.pitchDeck.findFirst({ where: { id, userId } });
  if (!d) throw new Error("That deck no longer exists.");
  return d;
}

async function saveSlides(id: string, slides: DeckSlide[]) {
  await db.pitchDeck.update({ where: { id }, data: { slides: slides as unknown as Prisma.InputJsonValue } });
}

/** Branding for the slides: the owner's agency (from their config) and the prospect. */
export async function deckBrand(userId: string, prospect: string | null): Promise<DeckBrand> {
  return runForUser(userId, async () => {
    const c = cfg();
    return {
      company: c.company.name || "Red Star Standard",
      website: c.company.website.replace(/^https?:\/\//, "").replace(/\/+$/, ""),
      presenter: c.profile.name,
      contact: [c.profile.phone, c.profile.email].filter(Boolean).join(" · "),
      prospect,
    };
  });
}

export async function listDecks(userId: string, where: Prisma.PitchDeckWhereInput = {}) {
  await owner(userId);
  return db.pitchDeck.findMany({ where: { userId, ...where }, orderBy: { updatedAt: "desc" }, include: { company: { select: { id: true, name: true } } } });
}

export async function getDeck(userId: string, id: string) {
  await owner(userId);
  const d = await db.pitchDeck.findFirst({ where: { id, userId }, include: { company: true, opportunity: { select: { id: true, title: true } } } });
  return d ? { ...d, slides: parseSlides(d.slides) } : null;
}

/** A new deck with a starter outline. Links to a company (and that company's open pitch, if any). */
export async function createDeck(userId: string, input: { title: string; companyId?: string | null; audience?: string | null; brief?: string | null; outline?: string | null }) {
  await owner(userId);
  await loadConfig();
  const company = input.companyId ? await db.company.findFirst({ where: { id: input.companyId, userId } }) : null;
  if (input.companyId && !company) throw new Error("That company no longer exists.");
  const pitch = company ? await db.opportunity.findFirst({ where: { userId, companyId: company.id, track: "PITCH", stage: { notIn: ["LOST", "ARCHIVED"] } }, orderBy: { createdAt: "desc" }, select: { id: true } }) : null;
  const brand = await deckBrand(userId, company?.name ?? null);
  const title = input.title.trim() || (company ? `${brand.company} for ${company.name}` : `${brand.company}: capabilities`);
  return db.pitchDeck.create({
    data: {
      userId,
      title: title.slice(0, 120),
      companyId: company?.id ?? null,
      opportunityId: pitch?.id ?? null,
      audience: input.audience?.slice(0, 400) || null,
      brief: input.brief?.slice(0, 2000) || null,
      slides: starterSlides(company?.name ?? null, brand.company, input.outline ?? undefined) as unknown as Prisma.InputJsonValue,
    },
  });
}

/** Replace the slides with an AI draft built from the research, the earlier pitch and proposal, and the real packages. */
export function generateDeck(userId: string, id: string) {
  return withCredits(userId, "deck", () => runForUser(userId, () => generateDeckRun(userId, id)), "PITCH", async () => {
    const d = await db.pitchDeck.findUnique({ where: { id }, select: { title: true } });
    return d ? `Deck: ${d.title}` : null;
  });
}

async function generateDeckRun(userId: string, id: string) {
  const d = await ownDeck(userId, id);
  await refreshAi();
  if (providerChain()[0].name === "mock") throw new Error("No AI key configured: add one under My Workspace → AI usage, or in .env.");
  const company = d.companyId ? await db.company.findFirst({ where: { id: d.companyId, userId } }) : null;
  const opp = d.opportunityId ? await db.opportunity.findFirst({ where: { id: d.opportunityId, userId }, include: { documents: { orderBy: { createdAt: "desc" } } } }) : null;
  const docOf = (kind: string) => opp?.documents.find((x) => x.kind === kind)?.content ?? null;
  const r = await writeDeck({
    title: d.title,
    prospect: company?.name ?? null,
    research: company?.research ?? null,
    about: company?.about ?? null,
    industry: company?.industry ?? null,
    audience: d.audience,
    brief: d.brief,
    previousPitch: docOf("PITCH_EMAIL"),
    previousProposal: docOf("PROPOSAL"),
    includeFoundingOffer: await foundingOfferActive(userId),
  });
  const slides = ensureChart(parseSlides(r.data.slides.map((s) => ({ ...s, id: newSlideId() }))));
  await db.pitchDeck.update({ where: { id }, data: { slides: slides as unknown as Prisma.InputJsonValue, angle: r.data.angle.slice(0, 400), provider: r.provider, pdfPath: null } });
  if (opp) await db.activity.create({ data: { opportunityId: opp.id, type: "generated", message: `Pitch deck drafted: ${d.title} (${slides.length} slides, ${r.provider})` } });
  return { slides: slides.length };
}

export async function updateDeckMeta(userId: string, id: string, data: { title: string; audience: string | null; brief: string | null; status: DeckStatus; companyId: string | null }) {
  const d = await ownDeck(userId, id);
  if (data.companyId && !(await db.company.findFirst({ where: { id: data.companyId, userId }, select: { id: true } }))) throw new Error("That company no longer exists.");
  if (!data.title.trim()) throw new Error("Give the deck a title.");
  await db.pitchDeck.update({
    where: { id: d.id },
    data: {
      title: data.title.trim().slice(0, 120),
      audience: data.audience?.slice(0, 400) || null,
      brief: data.brief?.slice(0, 2000) || null,
      status: DECK_STATUSES.includes(data.status) ? data.status : d.status,
      companyId: data.companyId,
      ...(data.companyId !== d.companyId ? { opportunityId: null } : {}),
    },
  });
}

export async function updateSlide(userId: string, id: string, slideId: string, patch: { layout: string; title: string; subtitle: string; bullets: string; notes: string }) {
  const d = await ownDeck(userId, id);
  const slides = parseSlides(d.slides);
  const i = slides.findIndex((s) => s.id === slideId);
  if (i < 0) throw new Error("That slide no longer exists.");
  slides[i] = {
    ...slides[i],
    layout: (LAYOUTS as readonly string[]).includes(patch.layout) ? (patch.layout as Layout) : slides[i].layout,
    title: patch.title.trim().slice(0, 160),
    subtitle: patch.subtitle.trim().slice(0, 400),
    bullets: patch.bullets.split("\n").map((b) => b.trim()).filter(Boolean).slice(0, 8).map((b) => b.slice(0, 240)),
    notes: patch.notes.trim().slice(0, 2000),
  };
  await saveSlides(id, slides);
}

export async function addSlide(userId: string, id: string, afterId: string | null, layout: string) {
  const d = await ownDeck(userId, id);
  const slides = parseSlides(d.slides);
  if (slides.length >= 40) throw new Error("A deck can have at most 40 slides.");
  const s: DeckSlide = { id: newSlideId(), layout: (LAYOUTS as readonly string[]).includes(layout) ? (layout as Layout) : "bullets", title: "New slide", subtitle: "", bullets: [], notes: "" };
  const at = afterId ? slides.findIndex((x) => x.id === afterId) + 1 : slides.length;
  slides.splice(at <= 0 ? slides.length : at, 0, s);
  await saveSlides(id, slides);
  return s.id;
}

export async function removeSlide(userId: string, id: string, slideId: string) {
  const d = await ownDeck(userId, id);
  const slides = parseSlides(d.slides).filter((s) => s.id !== slideId);
  await saveSlides(id, slides);
}

export async function moveSlide(userId: string, id: string, slideId: string, dir: "up" | "down") {
  const d = await ownDeck(userId, id);
  const slides = parseSlides(d.slides);
  const i = slides.findIndex((s) => s.id === slideId);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= slides.length) return;
  [slides[i], slides[j]] = [slides[j], slides[i]];
  await saveSlides(id, slides);
}

export async function duplicateSlide(userId: string, id: string, slideId: string) {
  const d = await ownDeck(userId, id);
  const slides = parseSlides(d.slides);
  const i = slides.findIndex((s) => s.id === slideId);
  if (i < 0) throw new Error("That slide no longer exists.");
  if (slides.length >= 40) throw new Error("A deck can have at most 40 slides.");
  slides.splice(i + 1, 0, { ...slides[i], id: newSlideId() });
  await saveSlides(id, slides);
}

export async function duplicateDeck(userId: string, id: string) {
  const d = await ownDeck(userId, id);
  const slides = parseSlides(d.slides).map((s) => ({ ...s, id: newSlideId() }));
  return db.pitchDeck.create({
    data: { userId, title: `${d.title} (copy)`.slice(0, 120), companyId: d.companyId, opportunityId: d.opportunityId, audience: d.audience, brief: d.brief, angle: d.angle, slides: slides as unknown as Prisma.InputJsonValue },
  });
}

const deckDir = (id: string) => path.join(STORAGE_DIR, "decks", id);

export async function deleteDeck(userId: string, id: string) {
  const d = await ownDeck(userId, id);
  await db.pitchDeck.delete({ where: { id: d.id } });
  await fs.rm(deckDir(d.id), { recursive: true, force: true });
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "deck";

/** Render the deck to a 16:9 PDF (one page per slide) and remember where it is. */
export async function exportDeckPdf(userId: string, id: string) {
  const d = await ownDeck(userId, id);
  const slides = parseSlides(d.slides);
  if (!slides.length) throw new Error("Add at least one slide first.");
  const company = d.companyId ? await db.company.findFirst({ where: { id: d.companyId, userId }, select: { name: true } }) : null;
  const brand = await deckBrand(userId, company?.name ?? null);
  await fs.rm(deckDir(d.id), { recursive: true, force: true });
  const rel = await htmlToPdf(deckDocument(d.title, slides, brand), `decks/${d.id}/${new Date().toISOString().slice(0, 10)}-${slug(d.title)}.pdf`, "slides");
  await db.pitchDeck.update({ where: { id: d.id }, data: { pdfPath: rel } });
  return rel;
}

/** Absolute path of a deck's exported PDF, only for its owner. */
export async function deckPdfFile(userId: string, id: string): Promise<string | null> {
  const d = await db.pitchDeck.findFirst({ where: { id, userId }, select: { pdfPath: true } });
  if (!d?.pdfPath) return null;
  const root = path.resolve(STORAGE_DIR, "decks");
  const file = path.resolve(STORAGE_DIR, d.pdfPath);
  return file.startsWith(root + path.sep) ? file : null;
}
