/**
 * Plans and prices: the single source of truth. The pricing page, checkout, billing page and renewals all read from here,
 * so a price can never differ between screens. Prices are whole Kenyan shillings, billed monthly.
 * The Public Workspace sells one plan: the job board and applications pipeline. (Pitching is the owner's private
 * workspace and is not sold.) Change a price only after the real credit cost has been measured in the pilot.
 */
export type PriceStage = "free" | "founding" | "standard";

export type Plan = {
  name: string;
  pitch: string;
  standardKes: number;
  foundingKes: number;
  credits: number; // allowance added at the start of each billing period; does not roll over
  outcome: string;
  features: string[];
  featured?: boolean;
};

export const PLAN: Plan = {
  name: "Jobs",
  pitch: "For people looking for work.",
  standardKes: 999,
  foundingKes: 499,
  credits: 430,
  outcome: "Up to 25 full applications a month",
  features: ["Daily scan of Kenyan and Africa-friendly remote boards", "Fit score and trust check on every role", "Company profiles from the web", "Tailored CV and cover letter PDFs", "Gmail drafts and follow-ups", "Applications pipeline with due follow-ups"],
};

/** Extra credits, bought any time. They do not expire with the billing period. */
export const TOPUP = { credits: 100, priceKes: 250 };

/** Days a failed renewal keeps working before AI actions pause (data is never removed). */
export const GRACE_DAYS = 3;
/** Refund window for everyone, in days from the payment. */
export const REFUND_DAYS = 7;

export const kes = (n: number) => `KES ${n.toLocaleString("en-US")}`;

type Dates = { freeUntil: Date | null; foundingUntil: Date | null };

/** Which price applies to a charge made at `at` (default now). */
export function priceStage(u: Dates, at = new Date()): PriceStage {
  if (u.freeUntil && at.getTime() <= u.freeUntil.getTime()) return "free";
  if (u.foundingUntil && at.getTime() <= u.foundingUntil.getTime()) return "founding";
  return "standard";
}

export type Price = {
  stage: PriceStage;
  amountKes: number; // what a charge made at `at` costs
  standardKes: number;
  /** When the price becomes the standard price (the moment after the last free or founding day), or null if it already is. */
  standardFrom: Date | null;
};

export function priceFor(u: Dates, at = new Date()): Price {
  const p = PLAN;
  const stage = priceStage(u, at);
  const amountKes = stage === "free" ? 0 : stage === "founding" ? p.foundingKes : p.standardKes;
  const end = stage === "free" ? u.freeUntil : stage === "founding" ? u.foundingUntil : null;
  return { stage, amountKes, standardKes: p.standardKes, standardFrom: end ? new Date(end.getTime() + 1000) : null };
}

/** Plain-language line for the price, e.g. "KES 499 a month until 6 Mar 2027, then KES 999". */
export function priceLine(price: Price): string {
  const date = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
  if (price.stage === "free") return `Free until ${date(new Date(price.standardFrom!.getTime() - 1000))}, then ${kes(PLAN.standardKes)} a month`;
  if (price.stage === "founding") return `${kes(price.amountKes)} a month until ${date(new Date(price.standardFrom!.getTime() - 1000))}, then ${kes(price.standardKes)}`;
  return `${kes(price.amountKes)} a month`;
}
