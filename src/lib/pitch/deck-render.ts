/**
 * Pitch deck slides: the data shape and ONE renderer used everywhere (editor previews, the presenter and the PDF),
 * so what the owner edits is exactly what the prospect sees. Pure functions, no server imports: safe in client components.
 *
 * Slides are 16:9 and sized in container units (cqw), so the same markup scales from a thumbnail to full screen and to a
 * 1280x720 PDF page.
 */

export const LAYOUTS = ["title", "bullets", "stat", "chart", "statement", "pricing", "cta"] as const;
export type Layout = (typeof LAYOUTS)[number];

export const LAYOUT_LABEL: Record<Layout, string> = {
  title: "Title",
  bullets: "Points",
  stat: "Numbers",
  chart: "Bar chart",
  statement: "Big statement",
  pricing: "Packages / pricing",
  cta: "Next step",
};

/** How each layout reads its "points" (one per line in the editor). */
export const LAYOUT_HINT: Record<Layout, string> = {
  title: "Optional: one line per tag shown under the title (e.g. the prospect's name, the date).",
  bullets: "One point per line.",
  stat: "One per line: value | label, e.g. 40% | fewer manual hours",
  chart: "One bar per line: label | value, e.g. Today | 40  then  With us | 12 (the subtitle can name the unit)",
  statement: "Optional: one supporting line per row.",
  pricing: "One package per line: name | price | what it includes",
  cta: "One line per contact detail or step.",
};

export type DeckSlide = {
  id: string;
  layout: Layout;
  title: string;
  subtitle: string;
  bullets: string[];
  notes: string;
};

export type DeckBrand = { company: string; website: string; presenter: string; contact: string; prospect: string | null };

const isLayout = (v: unknown): v is Layout => typeof v === "string" && (LAYOUTS as readonly string[]).includes(v);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export const newSlideId = () => Math.random().toString(36).slice(2, 10);

/** Read slides from the database (or AI output), dropping anything malformed. */
export function parseSlides(v: unknown): DeckSlide[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 40).flatMap((s): DeckSlide[] => {
    if (!s || typeof s !== "object") return [];
    const o = s as Record<string, unknown>;
    return [
      {
        id: str(o.id, 20) || newSlideId(),
        layout: isLayout(o.layout) ? o.layout : "bullets",
        title: str(o.title, 160),
        subtitle: str(o.subtitle, 400),
        bullets: Array.isArray(o.bullets) ? o.bullets.filter((b): b is string => typeof b === "string" && !!b.trim()).slice(0, 8).map((b) => b.slice(0, 240)) : [],
        notes: str(o.notes, 2000),
      },
    ];
  });
}

/**
 * Models often skip the optional chart slide. If a drafted deck has none, build one from its "Numbers" slide (value | label rows)
 * and insert it right after, so every drafted deck has a graph.
 */
export function ensureChart(slides: DeckSlide[]): DeckSlide[] {
  if (slides.some((s) => s.layout === "chart")) return slides;
  const i = slides.findIndex((s) => s.layout === "stat" && s.bullets.filter((b) => /\d/.test(b.split("|")[0] ?? "")).length >= 2);
  if (i < 0) return slides;
  const rows = slides[i].bullets.slice(0, 5).flatMap((b) => {
    const [value, ...label] = b.split("|").map((x) => x.trim());
    return /\d/.test(value ?? "") && label.length ? [`${label.join(" ")} | ${value}`] : [];
  });
  if (rows.length < 2) return slides;
  const chart: DeckSlide = { id: newSlideId(), layout: "chart", title: slides[i].title, subtitle: slides[i].subtitle || "Expected outcomes (est.)", bullets: rows, notes: slides[i].notes };
  return [...slides.slice(0, i + 1), chart, ...slides.slice(i + 1)];
}

/** A sensible starting structure for a blank deck. */
type SlideSeed = [layout: Layout, title: string, subtitle?: string, bullets?: string[]];
type Outline = { id: string; name: string; description: string; slides: (prospect: string | null, company: string) => SlideSeed[] };

