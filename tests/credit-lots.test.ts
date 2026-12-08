/** Credit lots (allowance before top-ups, expiry, refunds), per-account overrides, plan and top-up payments, and AI call costing. */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { defaultConfig, loadConfig } from "../src/lib/config";
import { chargeCredits, creditBalance, creditLots, grantCredits, refundCredits, rulesFor, usageSummary } from "../src/lib/credits";
import { bulkGrant } from "../src/lib/credits-admin";
import { addMonth, applyVerified } from "../src/lib/payments";
import { callCostUsd, modelPrice, trackCall } from "../src/lib/ai/usage";
import { PLANS, TOPUP } from "../src/lib/plans";
import { resetRateLimits } from "../src/lib/rate-limit";
import { db } from "../src/lib/db";
import { assertTestDb, cleanup, makeUser, type TestUser } from "./helpers";

const users: TestUser[] = [];
const user = async (opts: Parameters<typeof makeUser>[1] = {}) => {
  const u = await makeUser("lots", opts);
  users.push(u);
  return u;
};
const DAY = 86_400_000;

before(async () => {
  assertTestDb();
  await db.setting.upsert({
    where: { key: "config:credits" },
    create: { key: "config:credits", value: { ...defaultConfig().credits, dailyLimit: 0, perMinute: 0, monthlyCaps: { JOB: 0, PITCH: 0 }, killSwitch: { alertKes: 0, pauseKes: 0 }, lowBalanceAt: 0 } },
    update: { value: { ...defaultConfig().credits, dailyLimit: 0, perMinute: 0, monthlyCaps: { JOB: 0, PITCH: 0 }, killSwitch: { alertKes: 0, pauseKes: 0 }, lowBalanceAt: 0 } },
  });
  await loadConfig(true);
});
beforeEach(() => resetRateLimits());
after(async () => {
  await db.aiCall.deleteMany({ where: { provider: "testprov" } });
  await cleanup(users);
  await db.$disconnect();
});

describe("credit lots", () => {
  it("spends the allowance (expiring) before a top-up (never expires)", async () => {
    const u = await user();
    await grantCredits(u.id, 10, "purchase", undefined, { source: "topup" });
    await grantCredits(u.id, 6, "allowance", undefined, { source: "allowance", expiresAt: new Date(Date.now() + 10 * DAY) });
    await chargeCredits(u.id, "pitch"); // 6 credits by default
    const lots = await creditLots(u.id);
    assert.deepEqual(lots.map((l) => [l.source, l.remaining]), [["topup", 10]]);
  });

  it("a charge can span lots, and a refund puts every credit back where it came from", async () => {
    const u = await user();
    await grantCredits(u.id, 3, "allowance", undefined, { source: "allowance", expiresAt: new Date(Date.now() + DAY) });
    await grantCredits(u.id, 10, "purchase", undefined, { source: "topup" });
    const id = await chargeCredits(u.id, "application"); // 5: 3 from the allowance, 2 from the top-up
    assert.equal(await creditBalance(u.id), 8);
    await refundCredits(u.id, id);
    await refundCredits(u.id, id); // a second refund of the same charge does nothing
    const lots = await creditLots(u.id);
    assert.deepEqual(lots.map((l) => [l.source, l.remaining]), [["allowance", 3], ["topup", 10]]);
  });

  it("expired credits are written off with a ledger row, and the ledger sum still equals the balance", async () => {
    const u = await user();
    await grantCredits(u.id, 7, "allowance", undefined, { source: "allowance", expiresAt: new Date(Date.now() + 50) });
    await grantCredits(u.id, 4, "grant");
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(await creditBalance(u.id), 4);
    const expire = await db.creditLedger.findFirst({ where: { userId: u.id, action: "expire" } });
    assert.equal(expire?.credits, -7);
    const sum = await db.creditLedger.aggregate({ where: { userId: u.id }, _sum: { credits: true } });
    assert.equal(sum._sum.credits, 4);
  });

  it("removing credits takes them from the lots and refuses to go below zero", async () => {
    const u = await user({ credits: 5 });
    await grantCredits(u.id, -3, "grant", undefined, { note: "correction" });
    assert.equal(await creditBalance(u.id), 2);
    await assert.rejects(grantCredits(u.id, -3, "grant"), /only has 2 credits/);
  });

  it("bulk grants reach only the chosen audience", async () => {
    const free = await user({ freeUntil: new Date(Date.now() + DAY) });
    const plain = await user();
    const before = await creditBalance(plain.id);
    await bulkGrant("free", 9, "pilot thank-you", free.id, null);
    assert.equal(await creditBalance(free.id), 9);
    assert.equal(await creditBalance(plain.id), before);
  });
});

