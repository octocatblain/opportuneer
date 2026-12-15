import { z } from "zod";
import { cfg } from "@/lib/config";
import { industryValueDrivers, type Package } from "@/config/profile";
import { generateGroundedText, generateJson, generateText } from "@/lib/ai";
import { extractBody } from "@/lib/cv";

/** The writing style rules. Kenyan accounts keep Kenyan English; everyone else gets plain professional English. */
const voice = () => `Write in plain, confident ${/\bkenya\b/i.test(cfg().locations.country) ? "British English as used in Kenya" : "professional English, matching the spelling of the recipient's country"}. Short sentences. No buzzwords
("synergy", "leverage", "cutting-edge", "passionate", "delve"), no exclamation marks, no emojis.
Never invent facts, employers, numbers, certifications or results that are not in the source material.`;

// ---------- Job extraction (pasted text or fetched page) ----------

export const JobExtract = z.object({
  title: z.string(),
  companyName: z.string().nullish(),
  companyWebsite: z.string().nullish(),
  location: z.string().nullish(),
  remote: z.boolean(),
  employment: z.string().nullish(),
  salaryText: z.string().nullish(),
  contactEmail: z.string().nullish(),
  contactName: z.string().nullish(),
  description: z.string(),
});

export function extractJob(raw: string) {
  return generateJson(JobExtract, {
    system: "You extract structured job-posting data. Copy facts exactly; use null when a field is missing.",
    prompt: `Extract this job posting. "description" should keep the full responsibilities and requirements text (plain text, up to ~6000 characters).
"employment" is one of: full-time, contract, part-time, fractional, internship, or null. "salaryText" is the salary exactly as written, or null.

<posting>
${raw.slice(0, 40000)}
</posting>

JSON keys: title, companyName, companyWebsite, location, remote, employment, salaryText, contactEmail, contactName, description`,
    maxTokens: 8000,
    effort: "low",
  });
}

// ---------- Company profile (live web search) ----------

/** A short, factual paragraph about a company, from a live web search by the first AI provider that can do one. Never invents: says so when the company can't be identified. */
export async function researchCompanyProfile(input: { name: string; website?: string | null; location?: string | null; industry?: string | null; jobTitle?: string | null }) {
  const hints = [input.website && `website: ${input.website}`, input.location && `location: ${input.location}`, input.industry && `industry: ${input.industry}`, input.jobTitle && `currently hiring for: ${input.jobTitle}`].filter(Boolean).join("; ");
  const r = await generateGroundedText({
    system: "You write short, factual company profiles for a job seeker. Use web search and state only facts found in the search results. Never guess or pad.",
    prompt: `Search the web for the company "${input.name}"${hints ? ` (${hints})` : ""} and write ONE paragraph of 3-5 sentences about it: what it does, where it is based and operates, its size or history, notable products, clients or recent news, if found.

Rules:
- Plain text only: no markdown, no bullet points, no citations or links inside the paragraph.
- Only include facts you actually found. Leave out anything uncertain rather than guessing numbers.
- If several different companies share the name, pick the one that matches the hints. If you cannot confidently identify the company, reply exactly: NOT_FOUND`,
    maxTokens: 3000,
  });
  const text = r.text.replace(/\*\*|__/g, "").replace(/\s*\n+\s*/g, " ").trim();
  return { about: text === "NOT_FOUND" || text.startsWith("NOT_FOUND") ? null : text, sources: r.sources, model: r.model };
}

// ---------- Prospect discovery (live web search) ----------

const Prospects = z.array(z.object({ name: z.string().min(2).max(120), website: z.string().max(200).nullish(), location: z.string().max(120).nullish(), why: z.string().max(400).nullish() }));

