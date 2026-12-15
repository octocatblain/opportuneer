-- AI provider API keys added in the app (stored encrypted). Models and the primary provider live in "Setting" (ai:*).
CREATE TABLE "AiKey" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiKey_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiKey_provider_enabled_idx" ON "AiKey"("provider", "enabled");
