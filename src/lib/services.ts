import path from "node:path";
import fs from "node:fs/promises";
import { Prisma, type Opportunity, type Company, type Track } from "@prisma/client";
import { isOwnerAccount } from "@/lib/workspaces";
import { withCredits } from "@/lib/credits";
import { cfg, loadConfig, runForUser } from "@/lib/config";
import { getProfile } from "@/lib/kyc";
import { db, setSetting } from "@/lib/db";
import { scanStatus, setScanRunning } from "@/lib/scan-status";
import { feedRuns, feeds, fetchPageText, type RawJob } from "@/lib/feeds";
import { parseSalary } from "@/lib/salary";
import { matchTitleFamily, recommend, scoreCompany, scoreJob, shouldMentionCompany, type JobFit } from "@/lib/scoring";
import {
  extractJob,
  findProspects,
  researchCompany,
  researchCompanyProfile,
  tailorCv,
  writeApplicationEmail,
  writeCoverLetter,
  writeFollowUp,
  writePitch,
  writeProposal,
} from "@/lib/ai/tasks";
import { assembleHtml, loadCvParts } from "@/lib/cv";
import { htmlToPdf, letterHtml, markdownHtml, STORAGE_DIR } from "@/lib/pdf";
import { createDraft } from "@/lib/gmail";
import { providerChain } from "@/lib/ai";
import { refreshAi } from "@/lib/ai/keys";
import { withAiContext } from "@/lib/ai/usage";
import { setBusyStage, startBusy } from "@/lib/busy";
import { decodeEntities } from "@/lib/text";

/** Run an account-scoped function (first argument is the user id) inside that account's config. */
function scoped<A extends [string, ...unknown[]], R>(fn: (...a: A) => Promise<R>) {
  return (...a: A): Promise<R> => runForUser(a[0], () => fn(...a));
}

async function requireAI() {
  await refreshAi();
  if (providerChain()[0].name === "mock") throw new Error("No AI key configured: add one under My Workspace → AI usage, or in .env.");
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);

const FOLLOW_UP_DAYS = { JOB: 6, PITCH: 4 } as const;

/**
 * Server-side gate. Every account may use the job track; the pitch track (companies research, pitches, decks) belongs to
 * My Workspace and only the owner account may use it, whatever screen or request the call came from.
 */
export async function assertTrack(userId: string, track: Track) {
  if (track === "JOB") return;
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, email: true } });
  if (!isOwnerAccount(u)) throw new Error("Pitching is not part of this workspace.");
}

export async function log(opportunityId: string, type: string, message: string) {
  await loadConfig();
  await db.activity.create({ data: { opportunityId, type, message } });
}

// ---------------- Companies ----------------

export async function upsertCompany(userId: string, name: string, data: Partial<Prisma.CompanyCreateInput> = {}) {
  await loadConfig();
  const clean = name.trim() || "Unknown";
  return db.company.upsert({
    where: { userId_name: { userId, name: clean } },
    create: { name: clean, ...data, user: { connect: { id: userId } } },
    update: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null && v !== undefined && v !== "")),
  });
}

async function rescoreCompanyImpl(userId: string, id: string) {
  await loadConfig();
  const c = await db.company.findFirstOrThrow({
    where: { id, userId },
    include: { opportunities: { where: { track: "JOB", stage: { notIn: ["LOST", "ARCHIVED"] } }, orderBy: { fitScore: "desc" }, take: 1 } },
  });
  const cs = scoreCompany(c);
  const job = c.opportunities[0];
  const rec = recommend(c, cs, job ? { titleFamily: matchTitleFamily(job.title)?.key ?? null, employment: job.employment } : null);
  await db.company.update({
    where: { id },
    data: {
      score: cs.score,
      scoreBreakdown: { lines: cs.lines, canAffordFloor: cs.canAffordFloor } as unknown as Prisma.InputJsonValue,
      recommendation: rec.track,
      recommendBoth: rec.both,
      recommendReason: rec.reason,
    },
  });
}

