/**
 * Database-driven AI setup: provider API keys (encrypted), the model each provider uses, and which provider goes first.
 *  - Keys:   table AiKey. The enabled key of a provider wins over the key in .env.
 *  - Models: Setting "ai:models" = { claude: { model, premium } ... }; wins over the model in .env.
 *  - Order:  Setting "ai:primary" = provider name; it is tried first, then the rest in the default order.
 *  - Lists:  Setting "ai:modelList:<provider>" = models the provider's API reported, fetched on demand.
 * Providers read a short-lived cache (refreshAi) so the synchronous provider code needs no database calls of its own.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { db, getSetting, setSetting } from "@/lib/db";

export const PROVIDERS = ["claude", "openai", "deepseek", "gemini"] as const;
export type ProviderName = (typeof PROVIDERS)[number];
export const PROVIDER_LABEL: Record<ProviderName, string> = { claude: "Claude (Anthropic)", openai: "OpenAI", deepseek: "DeepSeek", gemini: "Gemini (Google)" };

/** The writing jobs that may use a provider's stronger model. Which of them do is saved in the database (ai:strongerAreas). */
export const STRONG_AREAS = [
  { key: "cv", label: "Tailored CVs" },
  { key: "cover_letter", label: "Cover letters" },
  { key: "pitch", label: "Pitch emails" },
  { key: "proposal", label: "Proposals" },
  { key: "deck", label: "Pitch decks" },
] as const;
export type StrongArea = (typeof STRONG_AREAS)[number]["key"];

export const isProvider = (p: string): p is ProviderName => (PROVIDERS as readonly string[]).includes(p);