describe("per-account overrides", () => {
  it("override the price, the daily limit and a monthly cap for one account only", async () => {
    const u = await user({ credits: 100 });
    await db.user.update({ where: { id: u.id }, data: { creditOverrides: { costs: { application: 1 }, dailyLimit: 2, monthlyCaps: { JOB: 5 } } } });
    const rules = rulesFor((await db.user.findUniqueOrThrow({ where: { id: u.id } })).creditOverrides);
    assert.equal(rules.costs.application, 1);
    assert.equal(rules.costs.pitch, defaultConfig().credits.costs.pitch);
    await chargeCredits(u.id, "application");
    await chargeCredits(u.id, "application");
    assert.equal(await creditBalance(u.id), 98);
    await assert.rejects(chargeCredits(u.id, "application"), /Daily limit reached \(2/);
    const s = await usageSummary(u.id);
    assert.equal(s.rules.monthlyCaps.JOB, 5);
    assert.equal(s.month.JOB, 2);
  });
});

describe("payments", () => {
  const verified = (reference: string, amountKes: number, status = "success") => ({ id: Date.now(), status, reference, amount: amountKes * 100, currency: "KES", channel: "mobile_money", paid_at: new Date().toISOString() });

  it("a top-up adds a never-expiring lot once, however many times it is confirmed", async () => {
    const u = await user();
    const before = await creditBalance(u.id);
    const reference = `test_topup_${Date.now()}`;
    await db.payment.create({ data: { userId: u.id, reference, kind: "TOPUP", credits: TOPUP.credits, amountKes: TOPUP.priceKes } });
    const r = await applyVerified(verified(reference, TOPUP.priceKes));
    assert.equal(r.ok, true);
    await applyVerified(verified(reference, TOPUP.priceKes));
    assert.equal(await creditBalance(u.id), before + TOPUP.credits);
    const p = await db.payment.findUniqueOrThrow({ where: { reference } });
    assert.equal(p.status, "SUCCESS");
    assert.match(p.receiptNo ?? "", /^OPP-\d{4}-\d{6}$/);
    assert.equal(p.method, "mpesa");
  });

  it("refuses a payment for the wrong amount", async () => {
    const u = await user();
    const reference = `test_short_${Date.now()}`;
    await db.payment.create({ data: { userId: u.id, reference, kind: "TOPUP", credits: TOPUP.credits, amountKes: TOPUP.priceKes } });
    const r = await applyVerified(verified(reference, 1));
    assert.equal(r.ok, false);
    assert.equal((await db.payment.findUniqueOrThrow({ where: { reference } })).status, "FAILED");
  });

  it("a plan payment activates the subscription, sets track access and adds the allowance until the period ends", async () => {
    const u = await user({ trackAccess: "JOB" });
    const reference = `test_plan_${Date.now()}`;
    await db.payment.create({ data: { userId: u.id, reference, kind: "SUBSCRIPTION", plan: "BOTH", credits: PLANS.BOTH.credits, amountKes: PLANS.BOTH.standardKes } });
    await applyVerified(verified(reference, PLANS.BOTH.standardKes));
    const sub = await db.subscription.findUniqueOrThrow({ where: { userId: u.id } });
    assert.equal(sub.status, "ACTIVE");
    assert.ok(sub.currentPeriodEnd.getTime() > Date.now() + 27 * DAY);
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: u.id } })).trackAccess, "BOTH");
    const allowance = (await creditLots(u.id)).find((l) => l.source === "allowance");
    assert.equal(allowance?.remaining, PLANS.BOTH.credits);
    assert.equal(allowance?.expiresAt?.getTime(), sub.currentPeriodEnd.getTime());
  });

  it("addMonth keeps the day of the month, clamped to short months", () => {
    assert.equal(addMonth(new Date(2027, 0, 31)).getDate(), 28);
    assert.equal(addMonth(new Date(2026, 11, 7)).getMonth(), 0);
  });
});

describe("AI call costing", () => {
  it("prices a model by exact id or longest prefix", () => {
    assert.deepEqual(modelPrice("claude-opus-5-5"), { input: 4, output: 20 });
    assert.deepEqual(modelPrice("claude-sonnet-5-5"), { input: 2, output: 10 }); // prefix "claude-sonnet-5"
    assert.deepEqual(modelPrice("unknown-model"), { input: 0, output: 0 });
    assert.equal(callCostUsd("claude", "claude-opus-5-5", { input: 1_000_000, output: 100_000, searches: 2 }), 4 + 2 + 0.02);
  });

  it("logs every call with tokens and cost, and marks failures", async () => {
    const u = await user();
    const { withAiContext } = await import("../src/lib/ai/usage");
    await withAiContext({ userId: u.id, ledgerId: "L1" }, () => trackCall("testprov", "text", "deepseek-flash", async () => ({ value: "hi", model: "deepseek-flash", usage: { input: 1_000_000, output: 0 } })));
    await assert.rejects(trackCall("testprov", "text", "deepseek-flash", async () => { throw new Error("boom"); }));
    const rows = await db.aiCall.findMany({ where: { provider: "testprov" }, orderBy: { createdAt: "asc" } });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].ok, true);
    assert.equal(rows[0].userId, u.id);
    assert.equal(rows[0].ledgerId, "L1");
    assert.equal(Number(rows[0].costUsd), 0.3);
    assert.equal(rows[1].ok, false);
    assert.match(rows[1].error ?? "", /boom/);
  });
});