/** Fetches a factual, web-researched paragraph about the company and stores it (with the pages it came from). */
export async function aboutCompanyById(userId: string, id: string) {
  await loadConfig();
  const c = await db.company.findFirstOrThrow({ where: { id, userId }, include: { opportunities: { orderBy: { createdAt: "desc" }, take: 1, select: { title: true } } } });
  // Not charged in credits, but its real cost is logged against the account.
  const r = await withAiContext({ userId, task: "about" }, () => researchCompanyProfile({ name: c.name, website: c.website, location: c.location, industry: c.industry, jobTitle: c.opportunities[0]?.title }));
  if (!r.about) throw new Error(`Couldn't confidently identify "${c.name}" on the web. Add its website on the company page and try again.`);
  await db.company.update({ where: { id }, data: { about: r.about, aboutSources: r.sources.slice(0, 6), aboutAt: new Date() } });
}

// What a charged action was for, shown in the usage history ("Data Analyst at Safaricom").
async function companyLabel(id: string) {
  return (await db.company.findUnique({ where: { id }, select: { name: true } }))?.name;
}
function oppLabel(o: { title: string } | null | undefined, company?: string | null) {
  if (!o) return null;
  return company && !o.title.includes(company) ? `${o.title} at ${company}` : o.title;
}
async function oppLabelById(id: string) {
  const o = await db.opportunity.findUnique({ where: { id }, select: { title: true, company: { select: { name: true } } } });
  return oppLabel(o, o?.company?.name);
}

export function researchCompanyById(userId: string, id: string, extraText = "") {
  return withCredits(userId, "research", () => researchCompanyByIdRun(userId, id, extraText), undefined, () => companyLabel(id));
}

async function researchCompanyByIdRunImpl(userId: string, id: string, extraText = "") {
  await assertTrack(userId, "PITCH");
  await loadConfig();
  await requireAI();
  const c = await db.company.findFirstOrThrow({ where: { id, userId } });
  let text = `${c.notes ?? ""}\n${extraText}`;
  if (c.website) {
    const base = c.website.startsWith("http") ? c.website : `https://${c.website}`;
    for (const p of ["", "/about", "/about-us", "/contact", "/contact-us"]) {
      try {
        text += `\n\n[${base}${p}]\n${(await fetchPageText(base + p)).slice(0, 8000)}`;
      } catch {
        /* page missing */
      }
    }
  }
  if (!text.trim()) throw new Error("Add a website or some notes about the company first.");
  const { data, mock } = await researchCompany(c.name, text);
  if (mock) throw new Error("No AI key configured: add GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY or DEEPSEEK_API_KEY to .env.");
  await db.company.update({
    where: { id },
    data: {
      industry: data.industry ?? c.industry,
      location: data.location ?? c.location,
      employees: data.employees ?? c.employees,
      revenueNote: data.revenueNote ?? c.revenueNote,
      aiMaturity: data.aiMaturity ?? c.aiMaturity,
      growthSignals: data.growthSignals ?? c.growthSignals,
      recurringNeeds: data.recurringNeeds ?? c.recurringNeeds,
      contactName: c.contactName ?? data.contactName,
      contactEmail: c.contactEmail ?? data.contactEmail,
      contactRole: c.contactRole ?? data.contactRole,
      research: data.research,
    },
  });
  await rescoreCompany(userId, id);
}

// ---------------- Jobs ----------------

function fitJson(fit: JobFit) {
  return fit as unknown as Prisma.InputJsonValue;
}

