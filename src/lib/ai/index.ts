import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import fs from "node:fs";
import path from "node:path";
import type { z } from "zod";
import { cfg } from "@/lib/config";

export type GenerateOptions = {
  system: string;
  prompt: string;
  /** Rough size of the answer. */
  maxTokens?: number;
  /** How hard the model should think (Claude effort). */
  effort?: "low" | "medium" | "high";
};

export interface AIProvider {
  name: string;
  available(): boolean;
  generate(opts: GenerateOptions): Promise<string>;
}

// ---------- Claude ----------
const claude: AIProvider = {
  name: "claude",
  available: () => Boolean(process.env.ANTHROPIC_API_KEY),
  async generate({ system, prompt, maxTokens = 32000, effort = "high" }) {
    const client = new Anthropic();
    const stream = client.beta.messages.stream({
      model: claudeModel(effort),
      max_tokens: maxTokens,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort },
      system,
      messages: [{ role: "user", content: prompt }],
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("Claude declined this request");
    const text = msg.content
      .filter((b) => b.type === "text")
      .map((b) => (b as { text: string }).text)
      .join("");
    if (!text) throw new Error(`Claude returned no text (stop_reason: ${msg.stop_reason})`);
    return text;
  },
};

const CLAUDE_DEFAULT_MODEL = "claude-sonnet-5-5";
/** ANTHROPIC_MODEL for everything; ANTHROPIC_PREMIUM_MODEL (optional) for the high-effort writing tasks (CV, cover letter, pitch, proposal). */
function claudeModel(effort: GenerateOptions["effort"]) {
  const base = process.env.ANTHROPIC_MODEL || CLAUDE_DEFAULT_MODEL;
  return effort === "high" ? process.env.ANTHROPIC_PREMIUM_MODEL || base : base;
}

// ---------- OpenAI ----------
const openai: AIProvider = {
  name: "openai",
  available: () => Boolean(process.env.OPENAI_API_KEY),
  async generate({ system, prompt, maxTokens = 32000 }) {
    const client = new OpenAI();
    const res = await client.responses.create({
      model: cfg().ai.openaiModel,
      instructions: system,
      input: prompt,
      max_output_tokens: maxTokens,
    });
    if (!res.output_text) throw new Error("OpenAI returned no text");
    return res.output_text;
  },
};

// ---------- DeepSeek (OpenAI-compatible Chat Completions API) ----------
// deepseek-flash (DeepSeek-V4.1-Flash) is the cheapest model; deepseek-v4-pro costs about 4x more.
const DEEPSEEK_DEFAULT_MODEL = "deepseek-flash";
/** DEEPSEEK_MODEL for everything; DEEPSEEK_PREMIUM_MODEL (optional, e.g. deepseek-v4-pro) for the high-effort writing tasks. */
function deepseekModel(effort: GenerateOptions["effort"]) {
  const base = process.env.DEEPSEEK_MODEL || DEEPSEEK_DEFAULT_MODEL;
  return effort === "high" ? process.env.DEEPSEEK_PREMIUM_MODEL || base : base;
}

const deepseek: AIProvider = {
  name: "deepseek",
  available: () => Boolean(process.env.DEEPSEEK_API_KEY),
  async generate({ system, prompt, maxTokens = 32000, effort = "high" }) {
    const client = new OpenAI({
      apiKey: process.env.DEEPSEEK_API_KEY,
      baseURL: process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com",
      timeout: 180_000,
    });
    const res = await client.chat.completions.create({
      model: deepseekModel(effort),
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    });
    const text = res.choices[0]?.message?.content;
    if (!text) throw new Error(`DeepSeek returned no text (finish_reason: ${res.choices[0]?.finish_reason ?? "unknown"})`);
    return text;
  },
};

// ---------- Gemini (free tier available via Google AI Studio) ----------
const gemini: AIProvider = {
  name: "gemini",
  available: () => Boolean(process.env.GEMINI_API_KEY),
  async generate({ system, prompt, maxTokens = 32000 }) {
    // v1beta: the "-latest" aliases (e.g. gemini-flash-latest) and preview models only exist there, not on v1.
    // The timeout stops a request to an overloaded model from hanging; long CV/proposal writes still fit in it.
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, apiVersion: "v1beta", httpOptions: { timeout: 120_000 } });
    // The free tier often returns 503 "high demand" on the bigger models, so try each model in GEMINI_MODEL in turn.
    const errors: string[] = [];
    for (const model of geminiModels()) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: prompt,
          config: { systemInstruction: system, maxOutputTokens: maxTokens },
        });
        if (!res.text) throw new Error(`returned no text (${res.candidates?.[0]?.finishReason ?? "unknown reason"})`);
        return res.text;
      } catch (e) {
        errors.push(`${model}: ${(e as Error).message.slice(0, 200)}`);
      }
    }
    throw new Error(errors.join(" | "));
  },
};

