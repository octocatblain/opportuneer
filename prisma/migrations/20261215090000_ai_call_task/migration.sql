-- What each AI call was for (company scan, pitch deck, research…), so usage can be shown per activity.
ALTER TABLE "AiCall" ADD COLUMN "task" TEXT;
CREATE INDEX "AiCall_userId_task_idx" ON "AiCall"("userId", "task");
-- Backfill from the credit charge each call served.
UPDATE "AiCall" a SET "task" = l."action" FROM "CreditLedger" l WHERE a."ledgerId" = l."id" AND a."task" IS NULL;
