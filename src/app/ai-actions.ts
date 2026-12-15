"use server";

/**
 * AI provider setup (owner only): add or remove API keys, switch the primary provider, pick each provider's model and
 * refresh the list of models a key can use. Everything is stored in the database (see src/lib/ai/keys.ts).
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { db, getSetting, setSetting } from "@/lib/db";
import {
  aiKey,
  encryptSecret,
  PROVIDER_LABEL,
  STRONG_AREAS,
  fetchModels,
  isProvider,
  refreshAi,
  storedKey,
  storeModels,
  type ModelChoice,
} from "@/lib/ai/keys";
import { ME } from "@/lib/workspaces";

const BACK = `${ME}/usage`;

async function attempt(
  fn: () => Promise<unknown>,
  success: string | (() => string),
  tab = "providers",
) {
  await requireOwner();
  let error: string | null = null;
  try {
    await fn();
    await refreshAi(true);
  } catch (e) {
    error = (e as Error).message;
  }
  revalidatePath(BACK);
  redirect(
    `${BACK}?${error ? `error=${encodeURIComponent(error.slice(0, 300))}` : `ok=${encodeURIComponent(typeof success === "function" ? success() : success)}`}#${tab}`,
  );
}

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const provider = (f: FormData) => {
  const p = text(f, "provider");
  if (!isProvider(p)) throw new Error("Unknown provider.");
  return p;
};

/** Add a key: it is checked by asking the provider for its models, stored encrypted, and becomes the provider's active key. */
export async function addAiKeyAction(form: FormData) {
  await attempt(async () => {
    const p = provider(form);
    const key = text(form, "key");
    if (key.length < 12 || /\s/.test(key))
      throw new Error("That doesn't look like an API key.");
    let models: string[];
    try {
      models = await fetchModels(p, key);
    } catch (e) {
      throw new Error(
        `The provider rejected that key: ${(e as Error).message.replace(key, "…").slice(0, 160)}`,
      );
    }
    await db.aiKey.updateMany({
      where: { provider: p, enabled: true },
      data: { enabled: false },
    });
    await db.aiKey.create({
      data: {
        provider: p,
        label: text(form, "label").slice(0, 60) || `${p} key`,
        secret: encryptSecret(key),
        last4: key.slice(-4),
        enabled: true,
      },
    });
    await storeModels(p, models);
    // The first provider added becomes the primary; a primary whose key is gone is replaced.
    const cur = await getSetting<string | null>("ai:primary", null);
    if (
      !cur ||
      !(await db.aiKey.findFirst({ where: { provider: cur, enabled: true } }))
    )
      await setSetting("ai:primary", p);
  }, "Key added and switched on.");
}

/** Rename a key and/or replace its secret. A new secret is tested with the provider and its model list refreshed. */
export async function updateAiKeyAction(form: FormData) {
  await attempt(async () => {
    const id = text(form, "id");
    const row = await db.aiKey.findUnique({ where: { id } });
    if (!row || !isProvider(row.provider))
      throw new Error("That key no longer exists.");
    const label = text(form, "label").slice(0, 60) || row.label;
    const key = text(form, "key");
    if (!key) {
      await db.aiKey.update({ where: { id }, data: { label } });
      return;
    }
    if (key.length < 12 || /\s/.test(key))
      throw new Error("That doesn't look like an API key.");
    let models: string[];
    try {
      models = await fetchModels(row.provider, key);
    } catch (e) {
      throw new Error(
        `The provider rejected that key: ${(e as Error).message.replace(key, "…").slice(0, 160)}`,
      );
    }
    await db.aiKey.update({
      where: { id },
      data: { label, secret: encryptSecret(key), last4: key.slice(-4) },
    });
    if (row.enabled) await storeModels(row.provider, models);
  }, "Key updated.");
}

export async function useAiKeyAction(form: FormData) {
  await attempt(async () => {
    const k = await storedKey(text(form, "id"));
    if (!k)
      throw new Error(
        "That key can't be read (the encryption secret changed). Delete it and add it again.",
      );
    await db.aiKey.updateMany({
      where: { provider: k.provider, enabled: true },
      data: { enabled: false },
    });
    await db.aiKey.update({
      where: { id: text(form, "id") },
      data: { enabled: true },
    });
    await storeModels(
      k.provider,
      await fetchModels(k.provider, k.key).catch(() => []),
    );
  }, "Key switched on.");
}

export async function deleteAiKeyAction(form: FormData) {
  await attempt(
    () => db.aiKey.deleteMany({ where: { id: text(form, "id") } }),
    "Key deleted.",
  );
}

/** Make a provider the one tried first; the others stay as fallbacks. */
export async function setPrimaryProviderAction(form: FormData) {
  await attempt(async () => {
    const p = provider(form);
    await refreshAi(true);
    if (!aiKey(p)) throw new Error("Add an API key for that provider first.");
    await setSetting("ai:primary", p);
  }, "Primary provider changed.");
}

/** Choose the model a provider uses (and, optionally, a stronger one for CVs, pitches, proposals and decks). Empty = back to the built-in default. */
export async function setModelAction(form: FormData) {
  let saved = "Model saved.";
  await attempt(
    async () => {
      const p = provider(form);
      const model = text(form, "model").slice(0, 100);
      const premium = text(form, "premium").slice(0, 100);
      if (/\s/.test(model + premium))
        throw new Error("A model id has no spaces.");
      const all = await getSetting<Partial<Record<string, ModelChoice>>>(
        "ai:models",
        {},
      );
      if (!model && !premium) delete all[p];
      else
        all[p] = {
          ...(model ? { model } : {}),
          ...(premium ? { premium } : {}),
        };
      await setSetting("ai:models", all);
      saved =
        !model && !premium
          ? `${PROVIDER_LABEL[p]} is back on its default model.`
          : `${PROVIDER_LABEL[p]} now uses ${model || "its default model"}${premium ? `, and ${premium} for CVs, pitches, proposals and decks` : ""}.`;
    },
    () => saved,
  );
}

/** Cap on paid AI calls per day across the whole app. */
export async function setDailyLimitAction(form: FormData) {
  await attempt(async () => {
    const n = Number(text(form, "limit"));
    if (!Number.isInteger(n) || n < 0 || n > 100000)
      throw new Error("Enter a whole number from 0 up.");
    await setSetting("ai:dailyLimit", n);
  }, "Daily limit saved.");
}

/** Which kinds of writing use the stronger model. */
export async function setStrongAreasAction(form: FormData) {
  await attempt(async () => {
    const picked = form.getAll("area").map(String);
    await setSetting(
      "ai:strongerAreas",
      STRONG_AREAS.map((a) => a.key).filter((k) => picked.includes(k)),
    );
  }, "Stronger-model areas saved.");
}

export async function refreshModelsAction(form: FormData) {
  await attempt(async () => {
    const p = provider(form);
    await refreshAi(true);
    const key = aiKey(p);
    if (!key) throw new Error("Add an API key for that provider first.");
    await storeModels(p, await fetchModels(p, key));
  }, "Model list updated.");
}