const GEMINI_DEFAULT_MODELS = "gemini-flash-latest,gemini-3.8-flash,gemini-flash-lite-latest";
function geminiModels() {
  return (process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODELS).split(",").map((m) => m.trim()).filter(Boolean);
}

// ---------- Web research (each provider's own live web search) ----------
type ResearchOptions = { system: string; prompt: string; maxTokens: number };
type Source = { title: string; url: string };
type Grounded = { text: string; sources: Source[]; model: string };

/** De-duplicates sources by URL, keeping the first title seen. */
function uniqueSources(list: { title?: string | null; url?: string | null }[]): Source[] {
  const seen = new Set<string>();
  const out: Source[] = [];
  for (const s of list) {
    if (!s.url || seen.has(s.url)) continue;
    seen.add(s.url);
    let title = s.title || "";
    if (!title) {
      try {
        title = new URL(s.url).hostname;
      } catch {
        title = s.url;
      }
    }
    out.push({ title, url: s.url });
  }
  return out;
}

/**
 * Reads a Messages-API answer that used a server-side web search tool (Claude's web_search, or DeepSeek's deepseek_web_search
 * on its Anthropic-compatible endpoint). The answer is the text after the last search; sources are the pages the text cites,
 * or, when nothing is cited, the search results.
 */
function readMessagesResearch(blocks: unknown[]): { text: string; sources: Source[] } {
  type Block = { type: string; text?: string; content?: unknown; citations?: { type: string; url?: string; title?: string | null }[] | null };
  const list = blocks as Block[];
  const lastSearch = list.reduce((at, b, i) => (b.type === "server_tool_use" || b.type.endsWith("_tool_result") ? i : at), -1);
  const answer = list.slice(lastSearch + 1).filter((b) => b.type === "text");
  const text = answer.map((b) => b.text ?? "").join("").trim();
  const cited = answer.flatMap((b) => (b.citations ?? []).filter((c) => c.type === "web_search_result_location"));
  const results = list
    .filter((b) => b.type === "web_search_tool_result" && Array.isArray(b.content))
    .flatMap((b) => b.content as { url?: string; title?: string }[]);
  return { text, sources: uniqueSources(cited.length ? cited : results).slice(0, 10) };
}

/** Claude with the server-side web_search tool. Resumes when a long search turn pauses (stop_reason "pause_turn"). */
async function claudeResearch({ system, prompt, maxTokens }: ResearchOptions): Promise<Grounded> {
  const client = new Anthropic();
  const model = claudeModel("medium");
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  const blocks: Anthropic.Beta.BetaContentBlock[] = [];
  for (let turn = 0; turn < 4; turn++) {
    const msg = await client.beta.messages
      .stream({
        model,
        max_tokens: Math.max(maxTokens, 16000), // thinking and search results share this budget
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium" },
        system,
        messages,
        tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 5 }],
      })
      .finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("Claude declined this request");
    blocks.push(...msg.content);
    if (msg.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: msg.content });
  }
  const { text, sources } = readMessagesResearch(blocks);
  if (!text) throw new Error("Claude returned no text");
  return { text, sources, model };
}

/** OpenAI with the Responses API web_search tool; sources are the url_citation annotations on the answer. */
async function openaiResearch({ system, prompt, maxTokens }: ResearchOptions): Promise<Grounded> {
  const model = cfg().ai.openaiModel;
  const res = await new OpenAI().responses.create({
    model,
    instructions: system,
    input: prompt,
    max_output_tokens: Math.max(maxTokens, 16000), // reasoning tokens count against this
    tools: [{ type: "web_search" }],
  });
  if (!res.output_text) throw new Error("OpenAI returned no text");
  const cites: { url: string; title: string }[] = [];
  for (const item of res.output) {
    if (item.type !== "message") continue;
    for (const part of item.content) {
      if (part.type !== "output_text") continue;
      for (const a of part.annotations) if (a.type === "url_citation") cites.push({ url: a.url, title: a.title });
    }
  }
  return { text: res.output_text, sources: uniqueSources(cites).slice(0, 10), model };
}