async function saveJobImpl(userId: string, rawIn: RawJob, contact?: { name?: string | null; email?: string | null; website?: string | null }) {
  // Job boards often send titles with HTML entities ("Data Science &amp; AI"); store them as plain text.
  const raw: RawJob = { ...rawIn, title: decodeEntities(rawIn.title), companyName: decodeEntities(rawIn.companyName), location: rawIn.location ? decodeEntities(rawIn.location) : rawIn.location };
  await assertTrack(userId, "JOB");
  await loadConfig();
  const existing = await db.opportunity.findUnique({ where: { userId_source_sourceId: { userId, source: raw.source, sourceId: raw.sourceId } } });
  if (existing) return { opp: existing, created: false };
  // Same role from another board?
  const dup = await db.opportunity.findFirst({
    where: { userId, track: "JOB", title: { equals: raw.title, mode: "insensitive" }, company: { name: { equals: raw.companyName, mode: "insensitive" } } },
  });
  if (dup) return { opp: dup, created: false };

  const company = await upsertCompany(userId, raw.companyName, {
    website: contact?.website ?? undefined,
    contactName: contact?.name ?? undefined,
    contactEmail: contact?.email ?? undefined,
  });
  const fit = scoreJob({
    title: raw.title,
    description: raw.description,
    location: raw.location,
    remote: raw.remote,
    employment: raw.employment,
    salary: raw.salary,
    companyName: company.name,
    companyIndustry: company.industry,
    companyAiMaturity: company.aiMaturity,
    verified: raw.verified,
    source: raw.source,
  });
  if (fit.industry && !company.industry) await db.company.update({ where: { id: company.id }, data: { industry: fit.industry } });

  const opp = await db.opportunity.create({
    data: {
      userId,
      track: "JOB",
      title: raw.title,
      companyId: company.id,
      source: raw.source,
      sourceId: raw.sourceId,
      url: raw.url,
      description: raw.description,
      location: raw.location,
      remote: raw.remote,
      verified: Boolean(raw.verified),
      employment: raw.employment,
      salaryMin: raw.salary.min ? Math.round(raw.salary.min) : null,
      salaryMax: raw.salary.max ? Math.round(raw.salary.max) : null,
      currency: raw.salary.currency,
      salaryPeriod: raw.salary.period,
      fitScore: fit.score,
      fitBreakdown: fitJson(fit),
      stage: fit.excluded ? "ARCHIVED" : "FOUND",
      postedAt: raw.postedAt,
    },
  });
  await log(opp.id, "found", `Found on ${raw.source}. Fit ${fit.score}/100${fit.excluded ? ` (auto-archived: ${fit.excludeReason})` : ""}`);
  await rescoreCompany(userId, company.id);
  return { opp, created: true };
}

/** Re-score every open job and company with the account's current profile (after the targets change). */
async function rescoreAllImpl(userId: string) {
  const jobs = await db.opportunity.findMany({ where: { userId, track: "JOB", stage: { notIn: ["ARCHIVED", "LOST", "WON"] } }, select: { id: true } });
  for (const j of jobs) await rescoreJob(userId, j.id);
  const companies = await db.company.findMany({ where: { userId }, select: { id: true } });
  for (const c of companies) await rescoreCompany(userId, c.id);
  return { jobs: jobs.length, companies: companies.length };
}

async function rescoreJobImpl(userId: string, id: string) {
  await loadConfig();
  const o = await db.opportunity.findFirstOrThrow({ where: { id, userId }, include: { company: true } });
  const fit = scoreJob({
    title: o.title,
    description: o.description,
    location: o.location,
    remote: o.remote,
    employment: o.employment,
    salary: { min: o.salaryMin ?? undefined, max: o.salaryMax ?? undefined, currency: o.currency ?? undefined, period: (o.salaryPeriod as "month" | "year" | "hour" | undefined) ?? undefined },
    companyName: o.company?.name,
    companyIndustry: o.company?.industry,
    companyAiMaturity: o.company?.aiMaturity,
    verified: o.verified,
    source: o.source,
  });
  await db.opportunity.update({ where: { id }, data: { fitScore: fit.score, fitBreakdown: fitJson(fit) } });
}

export async function runScan(userId: string) {
  await assertTrack(userId, "JOB");
  const u = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
  if (u.role === "USER" && !(await getProfile(userId))?.jobDoneAt) throw new Error("Finish your job search profile first (Profile → Job search) so the scan knows what to look for.");
  if ((await scanStatus(userId)).running) throw new Error("A scan is already running. Wait for it to finish.");
  await setScanRunning(userId, true);
  try {
    return await doScan(userId);
  } finally {
    await setScanRunning(userId, false);
  }
}