/** The outlines a new deck can start from. Listed in the New deck panel; "proposal" is the default. */
export const DECK_OUTLINES: Outline[] = [
  {
    id: "proposal",
    name: "Proposal",
    description: "A short, price-led proposal for a specific prospect.",
    slides: (p, c) => [
      ["title", p ? `${c} for ${p}` : c, "A short proposal", p ? [p] : []],
      ["statement", "Where you are today", "One sentence on the situation and what it costs them."],
      ["bullets", "What we propose", "", ["A low-risk first phase", "The bigger engagement it leads to", "Ongoing support"]],
      ["stat", "What changes", "", ["X% | less manual work", "Y days | faster turnaround"]],
      ["chart", "Before and after", "Hours per week on the task (est.)", ["Today | 40", "With us | 12"]],
      ["pricing", "Investment", "", ["Starter | price | what it includes"]],
      ["cta", "Next step", "A free 30-minute call to scope the first phase."],
    ],
  },
  {
    id: "capabilities",
    name: "Capabilities overview",
    description: "Who you are and what you do, for a general audience.",
    slides: (p, c) => [
      ["title", p ? `${c} for ${p}` : c, "Capabilities overview", p ? [p] : []],
      ["statement", "What we do", "One sentence on the problem you solve and for whom."],
      ["bullets", "Our services", "", ["Service one", "Service two", "Service three"]],
      ["stat", "Track record", "", ["N | projects delivered", "X% | repeat clients"]],
      ["bullets", "How we work", "", ["Discovery", "Build", "Support"]],
      ["cta", "Get in touch", "Let's talk about what you need."],
    ],
  },
  {
    id: "discovery",
    name: "Intro and discovery",
    description: "A light first-meeting deck that focuses on their problems.",
    slides: (p, c) => [
      ["title", p ? `${c} and ${p}` : c, "An introduction", p ? [p] : []],
      ["statement", "What we have noticed", "What you saw in their business that prompted this conversation."],
      ["bullets", "Questions we would like to explore", "", ["Where does time go today?", "What is hardest to scale?", "What has been tried before?"]],
      ["bullets", "Where we could help", "", ["Idea one", "Idea two"]],
      ["cta", "Next step", "A 30-minute discovery call."],
    ],
  },
  {
    id: "case",
    name: "Case study",
    description: "Lead with a past result, then show how it applies to them.",
    slides: (p, c) => [
      ["title", p ? `${c}: results for ${p}` : `${c}: results`, "A recent client story", p ? [p] : []],
      ["statement", "The challenge", "What the client was struggling with."],
      ["bullets", "What we did", "", ["Step one", "Step two", "Step three"]],
      ["stat", "The result", "", ["X% | improvement", "Y weeks | to launch"]],
      ["chart", "Before and after", "Hours per week on the task", ["Before | 40", "After | 12"]],
      ["statement", p ? `What this could mean for ${p}` : "What this could mean for you", "How the same approach fits their situation."],
      ["cta", "Next step", "A free 30-minute call to scope it."],
    ],
  },
];

export const DEFAULT_OUTLINE = DECK_OUTLINES[0].id;

/** Slides for a blank deck from the chosen outline (falls back to the default). */
export function starterSlides(prospect: string | null, company: string, outlineId: string = DEFAULT_OUTLINE): DeckSlide[] {
  const o = DECK_OUTLINES.find((x) => x.id === outlineId) ?? DECK_OUTLINES[0];
  return o.slides(prospect, company).map(([layout, title, subtitle = "", bullets = []]) => ({ id: newSlideId(), layout, title, subtitle, bullets, notes: "" }));
}

/** Slide titles of an outline, for listing it in the UI. */
export const outlineTitles = (o: Outline) => o.slides(null, "").map((s) => s[1]);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const split = (line: string) => line.split("|").map((x) => x.trim());

