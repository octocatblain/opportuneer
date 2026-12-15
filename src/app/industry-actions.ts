"use server";

/** Target-industry presets (owner only): add, edit and delete the list offered under "Industries to scan", onboarding and profile. */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { refreshIndustryPresets, slugify, splitList } from "@/lib/kyc";
import { ME } from "@/lib/workspaces";

const BACK = `${ME}/usage`;

async function attempt(fn: () => Promise<unknown>, success: string) {
  await requireOwner();
  let error: string | null = null;
  try {
    await fn();
    await refreshIndustryPresets(true);
  } catch (e) {
    error = (e as Error).message;
  }
  revalidatePath("/", "layout");
  redirect(`${BACK}?${error ? `error=${encodeURIComponent(error.slice(0, 300))}` : `ok=${encodeURIComponent(success)}`}#industries`);
}

const text = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const fields = (f: FormData) => {
  const label = text(f, "label").slice(0, 100);
  if (label.length < 2) throw new Error("Give the industry a name.");
  const keywords = splitList(text(f, "keywords"), 60).map((k) => k.toLowerCase());
  if (!keywords.length) throw new Error("Add at least one keyword (they are used to match companies and jobs).");
  return { label, keywords };
};

export async function addIndustryAction(form: FormData) {
  await attempt(async () => {
    const { label, keywords } = fields(form);
    const base = slugify(label) || "industry";
    let key = base;
    for (let n = 2; await db.industryPreset.findUnique({ where: { key } }); n++) key = `${base}-${n}`;
    const last = await db.industryPreset.aggregate({ _max: { sortOrder: true } });
    await db.industryPreset.create({ data: { key, label, keywords, sortOrder: (last._max.sortOrder ?? -1) + 1 } });
  }, "Industry added. It now appears under Industries to scan.");
}

export async function updateIndustryAction(form: FormData) {
  await attempt(async () => {
    const { label, keywords } = fields(form);
    await db.industryPreset.update({ where: { id: text(form, "id") }, data: { label, keywords } });
  }, "Industry saved.");
}

export async function deleteIndustryAction(form: FormData) {
  await attempt(async () => {
    if ((await db.industryPreset.count()) <= 1) throw new Error("Keep at least one industry.");
    await db.industryPreset.delete({ where: { id: text(form, "id") } });
  }, "Industry deleted. Accounts that had it ticked simply stop scanning it.");
}