async function doScanImpl(userId: string) {
  const startedAt = new Date().toISOString();
  await loadConfig();
  const counts: Record<string, { fetched: number; matched: number; added: number }> = {};
  const errors: string[] = [];
  for (const [name, fn] of Object.entries(feeds)) {
    if (!feedRuns(name, cfg())) continue; // national board for another country
    counts[name] = { fetched: 0, matched: 0, added: 0 };
    try {
      const jobs = await fn();
      counts[name].fetched = jobs.length;
      for (const j of jobs) {
        if (!matchTitleFamily(j.title)) continue;
        counts[name].matched++;
        const { created } = await saveJob(userId, j);
        if (created) counts[name].added++;
      }
    } catch (e) {
      errors.push(`${name}: ${(e as Error).message}`);
    }
  }
  const result = { startedAt, at: new Date().toISOString(), counts, errors };
  await setSetting(`lastScan:${userId}`, result);
  return result;
}

/** At most this many industries are searched per click, so one scan stays within a minute or two. */
export const DISCOVER_MAX_INDUSTRIES = 5;
const DISCOVER_PER_INDUSTRY = 8;

/**
 * Owner only: search the web for new prospects in the account's target industries (or one of them) and add the ones not
 * already on the list. Returns how many were added per industry.
 */
async function discoverCompaniesImpl(userId: string, industryKey?: string | null) {
  await assertTrack(userId, "PITCH");
  await requireAI();
  await loadConfig();
  const all = cfg().industries;
  if (!all.length) throw new Error("Pick the industries to scan first (Industries to scan, on this page).");
  const picked = industryKey ? all.filter((i) => i.key === industryKey) : all.slice(0, DISCOVER_MAX_INDUSTRIES);
  if (!picked.length) throw new Error("That industry is not in your list.");

  const existing = await db.company.findMany({ where: { userId }, select: { name: true } });
  const known = new Set(existing.map((c) => c.name.trim().toLowerCase()));
  const region = cfg().locations.country || cfg().profile.location || "";
  const offer = [...new Set([...cfg().packages.map((p) => p.name), ...Object.values(cfg().serviceLines).flat()])].slice(0, 30).join(", ");

  const release = startBusy(userId, "company scan");
  try {
    setBusyStage(userId, "Searching the web for companies", 1, 1);
    const results = await Promise.allSettled(
      picked.map((ind) => withAiContext({ userId, task: "scan" }, () => findProspects({ industryLabel: ind.label, keywords: ind.keywords, region, offer, exclude: [...known], count: DISCOVER_PER_INDUSTRY }))),
    );
    const byIndustry: { label: string; added: number }[] = [];
    const errors: string[] = [];
    for (let i = 0; i < picked.length; i++) {
      const res = results[i];
      let added = 0;
      if (res.status === "rejected") {
        errors.push(`${picked[i].label}: ${(res.reason as Error).message}`);
      } else {
        for (const p of res.value.prospects) {
          const name = decodeEntities(p.name).trim();
          const keyName = name.toLowerCase();
          if (!name || known.has(keyName)) continue;
          known.add(keyName);
          const c = await upsertCompany(userId, name, {
            website: p.website && !/^null$/i.test(p.website) ? p.website.replace(/^https?:\/\//i, "").replace(/\/$/, "") : null,
            location: p.location && !/^null$/i.test(p.location) ? p.location : null,
            industry: picked[i].key,
            prospect: true,
            notes: `Found by the company scan (${picked[i].label}).${p.why ? ` ${p.why}` : ""} Check it is real and a fit before pitching.`,
          });
          await rescoreCompany(userId, c.id);
          added++;
        }
      }
      byIndustry.push({ label: picked[i].label, added });
    }
    const skipped = !industryKey && all.length > picked.length ? all.length - picked.length : 0;
    return { byIndustry, errors, skipped, total: byIndustry.reduce((a, b) => a + b.added, 0) };
  } finally {
    release();
  }
}

/** Paste a job description or a URL (LinkedIn: paste the text, not the link). */
export function importJob(userId: string, input: { text?: string; url?: string; source?: string }) {
  return withCredits(userId, "import", () => importJobRun(userId, input), undefined, (opp) => oppLabel(opp));
}

async function importJobRunImpl(userId: string, input: { text?: string; url?: string; source?: string }) {
  await assertTrack(userId, "JOB");
  await loadConfig();
  await requireAI();
  let raw = input.text?.trim() ?? "";
  if (!raw && input.url) raw = await fetchPageText(input.url);
  if (!raw) throw new Error("Paste the job text or a URL.");
  const { data, mock } = await extractJob(raw);
  if (mock) throw new Error("No AI key configured: add GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY or DEEPSEEK_API_KEY to .env.");
  const { opp } = await saveJob(
    userId,
    {
      source: input.source || (input.url?.includes("linkedin") ? "linkedin-paste" : "manual"),
      sourceId: input.url || `manual-${Date.now()}`,
      title: data.title,
      companyName: data.companyName || "Unknown",
      url: input.url || "",
      description: data.description,
      location: data.location || "",
      remote: data.remote,
      employment: data.employment ?? null,
      salary: parseSalary(data.salaryText),
      postedAt: new Date(),
    },
    { name: data.contactName, email: data.contactEmail, website: data.companyWebsite },
  );
  return opp;
}

// ---------------- Stages ----------------

export async function setStage(userId: string, id: string, stage: Opportunity["stage"]) {
  await loadConfig();
  const o = await db.opportunity.findFirstOrThrow({ where: { id, userId } });
  const data: Prisma.OpportunityUpdateInput = { stage };
  if (stage === "SENT") {
    data.sentAt = new Date();
    data.followUpAt = new Date(Date.now() + FOLLOW_UP_DAYS[o.track] * 86400_000);
  }
  if (["REPLIED", "INTERVIEW", "WON", "LOST", "ARCHIVED"].includes(stage)) data.followUpAt = null;
  await db.opportunity.update({ where: { id }, data });
  await log(id, "stage", `${o.stage} → ${stage}`);
}

// ---------------- Documents ----------------

async function saveDoc(opportunityId: string, kind: Prisma.DocumentCreateInput["kind"], content: string, extra: { subject?: string; pdfPath?: string; provider?: string } = {}) {
  return db.document.create({ data: { opportunityId, kind, content, ...extra } });
}

async function archiveCopy(rel: string, name: string) {
  try {
    await fs.mkdir(cfg().profile.coverLetterArchiveDir, { recursive: true });
    await fs.copyFile(path.join(STORAGE_DIR, rel), path.join(cfg().profile.coverLetterArchiveDir, name));
  } catch {
    /* archive is optional */
  }
}

export function generateApplication(userId: string, id: string) {
  return withCredits(userId, "application", () => generateApplicationRun(userId, id), undefined, () => oppLabelById(id));
}

async function generateApplicationRunImpl(userId: string, id: string) {
  await assertTrack(userId, "JOB");
  await loadConfig();
  await requireAI();
  const o = await db.opportunity.findFirstOrThrow({ where: { id, userId }, include: { company: true } });
  const companyName = o.company?.name ?? "the company";
  const mention = shouldMentionCompany(o.title, o.employment, o.description);
  const cv = await loadCvParts(userId);
  const date = new Date().toISOString().slice(0, 10);
  const base = `${o.id}/${date}-${slug(companyName)}`;

  setBusyStage(userId, "Tailoring your CV", 1, 3);
  const tailored = await tailorCv({ cvFormat: cv.format, cvBodyHtml: cv.body, jobTitle: o.title, companyName, jobDescription: o.description ?? "", mentionCompany: mention });
  const cvPdf = await htmlToPdf(assembleHtml(cv.head, tailored.bodyHtml), `${base}-${slug(cfg().profile.name || "candidate")}-cv.pdf`);
  await saveDoc(id, "CV", tailored.bodyHtml, { pdfPath: cvPdf, provider: tailored.provider, subject: tailored.changes.slice(0, 1000) });

  setBusyStage(userId, "Writing the cover letter", 2, 3);
  const letter = await writeCoverLetter({ cvText: cv.text, jobTitle: o.title, companyName, jobDescription: o.description ?? "", companyResearch: o.company?.research, mentionCompany: mention });
  const letterPdf = await htmlToPdf(
    letterHtml({
      from: [cfg().profile.name, cfg().profile.location, cfg().profile.email, cfg().profile.phone].filter(Boolean),
      date: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }),
      to: [companyName],
      subject: letter.data.subject,
      body: letter.data.body,
    }),
    `${base}-cover-letter.pdf`,
  );
  await saveDoc(id, "COVER_LETTER", letter.data.body, { subject: letter.data.subject, pdfPath: letterPdf, provider: letter.provider });
  await archiveCopy(letterPdf, `${date}-${slug(companyName)}-${slug(o.title)}-cover-letter.pdf`);

  setBusyStage(userId, "Drafting the application email", 3, 3);
  const email = await writeApplicationEmail({ jobTitle: o.title, companyName, contactName: o.company?.contactName, coverLetter: letter.data.body });
  await saveDoc(id, "EMAIL", email.data.body, { subject: email.data.subject, provider: email.provider });

  if (["FOUND", "SHORTLISTED"].includes(o.stage)) await db.opportunity.update({ where: { id }, data: { stage: "DRAFTED" } });
  await log(id, "generated", `Tailored CV, cover letter and email drafted (${tailored.provider}). Red Star Standard ${mention ? "mentioned" : "not mentioned"}.`);
}