// ---------- encryption ----------
/** Encryption secret: AI_KEYS_SECRET if the server has one, else derived from DATABASE_URL. It can't live in the database it protects. */
const secretKey = () => createHash("sha256").update(process.env.AI_KEYS_SECRET || `opportuneer:${process.env.DATABASE_URL ?? ""}`).digest();

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secretKey(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
function decryptSecret(stored: string): string | null {
  try {
    const [iv, tag, enc] = stored.split(".").map((p) => Buffer.from(p, "base64"));
    const d = createDecipheriv("aes-256-gcm", secretKey(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
  } catch {
    return null; // secret changed: the key can't be read
  }
}

// ---------- cache ----------
export type ModelChoice = { model?: string; premium?: string };
type Runtime = { at: number; dailyLimit: number; strongAreas: string[]; keys: Partial<Record<ProviderName, string>>; models: Partial<Record<ProviderName, ModelChoice>>; primary: ProviderName | null };
const g = globalThis as unknown as { __aiRt?: Runtime };
const TTL_MS = 5000;

/** Reload keys, models and the primary provider from the database (at most every 5 seconds unless forced). Never throws. */
export async function refreshAi(force = false) {
  if (!force && g.__aiRt && Date.now() - g.__aiRt.at < TTL_MS) return;
  try {
    const [rows, models, primary, dailyLimit, strongAreas] = await Promise.all([db.aiKey.findMany({ where: { enabled: true }, orderBy: { createdAt: "desc" } }), getSetting<Runtime["models"]>("ai:models", {}), getSetting<string | null>("ai:primary", null), getSetting<number>("ai:dailyLimit", 60), getSetting<string[]>("ai:strongerAreas", STRONG_AREAS.map((a) => a.key))]);
    const keys: Runtime["keys"] = {};
    for (const r of rows) {
      if (!isProvider(r.provider) || keys[r.provider]) continue;
      const k = decryptSecret(r.secret);
      if (k) keys[r.provider] = k;
    }
    g.__aiRt = { at: Date.now(), dailyLimit: Number.isFinite(dailyLimit) && dailyLimit >= 0 ? dailyLimit : 60, strongAreas: Array.isArray(strongAreas) ? strongAreas : [], keys, models: models ?? {}, primary: primary && isProvider(primary) ? primary : null };
  } catch (e) {
    console.error("[ai] could not load keys and models:", (e as Error).message);
    g.__aiRt = { at: Date.now(), dailyLimit: g.__aiRt?.dailyLimit ?? 60, strongAreas: g.__aiRt?.strongAreas ?? [], keys: g.__aiRt?.keys ?? {}, models: g.__aiRt?.models ?? {}, primary: g.__aiRt?.primary ?? null };
  }
}

/** The API key to use: the enabled one stored in the database. */
export const aiKey = (p: ProviderName): string | undefined => g.__aiRt?.keys[p] || undefined;
/** Daily cap on paid AI calls, from the database. */
/** Does this kind of work use the stronger model? */
export const usesStrongModel = (area?: string) => Boolean(area && g.__aiRt?.strongAreas.includes(area));
export const dailyLimit = () => g.__aiRt?.dailyLimit ?? 60;
export const modelChoice = (p: ProviderName): ModelChoice => g.__aiRt?.models[p] ?? {};
export const primaryProvider = (): ProviderName | null => g.__aiRt?.primary ?? null;

// ---------- model lists ----------
type ModelList = { models: string[]; at: string };

const get = async (url: string, headers: Record<string, string>) => {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`);
  return res.json() as Promise<Record<string, unknown>>;
};

/** Ask the provider's API which models this key can use. */
export async function fetchModels(p: ProviderName, key: string): Promise<string[]> {
  const ids = (list: unknown, field = "id") => ((list as Record<string, unknown>[]) ?? []).map((m) => String(m[field] ?? "")).filter(Boolean);
  let out: string[];
  if (p === "claude") out = ids((await get("https://api.anthropic.com/v1/models?limit=100", { "x-api-key": key, "anthropic-version": "2023-06-01" })).data);
  else if (p === "openai") out = ids((await get("https://api.openai.com/v1/models", { Authorization: `Bearer ${key}` })).data).filter((m) => /^(gpt|o\d|chatgpt)/.test(m) && !/(embed|audio|image|tts|whisper|realtime|moderation|transcribe|search|dall)/.test(m));
  else if (p === "deepseek") out = ids((await get(`${(process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "")}/models`, { Authorization: `Bearer ${key}` })).data);
  else {
    const j = await get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { "x-goog-api-key": key });
    out = ((j.models as { name: string; supportedGenerationMethods?: string[] }[]) ?? []).filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
  }
  return [...new Set(out)].sort();
}

export async function storeModels(p: ProviderName, models: string[]) {
  await setSetting(`ai:modelList:${p}`, { models, at: new Date().toISOString() } satisfies ModelList);
}

// ---------- state for the settings screen ----------
export async function aiAdminState() {
  await refreshAi(true);
  const [keys, lists] = await Promise.all([db.aiKey.findMany({ orderBy: { createdAt: "desc" } }), Promise.all(PROVIDERS.map((p) => getSetting<ModelList | null>(`ai:modelList:${p}`, null)))]);
  const primary = primaryProvider();
  return PROVIDERS.map((p, i) => {
    const mine = keys.filter((k) => k.provider === p).map((k) => ({ id: k.id, label: k.label, last4: k.last4, enabled: k.enabled, createdAt: k.createdAt, readable: decryptSecret(k.secret) !== null }));
    const dbKey = mine.find((k) => k.enabled && k.readable);
    return {
      provider: p,
      label: PROVIDER_LABEL[p],
      source: dbKey ? ("database" as const) : ("none" as const),
      keys: mine,
      primary: primary === p,
      choice: modelChoice(p),
      models: lists[i]?.models ?? [],
      dailyLimit: g.__aiRt?.dailyLimit ?? 60,
      strongAreas: g.__aiRt?.strongAreas ?? [],
      modelsAt: lists[i]?.at ? new Date(lists[i]!.at) : null,
    };
  });
}

/** Decrypted key of one stored AiKey (server only), for validating a key the owner just added or re-enabled. */
export async function storedKey(id: string): Promise<{ provider: ProviderName; key: string } | null> {
  const r = await db.aiKey.findUnique({ where: { id } });
  const k = r && isProvider(r.provider) ? decryptSecret(r.secret) : null;
  return r && k && isProvider(r.provider) ? { provider: r.provider, key: k } : null;
}
