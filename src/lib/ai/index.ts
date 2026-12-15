import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenAI } from "@google/genai";
import type { z } from "zod";
import { cfg } from "@/lib/config";
import { aiKey, modelChoice, primaryProvider, refreshAi, usesStrongModel, type StrongArea } from "@/lib/ai/keys";
import { dailyPaidLimit, paidCallsToday, providerSpendThisMonth, trackCall, type Tracked, type Usage } from "@/lib/ai/usage";

export type GenerateOptions = {
  system: string;
  prompt: string;
  /** Rough size of the answer. */
  maxTokens?: number;
  /** How hard the model should think (Claude effort). */
  effort?: "low" | "medium" | "high";
  /** The kind of writing this is. The provider's stronger model is used only for the areas switched on in the database. */
  area?: StrongArea;
};

export interface AIProvider {
  name: string;
  available(): boolean;
  /** The model a call will ask for: the stronger one for the areas switched on, else the normal one. */
  model(strong?: boolean): string;
  generate(opts: GenerateOptions): Promise<Tracked<string>>;
}

/** Messages API usage, with cache writes and reads weighted to their price relative to plain input. */
function messagesUsage(u: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null; server_tool_use?: { web_search_requests?: number } | null }): Usage {
  return {
    input: u.input_tokens + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1,
    output: u.output_tokens,
    searches: u.server_tool_use?.web_search_requests ?? 0,
  };
}
const addUsage = (a: Usage, b: Usage): Usage => ({ input: a.input + b.input, output: a.output + b.output, searches: (a.searches ?? 0) + (b.searches ?? 0) });

// ---------- Claude ----------
const CLAUDE_DEFAULT_MODEL = "claude-sonnet-5-5";
/** The model saved in the database for everything; its stronger model only for the writing areas switched on (CV, cover letter, pitch, proposal, deck). */
function claudeModel(strong?: boolean) {
  const c = modelChoice("claude");
  const base = c.model || CLAUDE_DEFAULT_MODEL;
  return strong ? c.premium || base : base;
}