async function foundingOfferActiveImpl(userId: string) {
  await loadConfig();
  const won = await db.opportunity.count({ where: { userId, track: "PITCH", stage: "WON" } });
  return won < cfg().company.foundingOffer.maxFoundingClients;
}

async function startPitchImpl(userId: string, companyId: string) {
  await assertTrack(userId, "PITCH");
  await loadConfig();
  const c = await db.company.findFirstOrThrow({ where: { id: companyId, userId } });
  const existing = await db.opportunity.findFirst({ where: { userId, companyId, track: "PITCH", stage: { notIn: ["LOST", "ARCHIVED"] } } });
  if (existing) return existing;
  if (!c.prospect) await db.company.update({ where: { id: companyId }, data: { prospect: true } });
  const opp = await db.opportunity.create({
    data: { userId, track: "PITCH", title: `${cfg().company.name} pitch: ${c.name}`, companyId, source: "research", sourceId: `pitch-${companyId}-${Date.now()}`, fitScore: c.score, stage: "SHORTLISTED" },
  });
  await log(opp.id, "created", "Pitch opportunity created");
  return opp;
}

export function generatePitch(userId: string, id: string) {
  return withCredits(userId, "pitch", () => generatePitchRun(userId, id), undefined, () => oppLabelById(id));
}