/** Styles for slides. Scoped under .deck-slide so they never leak into the app. */
export const DECK_CSS = `
.deck-slide{container-type:inline-size;position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;background:#fff;color:#1f2328;font-family:Lato,Calibri,"Segoe UI",system-ui,sans-serif;line-height:1.25;box-sizing:border-box}
.deck-slide *{box-sizing:border-box;margin:0;padding:0}
.deck-slide .ds-in{position:absolute;inset:0;padding:5.5cqw 6.5cqw 7cqw;display:flex;flex-direction:column}
.deck-slide .ds-bar{position:absolute;left:0;top:0;bottom:0;width:1.1cqw;background:#b3121b}
.deck-slide .ds-eyebrow{font-size:1.25cqw;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#b3121b;margin-bottom:1.4cqw}
.deck-slide h2{font-size:3.6cqw;font-weight:800;color:#1f3a63;letter-spacing:-.01em}
.deck-slide .ds-sub{font-size:1.9cqw;color:#5b6470;margin-top:1.4cqw;max-width:80%}
.deck-slide ul{list-style:none;margin-top:3cqw;display:grid;gap:1.6cqw}
.deck-slide li{font-size:2cqw;padding-left:2.6cqw;position:relative}
.deck-slide li:before{content:"";position:absolute;left:0;top:.75cqw;width:1.1cqw;height:1.1cqw;background:#b3121b;border-radius:.2cqw}
.deck-slide .ds-foot{position:absolute;left:6.5cqw;right:6.5cqw;bottom:2.6cqw;display:flex;justify-content:space-between;font-size:1.15cqw;color:#8a929c}
.deck-slide .ds-foot b{color:#1f3a63}
.deck-slide.ds-title{background:#1f3a63;color:#fff}
.deck-slide.ds-title .ds-in{justify-content:center}
.deck-slide.ds-title h2{color:#fff;font-size:5.4cqw;max-width:85%}
.deck-slide.ds-title .ds-sub{color:#c9d2de;font-size:2.3cqw}
.deck-slide.ds-title .ds-eyebrow{color:#ff8a8f}
.deck-slide.ds-title .ds-tags{display:flex;gap:1cqw;margin-top:3cqw;flex-wrap:wrap}
.deck-slide.ds-title .ds-tags span{font-size:1.3cqw;border:1px solid rgba(255,255,255,.35);border-radius:99px;padding:.5cqw 1.4cqw;color:#fff}
.deck-slide.ds-title .ds-foot{color:#c9d2de}.deck-slide.ds-title .ds-foot b{color:#fff}
.deck-slide.ds-statement .ds-in{justify-content:center}
.deck-slide.ds-statement h2{font-size:2cqw;color:#b3121b;text-transform:uppercase;letter-spacing:.12em}
.deck-slide.ds-statement .ds-big{font-size:4.2cqw;font-weight:800;color:#1f3a63;margin-top:2cqw;max-width:88%;line-height:1.15}
.deck-slide.ds-statement ul{margin-top:2.4cqw}
.deck-slide .ds-stats{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:2.4cqw;margin-top:auto;margin-bottom:auto}
.deck-slide .ds-stat{border-top:.5cqw solid #b3121b;padding-top:1.6cqw}
.deck-slide .ds-stat b{display:block;font-size:6cqw;font-weight:800;color:#1f3a63;line-height:1}
.deck-slide .ds-stat span{display:block;font-size:1.7cqw;color:#5b6470;margin-top:1cqw}
.deck-slide .ds-chart{display:grid;gap:1.6cqw;margin-top:3cqw;align-content:center;flex:1}
.deck-slide .ds-row{display:grid;grid-template-columns:16cqw 1fr 9cqw;align-items:center;gap:1.6cqw}
.deck-slide .ds-lab{font-size:1.8cqw;color:#1f2328}
.deck-slide .ds-track{height:3.2cqw;background:#eef1f5;border-radius:.6cqw;overflow:hidden}
.deck-slide .ds-track i{display:block;height:100%;background:#1f3a63;border-radius:.6cqw}
.deck-slide .ds-row:first-child .ds-track i{background:#b3121b}
.deck-slide .ds-val{font-size:2.2cqw;font-weight:800;color:#1f3a63}
.deck-slide .ds-cards{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:1.8cqw;margin-top:3cqw;flex:1;max-height:70%}
.deck-slide .ds-card{border:1px solid #c9d2de;border-radius:1cqw;padding:2cqw;display:flex;flex-direction:column;gap:1cqw}
.deck-slide .ds-card:first-child{border-color:#b3121b;box-shadow:inset 0 .5cqw 0 #b3121b}
.deck-slide .ds-card h3{font-size:2cqw;color:#1f3a63}
.deck-slide .ds-card .ds-price{font-size:2.6cqw;font-weight:800;color:#b3121b}
.deck-slide .ds-card p{font-size:1.45cqw;color:#5b6470}
.deck-slide.ds-cta{background:#b3121b;color:#fff}
.deck-slide.ds-cta .ds-in{justify-content:center}
.deck-slide.ds-cta h2{color:#fff;font-size:5cqw}
.deck-slide.ds-cta .ds-sub{color:#ffe1e2;font-size:2.4cqw}
.deck-slide.ds-cta li:before{background:#fff}
.deck-slide.ds-cta .ds-foot,.deck-slide.ds-cta .ds-foot b{color:#ffe1e2}
.deck-slide .ds-empty{color:#a0a7b0;font-style:italic}
`;