const claude: AIProvider = {
  name: "claude",
  available: () => Boolean(aiKey("claude")),
  model: claudeModel,
  async generate({ system, prompt, maxTokens = 32000, effort = "high", area }) {
    const client = new Anthropic({ apiKey: aiKey("claude") });
    const stream = client.beta.messages.stream({
      model: claudeModel(usesStrongModel(area)),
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
    return { value: text, model: msg.model, usage: messagesUsage(msg.usage) };
  },
};

// ---------- OpenAI ----------
const openaiModel = () => modelChoice("openai").model || cfg().ai.openaiModel;
const openai: AIProvider = {
  name: "openai",
  available: () => Boolean(aiKey("openai")),
  model: () => openaiModel(),
  async generate({ system, prompt, maxTokens = 32000 }) {
    const client = new OpenAI({ apiKey: aiKey("openai") });
    const res = await client.responses.create({
      model: openaiModel(),
      instructions: system,
      input: prompt,
      max_output_tokens: maxTokens,
    });
    if (!res.output_text) throw new Error("OpenAI returned no text");
    return { value: res.output_text, model: res.model, usage: { input: res.usage?.input_tokens ?? 0, output: res.usage?.output_tokens ?? 0 } };
  },
};

// ---------- DeepSeek (OpenAI-compatible Chat Completions API) ----------
// deepseek-flash (DeepSeek-V4.1-Flash) is the cheapest model; deepseek-v4-pro costs about 4x more.
const DEEPSEEK_DEFAULT_MODEL = "deepseek-flash";
/** The model saved in the database for everything; its stronger model only for the writing areas switched on. */
function deepseekModel(strong?: boolean) {
  const c = modelChoice("deepseek");
  const base = c.model || DEEPSEEK_DEFAULT_MODEL;
  return strong ? c.premium || base : base;
}
const deepseekBase = () => (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");

const deepseek: AIProvider = {
  name: "deepseek",
  available: () => Boolean(aiKey("deepseek")),
  model: deepseekModel,
  async generate({ system, prompt, maxTokens = 32000, area }) {
    const strong = usesStrongModel(area);
    const client = new OpenAI({ apiKey: aiKey("deepseek"), baseURL: deepseekBase(), timeout: 180_000 });
    const res = await client.chat.completions.create({
      model: deepseekModel(strong),
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    });
    const text = res.choices[0]?.message?.content;
    if (!text) throw new Error(`DeepSeek returned no text (finish_reason: ${res.choices[0]?.finish_reason ?? "unknown"})`);
    return { value: text, model: res.model || deepseekModel(strong), usage: { input: res.usage?.prompt_tokens ?? 0, output: res.usage?.completion_tokens ?? 0 } };
  },
};

// ---------- Gemini (free tier available via Google AI Studio) ----------
const GEMINI_DEFAULT_MODELS = "gemini-flash-latest,gemini-3.8-flash,gemini-flash-lite-latest";
function geminiModels() {
  const chosen = modelChoice("gemini").model;
  const fallbacks = GEMINI_DEFAULT_MODELS.split(",").map((m) => m.trim()).filter(Boolean);
  return chosen ? [chosen] : fallbacks;
}
type GeminiUsage = { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } | undefined;
const geminiUsage = (u: GeminiUsage): Usage => ({ input: u?.promptTokenCount ?? 0, output: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0) });

const gemini: AIProvider = {
  name: "gemini",
  available: () => Boolean(aiKey("gemini")),
  model: () => geminiModels()[0] ?? "gemini",
  async generate({ system, prompt, maxTokens = 32000 }) {
    // v1beta: the "-latest" aliases (e.g. gemini-flash-latest) and preview models only exist there, not on v1.
    // The timeout stops a request to an overloaded model from hanging; long CV/proposal writes still fit in it.
    const ai = new GoogleGenAI({ apiKey: aiKey("gemini"), apiVersion: "v1beta", httpOptions: { timeout: 120_000 } });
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
        return { value: res.text, model, usage: geminiUsage(res.usageMetadata) };
      } catch (e) {
        errors.push(`${model}: ${(e as Error).message.slice(0, 200)}`);
      }
    }
    throw new Error(errors.join(" | "));
  },
};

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
async function claudeResearch({ system, prompt, maxTokens }: ResearchOptions): Promise<Tracked<Grounded>> {
  const client = new Anthropic({ apiKey: aiKey("claude") });
  let model = claudeModel(false);
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  const blocks: Anthropic.Beta.BetaContentBlock[] = [];
  let usage: Usage = { input: 0, output: 0, searches: 0 };
  for (let turn = 0; turn < 4; turn++) {
    const msg = await client.beta.messages
      .stream({
        model: claudeModel(false),
        max_tokens: Math.max(maxTokens, 16000), // thinking and search results share this budget
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium" },
        system,
        messages,
        tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 5 }],
      })
      .finalMessage();
    usage = addUsage(usage, messagesUsage(msg.usage));
    model = msg.model;
    if (msg.stop_reason === "refusal") throw new Error("Claude declined this request");
    blocks.push(...msg.content);
    if (msg.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: msg.content });
  }
  const { text, sources } = readMessagesResearch(blocks);
  if (!text) throw new Error("Claude returned no text");
  return { value: { text, sources, model }, model, usage };
}