async function generatePitchRunImpl(userId: string, id: string) {
  await assertTrack(userId, "PITCH");
  await loadConfig();
  await requireAI();
  const o = await db.opportunity.findFirstOrThrow({ where: { id, userId }, include: { company: true } });
  const c = o.company as Company;
  if (!c?.research) throw new Error("Research the company first (Companies → Research), so the pitch is specific.");
  const offer = await foundingOfferActive(userId);
  setBusyStage(userId, "Writing the pitch email", 1, 2);
  const pitch = await writePitch({ companyName: c.name, research: c.research, contactName: c.contactName, contactRole: c.contactRole, includeFoundingOffer: offer, industry: c.industry });
  await saveDoc(id, "PITCH_EMAIL", pitch.data.body, { subject: pitch.data.subject, provider: pitch.provider });

  setBusyStage(userId, "Writing the proposal", 2, 2);
  const proposal = await writeProposal({
    companyName: c.name,
    research: c.research,
    angle: pitch.data.chosenAngle,
    packageKeys: pitch.data.packageKeys,
    otherServices: pitch.data.otherServices,
  });
  const date = new Date().toISOString().slice(0, 10);
  const pdf = await htmlToPdf(markdownHtml(proposal.text, `${cfg().company.name} proposal for ${c.name}`), `${o.id}/${date}-${slug(c.name)}-red-star-standard-proposal.pdf`);
  const angles = pitch.data.angles
    .sort((x, y) => y.fit - x.fit)
    .map((a) => `${a.fit}/10 ${a.service}: ${a.why}`)
    .join("\n");
  await saveDoc(id, "PROPOSAL", proposal.text, {
    pdfPath: pdf,
    provider: proposal.provider,
    subject: `Chosen angle: ${pitch.data.chosenAngle}\n\nWhy: ${pitch.data.rationale}\n\nAngles considered:\n${angles}`,
  });

  if (["FOUND", "SHORTLISTED"].includes(o.stage)) await db.opportunity.update({ where: { id }, data: { stage: "DRAFTED" } });
  await log(id, "generated", `Pitch email and proposal drafted (${pitch.provider}); angle: ${pitch.data.chosenAngle}; packages: ${[...pitch.data.packageKeys, ...pitch.data.otherServices].join(", ")}${offer ? "; founding offer included" : ""}`);
}