/** Real companies in one industry that could buy the account's services, from a live web search. Never invents: returns fewer (or none) when unsure. */
export async function findProspects(input: { industryLabel: string; keywords: string[]; region?: string; offer: string; exclude: string[]; count: number }) {
  const r = await generateGroundedText({
    system: "You find real, currently operating companies for a business-development search. Use web search and report only companies you actually found in the results. Never invent a company, website or detail.",
    prompt: `Find up to ${input.count} real companies in this industry: ${input.industryLabel}${input.keywords.length ? ` (related terms: ${input.keywords.slice(0, 8).join(", ")})` : ""}${input.region ? `, based in or operating in ${input.region}` : ""}.

They should be established small or mid-sized organisations that could plausibly buy: ${input.offer || "consulting, software and delivery services"}. Prefer companies with a working website and a visible need (manual processes, weak systems, growth, hiring).

Do NOT include any of these (already in the list): ${input.exclude.slice(0, 150).join("; ") || "none"}.

Reply with ONLY a JSON array, no prose, no markdown fences:
[{"name": "Company name", "website": "example.com or null", "location": "town, country or null", "why": "one sentence: what they do and why they are a fit"}]
If you cannot find real matches, reply with [].`,
    maxTokens: 4000,
  });
  const body = r.text.replace(/```(?:json)?/g, "");
  const start = body.indexOf("[");
  const end = body.lastIndexOf("]");
  if (start < 0 || end < start) return { prospects: [] as z.infer<typeof Prospects>, sources: r.sources };
  try {
    const parsed = Prospects.safeParse(JSON.parse(body.slice(start, end + 1)));
    return { prospects: parsed.success ? parsed.data : [], sources: r.sources };
  } catch {
    return { prospects: [] as z.infer<typeof Prospects>, sources: r.sources };
  }
}

// ---------- Company research ----------

export const companyResearchSchema = () => z.object({
  industry: z.enum(cfg().industries.map((i) => i.key) as [string, ...string[]]).nullish(),
  location: z.string().nullish(),
  employees: z.number().int().nullish(),
  revenueNote: z.string().nullish(),
  aiMaturity: z.number().int().min(1).max(5).nullish(),
  growthSignals: z.string().nullish(),
  recurringNeeds: z.string().nullish(),
  contactName: z.string().nullish(),
  contactEmail: z.string().nullish(),
  contactRole: z.string().nullish(),
  research: z.string(),
});

/** The account's own offer in one line, so research and pitches are about what they actually sell. */
function ourServices() {
  const names = [...cfg().packages.map((p) => p.name), ...Object.values(cfg().serviceLines).flat()];
  return [...new Set(names)].slice(0, 40).join(", ");
}

export function researchCompany(name: string, sourceText: string) {
  return generateJson(companyResearchSchema(), {
    system: `You are a business analyst helping ${cfg().company.name || "a freelancer or agency"} qualify prospects for the services it sells. Be sceptical and evidence-based.`,
    prompt: `Assess "${name}" from the material below (their website text and any notes).

Return:
- industry: one of ${cfg().industries.map((i) => `"${i.key}" (${i.label})`).join(", ")}, or null
- employees: best estimate of headcount, or null if no evidence
- revenueNote: any budget/revenue evidence (branches, turnover, funding, client list), or null
- aiMaturity: 1 = paper/Excel, no tech team ... 5 = in-house data/AI team. null if unknown
- growthSignals: separate signals with semicolons (new branches, funding, hiring, tenders, new products), or null
- recurringNeeds: ongoing work that the services listed in <our_services> could own, separated by semicolons (for example support load, reporting, content, bookkeeping, design, integrations, maintenance), or null
- contactName / contactEmail / contactRole: only if present in the material
- research: a short brief in plain text (no bold, no tables) using EXACTLY these section headings, each on its own line starting with "## ", with a blank line between sections:
## Overview
2-3 sentences: what they do, size and footprint. Flag any contradictions in the evidence.
## Weak spots
3-5 lines, each starting with "- ": operations, systems, data, website, marketing, customer service.
## Opportunities
Exactly 3 lines, each starting with "- " and in the form "Short title: what the services in <our_services> could do for them and why".
## Can they pay?
1-2 sentences on evidence that they can or cannot pay, and a suggested first step.

<our_services>${ourServices() || "general consulting and delivery services"}</our_services>

<material>
${sourceText.slice(0, 40000)}
</material>`,
    maxTokens: 6000,
    effort: "medium",
  });
}

// ---------- Tailored CV ----------

export async function tailorCv(input: {
  /** "text": the CV is plain resume text; build the HTML body from it using the default stylesheet's classes. */
  cvFormat?: "html" | "text";
  cvBodyHtml: string;
  jobTitle: string;
  companyName: string;
  jobDescription: string;
  mentionCompany: boolean;
}) {
  const { text, provider } = await generateText({
    system: `You tailor ${cfg().profile.name}'s CV to a specific job. ${voice()}
You receive the CV's <body> HTML. Return the full tailored <body> inner HTML in a single \`\`\`html fenced block, followed by a short "CHANGES:" list.
Rules:
${input.cvFormat === "text" ? `- The CV is given as plain resume text inside <pre>. Build the body HTML from it using ONLY this structure: <h1>Full name</h1><p class="role">target role line</p><p class="contact">contact details separated by " | "</p>, then for each section <h2>SECTION</h2>, jobs as <h3>Role, Employer</h3><p class="meta">dates, place</p><ul><li>bullet</li></ul>, other text as <p>/<ul>. No inline styles, no scripts.` : "- Keep every existing CSS class and the overall structure, so the existing stylesheet still applies."}
- You may: rewrite the role line and summary for this job, reorder skills and bullets so the most relevant come first, drop less relevant bullets, and lightly rephrase bullets using the job's vocabulary when it is truthful.
- You may NOT add any employer, project, tool, number, date or achievement that is not already in the CV.
- Keep it to two A4 pages: if you add emphasis somewhere, trim elsewhere.
- ${input.mentionCompany ? `Keep the ${cfg().company.name} consulting angle visible: ${cfg().profile.name} runs ${cfg().company.name} (${cfg().company.website}). Mention it once in the summary only if the CV already supports it.` : `Do not mention any side business or agency; present ${cfg().profile.name || "the candidate"} purely as a candidate for this employer.`}`,
    prompt: `Job: ${input.jobTitle} at ${input.companyName}

<job_description>
${input.jobDescription.slice(0, 20000)}
</job_description>

<cv_body>
${input.cvBodyHtml}
</cv_body>`,
    maxTokens: 32000,
    effort: "high",
    area: "cv",
  });
  const changes = text.split(/CHANGES:/i)[1]?.trim() ?? "";
  return { bodyHtml: extractBody(text), changes, provider };
}

// ---------- Cover letter + application email ----------

export const Letter = z.object({
  subject: z.string(),
  body: z.string(),
});

export function writeCoverLetter(input: {
  cvText: string;
  jobTitle: string;
  companyName: string;
  jobDescription: string;
  companyResearch?: string | null;
  mentionCompany: boolean;
}) {
  return generateJson(Letter, {
    system: `You write cover letters for ${cfg().profile.name}. ${voice()}`,
    prompt: `Write a cover letter (250-350 words) for ${input.jobTitle} at ${input.companyName}.
Structure: why this company (specific, from the research or posting), the 2-3 most relevant proofs from the CV (with real numbers from the CV), how ${cfg().profile.name || "the candidate"} would help this employer in practical steps (use the target roles and strengths from the CV), a short close with availability (notice period: ${cfg().profile.noticePeriod}).
${input.mentionCompany ? `Mention briefly that they run ${cfg().company.name}${cfg().company.tagline ? ` (${cfg().company.tagline})` : ""}, as supporting evidence.` : "Do not mention any side business or agency."}
"subject" is the letter's subject line. "body" is the letter text starting with "Dear ..." (use the hiring manager's name only if known, else "Dear Hiring Manager,") and ending with the sign-off "${cfg().profile.name}". Use blank lines between paragraphs.

<cv>${input.cvText}</cv>
<job>${input.jobDescription.slice(0, 15000)}</job>
${input.companyResearch ? `<company_research>${input.companyResearch}</company_research>` : ""}`,
    maxTokens: 6000,
    effort: "high",
    area: "cover_letter",
  });
}

export function writeApplicationEmail(input: {
  jobTitle: string;
  companyName: string;
  contactName?: string | null;
  coverLetter: string;
}) {
  return generateJson(Letter, {
    system: `You write short job-application emails for ${cfg().profile.name}. ${voice()}`,
    prompt: `Write the email that carries the attached CV and cover letter for ${input.jobTitle} at ${input.companyName}.
80-140 words. Greeting to ${input.contactName || "the hiring team"}. One line on the role, two lines with the strongest proof, mention the attachments, close politely. Signature: ${cfg().profile.name}, ${cfg().profile.phone}, ${cfg().profile.links.linkedin}.
Subject: "Application: <role> – ${cfg().profile.name}".

<cover_letter>${input.coverLetter}</cover_letter>`,
    maxTokens: 3000,
    effort: "medium",
  });
}

// ---------- Red Star Standard pitch + proposal ----------

export const Pitch = z.object({
  angles: z.array(z.object({ service: z.string(), why: z.string(), fit: z.number().int().min(1).max(10) })),
  chosenAngle: z.string(),
  subject: z.string(),
  body: z.string(),
  packageKeys: z.array(z.string()),
  otherServices: z.array(z.string()),
  rationale: z.string(),
});

function priceLabel(p: Package) {
  if (!p.priceKes) return "price on request";
  const cur = cfg().company.currency || "USD";
  return `from ${cur} ${p.priceKes.toLocaleString()}${p.monthlyKes && p.kind !== "retainer" ? ` + ${cur} ${p.monthlyKes.toLocaleString()}/mo` : p.kind === "retainer" ? "/mo" : ""}`;
}

export function serviceMenu() {
  const priced = cfg().packages
    .map((p) => `- ${p.key}: ${p.name} (${priceLabel(p)}; ${p.duration}). ${p.summary}${p.qualifies ? "" : " [small entry offer: use only as a first step towards bigger or ongoing work]"}`)
    .join("\n");
  const lines = Object.entries(cfg().serviceLines)
    .map(([group, items]) => `- ${group}: ${items.join(", ")}`)
    .join("\n");
  return `<priced_packages>
${priced}
</priced_packages>
<all_service_lines note="custom-quoted after the free call">
${lines}
</all_service_lines>`;
}

export function writePitch(input: {
  companyName: string;
  research: string;
  contactName?: string | null;
  contactRole?: string | null;
  includeFoundingOffer: boolean;
  /** Key of the prospect's industry (from the account's industry list), when known. */
  industry?: string | null;
}) {
  const ind = cfg().industries.find((i) => i.key === input.industry);
  const drivers = input.industry ? industryValueDrivers[input.industry] : undefined;
  return generateJson(Pitch, {
    system: `You are the business-development lead for ${cfg().company.name} (${cfg().company.website}), ${cfg().company.tagline || "an agency"}, run by ${cfg().profile.name}${cfg().profile.location ? ` in ${cfg().profile.location}` : ""}. ${voice()}
You choose the strongest angle for each prospect from the WHOLE service menu below, then write the first-contact email. The goal of the email is a free 30-minute call, not a sale.`,
    prompt: `Step 1: Consider every service line and package below against the research. In "angles", list the 3-5 strongest options, each with the service, why it fits this company (evidence from the research), and a fit score 1-10. Weigh: size of the pain, whether they can afford it (they must be able to pay at least ${cfg().company.currency || "USD"} ${cfg().company.clientFloorKes.toLocaleString()} or a monthly retainer), whether it speaks to what decision makers in their industry care about (see <industry_value_drivers>), and how likely it leads to long-term, recurring work.
Step 2: Set "chosenAngle" to the single best way in. It may combine a quick, low-risk first step with the bigger engagement it leads to.
Step 3: Write the email to ${input.contactName ? `${input.contactName}${input.contactRole ? ` (${input.contactRole})` : ""}` : "the decision maker"} at ${input.companyName}:
- 120-180 words. Open with one specific observation about their business, not "I hope this finds you well".
- One concrete problem, one concrete fix (from the chosen angle) with a believable outcome. Mention a starting price only if it helps.
- ${input.includeFoundingOffer ? `One sentence on the founding-client offer: ${cfg().company.foundingOffer.text}.` : "Do not mention discounts."}
- Call to action: a free 30-minute call${cfg().company.pricingUrl ? `; more at ${cfg().company.pricingUrl}` : ""}.
- Signature: ${cfg().profile.name}, ${cfg().company.name}, ${cfg().profile.phone}, ${cfg().company.website}
"packageKeys": keys of the priced packages that belong in the proposal. "otherServices": any custom-quoted service lines to include. "rationale": 2 sentences on why this angle fits their budget and retention potential.

${serviceMenu()}

<industry_value_drivers industry="${ind?.label ?? "unknown"}">${drivers ?? "Not predefined: infer from the research what matters most to leaders in this industry (money, risk, time, reputation, compliance) and frame the angle in those terms, not in generic tool language."}</industry_value_drivers>

<research>${input.research}</research>`,
    maxTokens: 8000,
    effort: "high",
    area: "pitch",
  });
}

export async function writeProposal(input: { companyName: string; research: string; angle: string; packageKeys: string[]; otherServices: string[] }) {
  const chosen = cfg().packages.filter((p) => input.packageKeys.includes(p.key)).map((p) => ({ name: p.name, price: priceLabel(p), duration: p.duration, summary: p.summary }));
  return generateText({
    system: `You write one-page proposals for ${cfg().company.name}. ${voice()} Output clean Markdown only.`,
    prompt: `Write a one-page proposal for ${input.companyName} built around this angle: ${input.angle}
Sections: Where you are today; What we propose (phases with outcomes, starting with a low-risk first phase and showing the ongoing work it leads to); Investment (use the package prices exactly, in ${cfg().company.currency || "USD"}, tax shown separately where it applies; custom-quoted services say "quoted after a free scoping call"); Timeline; Payment terms; Next step.
Payment terms: ${cfg().company.terms.join("; ") || "to be agreed after the scoping call"}.

<packages>${JSON.stringify(chosen)}</packages>
<custom_services>${input.otherServices.join(", ")}</custom_services>
<research>${input.research}</research>`,
    maxTokens: 6000,
    effort: "high",
    area: "proposal",
  });
}

export function writeFollowUp(input: { kind: "job" | "pitch"; companyName: string; title: string; previous: string; daysSince: number }) {
  return generateJson(Letter, {
    system: `You write polite, short follow-up emails for ${cfg().profile.name}. ${voice()}`,
    prompt: `Write a follow-up (60-100 words) ${input.daysSince} days after this ${input.kind === "job" ? "job application" : "pitch"} for "${input.title}" at ${input.companyName}. Add one new piece of value (a relevant idea or proof), and ask one easy question. Subject should start with "Re: ".

<previous_email>${input.previous}</previous_email>`,
    maxTokens: 2000,
    effort: "medium",
  });
}

// ---------- Red Star Standard pitch deck (owner only) ----------

export const DeckDraft = z.object({
  angle: z.string(),
  slides: z
    .array(
      z.object({
        // Models sometimes write "Title", "stats", "call to action" etc.: map what we can, and fall back to a plain bullets slide.
        layout: z.preprocess((v) => {
          const x = String(v ?? "").trim().toLowerCase();
          if (/^(title|bullets|stat|chart|statement|pricing|cta)$/.test(x)) return x;
          if (/chart|graph|bar|trend/.test(x)) return "chart";
          if (/stat|number|metric|outcome/.test(x)) return "stat";
          if (/pric|package|invest|cost/.test(x)) return "pricing";
          if (/cta|call|next/.test(x)) return "cta";
          if (/title|cover|intro/.test(x)) return "title";
          if (/statement|quote|situation/.test(x)) return "statement";
          return "bullets";
        }, z.enum(["title", "bullets", "stat", "chart", "statement", "pricing", "cta"])),
        title: z.string(),
        subtitle: z.string().default(""),
        bullets: z.array(z.string()).default([]),
        notes: z.string().default(""),
      }),
    )
    .min(4)
    .max(16),
});

/**
 * A slide deck for a prospect (or a general capabilities deck when there is no prospect), built from the company research,
 * the earlier pitch and proposal (when there are any) and the agency's real packages and prices. Never invents results.
 */
export function writeDeck(input: {
  title: string;
  prospect: string | null;
  research: string | null;
  about: string | null;
  industry: string | null;
  audience: string | null;
  brief: string | null;
  previousPitch: string | null;
  previousProposal: string | null;
  includeFoundingOffer: boolean;
}) {
  const c = cfg().company;
  const drivers = input.industry ? industryValueDrivers[input.industry] : undefined;
  const cur = c.currency || "USD";
  return generateJson(DeckDraft, {
    system: `You build sales pitch decks for ${c.name} (${c.website}), ${c.tagline || "an agency"}, run by ${cfg().profile.name}${cfg().profile.location ? ` in ${cfg().profile.location}` : ""}. ${voice()}
Decks are short, visual and specific: one idea per slide, at most 5 short points per slide, no paragraphs. The goal is a first paid phase or a scoping call, not a lecture.`,
    prompt: `Build a deck titled "${input.title}"${input.prospect ? ` for ${input.prospect}` : " (a general capabilities deck: no single prospect)"}.
Audience and goal: ${input.audience || "the decision maker; goal: agree a free 30-minute scoping call"}.
${input.brief ? `Owner's brief (follow it): ${input.brief}\n` : ""}
Use 8-12 slides (always include the "chart" slide) in this order, adapting titles to the prospect. Each slide's "layout" must be exactly one of: title, bullets, stat, chart, statement, pricing, cta (lowercase).
1. "title": deck title; subtitle = the promise in one line; bullets = short tags (prospect name, month and year).
2. "statement": where they are today, from the research (subtitle = one strong sentence).
3. "bullets": the problems or missed opportunities, framed in what their leaders care about (money, risk, time, reputation).
4. "statement" or "bullets": our approach: the chosen angle, starting with a low-risk first phase.
5. "bullets": what we deliver, phase by phase, with outcomes.
6. "stat": 2-4 expected outcomes as "value | label". Only use numbers you can justify from the research or as clearly labelled estimates ("est."); never invent past client results.
7. "bullets": why ${c.name} (how we work: ${c.terms.slice(0, 3).join("; ") || "weekly demos, client owns the work"}).
8. "pricing": 1-4 packages as "name | price | what it includes", using the prices below exactly in ${cur}; custom work says "quoted after scoping".
7b. "chart": a bar chart comparing 2-5 numbers that matter to them (for example hours per week today vs with us, cost today vs after). subtitle = what the numbers measure and the unit; bullets = "label | number" with a plain number or percentage (e.g. "Today | 40", "With us | 12"). Label estimates as "est." in the subtitle; never invent past client results.
9. "bullets": timeline.
10. "cta": the next step${input.includeFoundingOffer ? ` (mention the founding-client offer: ${c.foundingOffer.text})` : ""}; bullets = ${cfg().profile.name}, ${cfg().profile.phone}, ${c.website}.
"notes" on each slide: 1-3 sentences of speaker notes. "angle": one sentence naming the angle you chose.

${serviceMenu()}

<industry_value_drivers>${drivers ?? "Infer from the research what matters most to leaders in this industry."}</industry_value_drivers>
${input.about ? `<company_profile>${input.about}</company_profile>` : ""}
${input.research ? `<research>${input.research}</research>` : "<research>None: keep claims about the prospect general and ask questions instead of asserting facts.</research>"}
${input.previousPitch ? `<earlier_pitch_email>${input.previousPitch.slice(0, 4000)}</earlier_pitch_email>` : ""}
${input.previousProposal ? `<earlier_proposal>${input.previousProposal.slice(0, 8000)}</earlier_proposal>` : ""}`,
    maxTokens: 10000,
    effort: "high",
    area: "deck",
  });
}