/** OpenAI with the Responses API web_search tool; sources are the url_citation annotations on the answer. */
async function openaiResearch({ system, prompt, maxTokens }: ResearchOptions): Promise<Tracked<Grounded>> {
  const res = await new OpenAI({ apiKey: aiKey("openai") }).responses.create({
    model: openaiModel(),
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
  const searches = res.output.filter((i) => i.type === "web_search_call").length;
  return {
    value: { text: res.output_text, sources: uniqueSources(cites).slice(0, 10), model: res.model },
    model: res.model,
    usage: { input: res.usage?.input_tokens ?? 0, output: res.usage?.output_tokens ?? 0, searches },
  };
}

/**
 * DeepSeek with its server-side deepseek_web_search tool, through DeepSeek's Anthropic-compatible endpoint: that is the one
 * whose response format (web_search_tool_result blocks and web_search_result_location citations) DeepSeek documents.
 */
async function deepseekResearch({ system, prompt, maxTokens }: ResearchOptions): Promise<Tracked<Grounded>> {
  const model = deepseekModel(false);
  const client = new Anthropic({ apiKey: aiKey("deepseek"), authToken: null, baseURL: `${deepseekBase()}/anthropic`, timeout: 180_000 });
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
  return { value: { text, sources, model }, model, usage: messagesUsage(msg.usage) };
}

/** Gemini with Google Search grounding; tries each model in GEMINI_MODEL in turn. */
async function geminiResearch({ system, prompt, maxTokens }: ResearchOptions): Promise<Tracked<Grounded>> {
  const ai = new GoogleGenAI({ apiKey: aiKey("gemini"), apiVersion: "v1beta", httpOptions: { timeout: 120_000 } });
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
      return { value: { text: res.text, sources: uniqueSources(chunks.map((ch) => ({ url: ch.web?.uri, title: ch.web?.title }))), model }, model, usage: geminiUsage(res.usageMetadata) };
    } catch (e) {
      errors.push(`${model}: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  throw new Error(errors.join(" | "));
}

const researchers: Record<string, (opts: ResearchOptions) => Promise<Tracked<Grounded>>> = {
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
  await refreshAi();
  const chain = providerChain().filter((p) => researchers[p.name]);
  if (!chain.length) throw new Error("Web research needs an AI key in .env: ANTHROPIC_API_KEY, OPENAI_API_KEY, DEEPSEEK_API_KEY or GEMINI_API_KEY.");
  const errors: string[] = [];
  for (const p of chain) {
    try {
      return await trackCall(p.name, "research", p.model(false), () => researchers[p.name]({ system: opts.system, prompt: opts.prompt, maxTokens: opts.maxTokens ?? 4000 }));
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
  model: () => "mock",
  async generate({ prompt }) {
    const value = JSON.stringify({
      _mock: true,
      note: "No AI key configured. Add GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY or DEEPSEEK_API_KEY to .env to get real drafts.",
      promptPreview: prompt.slice(0, 200),
    });
    return { value, model: "mock", usage: { input: 0, output: 0 } };
  },
};

/** One provider call, logged with its real cost; paid providers stop at the daily cap and at their monthly budget. */
async function callProvider(p: AIProvider, opts: GenerateOptions): Promise<string> {
  if (p.name === "mock") return (await p.generate(opts)).value;
  return trackCall(p.name, "text", p.model(usesStrongModel(opts.area)), () => p.generate(opts));
}

const registry: Record<string, AIProvider> = { claude, openai, deepseek, gemini };
const DEFAULT_ORDER = "claude,openai,deepseek,gemini";

/**
 * The one provider in use: the primary (chosen in the database), or the first provider with a key if none is chosen.
 * There is no fallback to other providers: if it fails, the action fails.
 */
export function providerChain(): AIProvider[] {
  const first = primaryProvider();
  // Only one provider is used at a time: the primary, or (if none is chosen or its key is gone) the first one that has a key.
  const pick = (first && registry[first]?.available() ? registry[first] : DEFAULT_ORDER.split(",").map((n) => registry[n]).find((p) => p.available())) ?? mock;
  return [pick];
}

export async function generateText(opts: GenerateOptions): Promise<{ text: string; provider: string }> {
  await refreshAi();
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
  await refreshAi();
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

export async function aiStatus() {
  await refreshAi();
  const [paidToday, spent] = await Promise.all([paidCallsToday(), providerSpendThisMonth()]);
  return {
    claude: claude.available(),
    openai: openai.available(),
    deepseek: deepseek.available(),
    gemini: gemini.available(),
    order: providerChain().map((p) => p.name),
    claudeModel: claudeModel(false),
    claudePremiumModel: claudeModel(true),
    openaiModel: openaiModel(),
    deepseekModel: deepseekModel(false),
    deepseekPremiumModel: deepseekModel(true),
    geminiModel: geminiModels().join(", "),
    paidCallsToday: paidToday,
    paidCallLimit: dailyPaidLimit(),
    /** Real cost this month (KES) and budget per provider. */
    spentKes: spent,
    budgetsKes: cfg().ai.budgetsKes ?? {},
  };
}