export function generateFollowUp(userId: string, id: string) {
  return withCredits(userId, "followup", () => generateFollowUpRun(userId, id), undefined, () => oppLabelById(id));
}

async function generateFollowUpRunImpl(userId: string, id: string) {
  await loadConfig();
  await requireAI();
  const o = await db.opportunity.findFirstOrThrow({ where: { id, userId }, include: { company: true, documents: { orderBy: { createdAt: "desc" } } } });
  const prev = o.documents.find((d) => d.kind === "EMAIL" || d.kind === "PITCH_EMAIL");
  if (!prev) throw new Error("No earlier email to follow up on.");
  const days = o.sentAt ? Math.max(1, Math.round((Date.now() - o.sentAt.getTime()) / 86400_000)) : 5;
  const f = await writeFollowUp({ kind: o.track === "JOB" ? "job" : "pitch", companyName: o.company?.name ?? "", title: o.title, previous: prev.content, daysSince: days });
  await saveDoc(id, "FOLLOW_UP", f.data.body, { subject: f.data.subject, provider: f.provider });
  await log(id, "generated", "Follow-up drafted");
}

export async function updateDocument(userId: string, docId: string, subject: string | null, content: string) {
  await loadConfig();
  await db.document.findFirstOrThrow({ where: { id: docId, opportunity: { userId } }, select: { id: true } });
  await db.document.update({ where: { id: docId }, data: { subject, content } });
}

/** Put an email document into Gmail as a draft, attaching the latest PDFs for this opportunity. */
async function gmailDraftImpl(userId: string, docId: string, to: string | null) {
  await loadConfig();
  const doc = await db.document.findFirstOrThrow({ where: { id: docId, opportunity: { userId } }, include: { opportunity: { include: { documents: { orderBy: { createdAt: "desc" } }, company: true } } } });
  const o = doc.opportunity;
  const attachments: string[] = [];
  if (doc.kind === "EMAIL") {
    for (const k of ["CV", "COVER_LETTER"] as const) {
      const d = o.documents.find((x) => x.kind === k && x.pdfPath);
      if (d?.pdfPath) attachments.push(d.pdfPath);
    }
  }
  if (doc.kind === "PITCH_EMAIL") {
    const d = o.documents.find((x) => x.kind === "PROPOSAL" && x.pdfPath);
    if (d?.pdfPath) attachments.push(d.pdfPath);
  }
  const draftId = await createDraft(userId, { to, subject: doc.subject ?? o.title, body: doc.content, attachments });
  await db.document.update({ where: { id: docId }, data: { gmailDraftId: draftId } });
  if (to && o.companyId && !o.company?.contactEmail) await db.company.update({ where: { id: o.companyId }, data: { contactEmail: to } });
  await log(o.id, "gmail", `Gmail draft created${to ? ` to ${to}` : ""} with ${attachments.length} attachment(s). Review and send it in Gmail, then mark this as Sent.`);
}

// ---- every function below runs with cfg() resolved for the account (their saved KYC profile) ----
export const rescoreCompany = scoped(rescoreCompanyImpl);
const researchCompanyByIdRun = scoped(researchCompanyByIdRunImpl);
export const saveJob = scoped(saveJobImpl);
export const rescoreJob = scoped(rescoreJobImpl);
const doScan = scoped(doScanImpl);
export const discoverCompanies = scoped(discoverCompaniesImpl);
const importJobRun = scoped(importJobRunImpl);
const generateApplicationRun = scoped(generateApplicationRunImpl);
export const startPitch = scoped(startPitchImpl);
const generatePitchRun = scoped(generatePitchRunImpl);
const generateFollowUpRun = scoped(generateFollowUpRunImpl);
export const foundingOfferActive = scoped(foundingOfferActiveImpl);
export const gmailDraft = scoped(gmailDraftImpl);
export const rescoreAll = scoped(rescoreAllImpl);
