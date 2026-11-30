-- Credit lots (spendable credits with optional expiry), richer ledger rows, per-user limit overrides, and a log of every AI call.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "creditOverrides" JSONB;

-- AlterTable
ALTER TABLE "CreditLedger" ADD COLUMN "note" TEXT,
ADD COLUMN "actorId" TEXT,
ADD COLUMN "lotUse" JSONB,
ADD COLUMN "refundOf" TEXT;

-- CreateIndex
CREATE INDEX "CreditLedger_action_createdAt_idx" ON "CreditLedger"("action", "createdAt");

-- CreateTable
CREATE TABLE "CreditLot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "credits" INTEGER NOT NULL,
    "remaining" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "paymentId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditLot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CreditLot_userId_remaining_idx" ON "CreditLot"("userId", "remaining");

-- AddForeignKey
ALTER TABLE "CreditLot" ADD CONSTRAINT "CreditLot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "AiCall" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "ledgerId" TEXT,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "searches" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "costKes" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "ok" BOOLEAN,
    "error" TEXT,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiCall_createdAt_idx" ON "AiCall"("createdAt");
CREATE INDEX "AiCall_provider_createdAt_idx" ON "AiCall"("provider", "createdAt");
CREATE INDEX "AiCall_ledgerId_idx" ON "AiCall"("ledgerId");
CREATE INDEX "AiCall_userId_createdAt_idx" ON "AiCall"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "AiCall" ADD CONSTRAINT "AiCall_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing balances become one never-expiring "legacy" lot per account, so nobody loses credits.
INSERT INTO "CreditLot" ("id", "userId", "source", "credits", "remaining", "note")
SELECT 'legacy_' || "userId", "userId", 'legacy', SUM("credits"), SUM("credits"), 'Balance before credit lots'
FROM "CreditLedger"
GROUP BY "userId"
HAVING SUM("credits") > 0;