/**
 * DeepSeek with its server-side deepseek_web_search tool, through DeepSeek's Anthropic-compatible endpoint: that is the one
 * whose response format (web_search_tool_result blocks and web_search_result_location citations) DeepSeek documents.
 */
async function deepseekResearch({ system, prompt, maxTokens }: ResearchOptions): Promise<Grounded> {
  const model = deepseekModel("medium");
  const client = new Anthropic({
    apiKey: process.env.DEEPSEEK_API_KEY,
    authToken: null,
    baseURL: `${(process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "")}/anthropic`,
    timeout: 180_000,
  });
  const msg = await client.messages.create({
    model,
    max_tokens: Math.max(maxTokens, 8000),
    system,
    messages: [{ role: "user", content: prompt }],
    // DeepSeek's own tool type, not in the Anthropic SDK's types.
    tools: [{ type: "deepseek_web_search", name: "deepseek_web_search" } as unknown as Anthropic.ToolUnion],
  });
  const { text, sources } = readMessagesResearch(msg.content);
  if (!text) throw new Error(`DeepSeek returned no text (stop_reason: ${msg.stop_reason})`);
  return { text, sources, model };
}

/** Gemini with Google Search grounding; tries each model in GEMINI_MODEL in turn. */
async function geminiResearch({ system, prompt, maxTokens }: ResearchOptions): Promise<Grounded> {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, apiVersion: "v1beta", httpOptions: { timeout: 120_000 } });
  const errors: string[] = [];
  for (const model of geminiModels()) {
    try {
      const res = await ai.models.generateContent({
        model,
        contents: prompt,
        config: { systemInstruction: system, maxOutputTokens: maxTokens, tools: [{ googleSearch: {} }] },
      });
      if (!res.text) throw new Error(`returned no text (${res.candidates?.[0]?.finishReason ?? "unknown reason"})`);
      const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      return { text: res.text, sources: uniqueSources(chunks.map((ch) => ({ url: ch.web?.uri, title: ch.web?.title }))), model };
    } catch (e) {
      errors.push(`${model}: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  throw new Error(errors.join(" | "));
}

const researchers: Record<string, (opts: ResearchOptions) => Promise<Grounded>> = {
  claude: claudeResearch,
  openai: openaiResearch,
  deepseek: deepseekResearch,
  gemini: geminiResearch,
};

/**
 * Live web research: the model searches the web and the answer comes back with the pages it used. Every provider does this
 * with its own search tool, tried in the same order as generateText.
 */
export async function generateGroundedText(opts: { system: string; prompt: string; maxTokens?: number }): Promise<Grounded> {
  const chain = providerChain().filter((p) => researchers[p.name]);
  if (!chain.length) throw new Error("Web research needs an AI key in .env: ANTHROPIC_API_KEY, OPENAI_API_KEY, DEEPSEEK_API_KEY or GEMINI_API_KEY.");
  const errors: string[] = [];
  for (const p of chain) {
    try {
      return await withPaidCap(p.name, () => researchers[p.name]({ system: opts.system, prompt: opts.prompt, maxTokens: opts.maxTokens ?? 4000 }));
    } catch (e) {
      errors.push(`${p.name}: ${(e as Error).message.slice(0, 300)}`);
    }
  }
  throw new Error(`Web research failed on every provider. ${errors.join(" | ")}`);
}

// ---------- Mock (no keys yet) ----------
const mock: AIProvider = {
  name: "mock",
  available: () => true,
  async generate({ prompt }) {
    return JSON.stringify({
      _mock: true,
      note: "No AI key configured. Add GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY or DEEPSEEK_API_KEY to .env to get real drafts.",
      promptPreview: prompt.slice(0, 200),
    });
  },
};

// ---------- Daily cap on paid calls ----------
// Claude, OpenAI and DeepSeek bill per call; this stops a runaway scan or retry loop from spending all day.
// Counts are kept in storage/ai-usage.json so the web app and the `npm run scan` task share them.
const PAID = new Set(["claude", "openai", "deepseek"]);
const USAGE_FILE = path.join(process.cwd(), "storage", "ai-usage.json");
type Usage = { date: string; calls: Record<string, number> };

function today() {
  return new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD
}
function readUsage(): Usage {
  try {
    const u = JSON.parse(fs.readFileSync(USAGE_FILE, "utf8")) as Usage;
    if (u.date === today() && u.calls) return u;
  } catch {
    // missing or unreadable file: start a fresh day
  }
  return { date: today(), calls: {} };
}
function dailyPaidLimit() {
  const n = Number(process.env.AI_DAILY_PAID_CALL_LIMIT || 60);
  return Number.isFinite(n) && n >= 0 ? n : 60;
}
function paidCallsToday(u = readUsage()) {
  return Object.entries(u.calls).reduce((sum, [k, v]) => sum + (PAID.has(k) ? v : 0), 0);
}
function recordCall(provider: string) {
  const u = readUsage();
  u.calls[provider] = (u.calls[provider] ?? 0) + 1;
  try {
    fs.mkdirSync(path.dirname(USAGE_FILE), { recursive: true });
    fs.writeFileSync(USAGE_FILE, JSON.stringify(u, null, 2));
  } catch {
    // usage tracking must never break generation
  }
}

/** Runs one provider call, refusing paid providers once today's cap is reached. */
async function withPaidCap<T>(provider: string, call: () => Promise<T>): Promise<T> {
  if (PAID.has(provider)) {
    const limit = dailyPaidLimit();
    if (paidCallsToday() >= limit) throw new Error(`daily paid-call limit reached (${limit}); raise AI_DAILY_PAID_CALL_LIMIT in .env`);
    recordCall(provider); // counted before the call: a failed request may still be billed
  }
  return call();
}

function callProvider(p: AIProvider, opts: GenerateOptions): Promise<string> {
  return withPaidCap(p.name, () => p.generate(opts));
}

const registry: Record<string, AIProvider> = { claude, openai, deepseek, gemini };
const DEFAULT_ORDER = "claude,openai,deepseek,gemini";

/**
 * Every provider that has an API key in .env, in the order set by AI_PROVIDERS. Providers with a key that AI_PROVIDERS
 * leaves out are still used, after the listed ones (in DEFAULT_ORDER), so adding a key is enough to turn a provider on.
 * To turn one off, remove its key.
 */
export function providerChain(): AIProvider[] {
  const listed = (process.env.AI_PROVIDERS || DEFAULT_ORDER)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const order = [...new Set([...listed, ...DEFAULT_ORDER.split(",")])];
  const chain = order.map((n) => registry[n]).filter((p): p is AIProvider => Boolean(p?.available()));
  return chain.length ? chain : [mock];
}

export async function generateText(opts: GenerateOptions): Promise<{ text: string; provider: string }> {
  const errors: string[] = [];
  for (const p of providerChain()) {
    try {
      return { text: await callProvider(p, opts), provider: p.name };
    } catch (e) {
      errors.push(`${p.name}: ${(e as Error).message}`);
    }
  }
  throw new Error(`All AI providers failed. ${errors.join(" | ")}`);
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.search(/[{[]/);
  const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
  if (start < 0 || end < start) throw new Error("No JSON found in AI response");
  return JSON.parse(body.slice(start, end + 1));
}

/** Ask for JSON matching `schema`. Retries once with the next provider on a bad shape. */
export async function generateJson<T>(
  schema: z.ZodType<T>,
  opts: GenerateOptions,
): Promise<{ data: T; provider: string; mock: boolean }> {
  const system = `${opts.system}\n\nReply with a single JSON object only. No prose before or after it.`;
  const errors: string[] = [];
  for (const p of providerChain()) {
    try {
      const text = await callProvider(p, { ...opts, system });
      if (p.name === "mock") return { data: extractJson(text) as T, provider: "mock", mock: true };
      const parsed = schema.safeParse(extractJson(text));
      if (parsed.success) return { data: parsed.data, provider: p.name, mock: false };
      errors.push(`${p.name}: ${parsed.error.message.slice(0, 300)}`);
    } catch (e) {
      errors.push(`${p.name}: ${(e as Error).message}`);
    }
  }
  throw new Error(`AI could not produce valid output. ${errors.join(" | ")}`);
}

export function aiStatus() {
  return {
    claude: claude.available(),
    openai: openai.available(),
    deepseek: deepseek.available(),
    gemini: gemini.available(),
    order: providerChain().map((p) => p.name),
    claudeModel: process.env.ANTHROPIC_MODEL || CLAUDE_DEFAULT_MODEL,
    claudePremiumModel: process.env.ANTHROPIC_PREMIUM_MODEL || "",
    openaiModel: process.env.OPENAI_MODEL || "gpt-5",
    deepseekModel: process.env.DEEPSEEK_MODEL || DEEPSEEK_DEFAULT_MODEL,
    deepseekPremiumModel: process.env.DEEPSEEK_PREMIUM_MODEL || "",
    geminiModel: geminiModels().join(", "),
    paidCallsToday: paidCallsToday(),
    paidCallLimit: dailyPaidLimit(),
  };
}