/** The inner HTML of one slide (wrapped by the caller in <div class="deck-slide ds-<layout>">). */
export function slideInnerHtml(s: DeckSlide, brand: DeckBrand, index: number, total: number): string {
  const title = s.title ? esc(s.title) : `<span class="ds-empty">Untitled slide</span>`;
  const sub = s.subtitle ? `<p class="ds-sub">${esc(s.subtitle)}</p>` : "";
  const list = (items: string[]) => (items.length ? `<ul>${items.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : "");
  const foot = `<div class="ds-foot"><span><b>${esc(brand.company)}</b>${brand.website ? ` · ${esc(brand.website)}` : ""}</span><span>${index + 1} / ${total}</span></div>`;
  const bar = s.layout === "title" || s.layout === "cta" ? "" : `<div class="ds-bar"></div>`;
  let body = "";
  switch (s.layout) {
    case "title":
      body = `<div class="ds-eyebrow">${esc(brand.company)}${brand.prospect ? ` × ${esc(brand.prospect)}` : ""}</div><h2>${title}</h2>${sub}${
        s.bullets.length ? `<div class="ds-tags">${s.bullets.map((b) => `<span>${esc(b)}</span>`).join("")}</div>` : ""
      }`;
      break;
    case "statement":
      body = `<h2>${title}</h2><p class="ds-big">${s.subtitle ? esc(s.subtitle) : `<span class="ds-empty">Add the statement in the subtitle</span>`}</p>${list(s.bullets)}`;
      break;
    case "stat":
      body = `<h2>${title}</h2>${sub}<div class="ds-stats">${s.bullets
        .slice(0, 4)
        .map((b) => {
          const [value, ...label] = split(b);
          return `<div class="ds-stat"><b>${esc(value)}</b><span>${esc(label.join(" "))}</span></div>`;
        })
        .join("")}</div>`;
      break;
    case "chart": {
      const rows = s.bullets.slice(0, 6).map((b) => {
        const [label, value = ""] = split(b);
        const n = parseFloat(value.replace(/,/g, "").replace(/[^0-9.\-]/g, ""));
        return { label, value, n: Number.isFinite(n) ? Math.max(n, 0) : 0 };
      });
      const max = Math.max(...rows.map((r) => r.n), 1);
      body = `<h2>${title}</h2>${sub}<div class="ds-chart">${rows
        .map((r) => `<div class="ds-row"><span class="ds-lab">${esc(r.label)}</span><div class="ds-track"><i style="width:${Math.max(2, Math.round((r.n / max) * 100))}%"></i></div><span class="ds-val">${esc(r.value)}</span></div>`)
        .join("")}</div>`;
      break;
    }
    case "pricing":
      body = `<h2>${title}</h2>${sub}<div class="ds-cards">${s.bullets
        .slice(0, 4)
        .map((b) => {
          const [name, price = "", ...rest] = split(b);
          return `<div class="ds-card"><h3>${esc(name)}</h3>${price ? `<div class="ds-price">${esc(price)}</div>` : ""}<p>${esc(rest.join(" · "))}</p></div>`;
        })
        .join("")}</div>`;
      break;
    case "cta":
      body = `<h2>${title}</h2>${sub}${list(s.bullets.length ? s.bullets : [brand.presenter, brand.contact].filter(Boolean))}`;
      break;
    default:
      body = `<h2>${title}</h2>${sub}${list(s.bullets)}`;
  }
  return `${bar}<div class="ds-in">${body}</div>${foot}`;
}

export const slideClass = (s: DeckSlide) => `deck-slide ds-${s.layout}`;

/** A complete, printable HTML document: one 1280x720 page per slide (used for the PDF export). */
export function deckDocument(title: string, slides: DeckSlide[], brand: DeckBrand): string {
  const pages = slides.map((s, i) => `<section class="${slideClass(s)}">${slideInnerHtml(s, brand, i, slides.length)}</section>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:1280px 720px;margin:0}
html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
section.deck-slide{width:1280px;height:720px;aspect-ratio:auto;page-break-after:always;break-after:page}
${DECK_CSS}
</style></head><body>${pages}</body></html>`;
}
