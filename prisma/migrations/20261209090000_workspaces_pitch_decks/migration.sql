-- Two workspaces: pitching is now owner-only (My Workspace). Members keep nothing from the old pitch track
-- (no data needed retaining): their pitch opportunities and agency profiles are removed.
DELETE FROM "Opportunity" o USING "User" u WHERE o."userId" = u."id" AND u."role" = 'USER' AND o."track" = 'PITCH';
UPDATE "UserProfile" p SET "pitchPrefs" = NULL, "pitchDoneAt" = NULL FROM "User" u WHERE p."userId" = u."id" AND u."role" = 'USER';

-- CreateEnum
CREATE TYPE "DeckStatus" AS ENUM ('DRAFT', 'READY', 'SENT');

-- AlterTable
ALTER TABLE "Invite" DROP COLUMN "trackAccess";

-- AlterTable
ALTER TABLE "Payment" DROP COLUMN "plan";

-- AlterTable
ALTER TABLE "Subscription" DROP COLUMN "plan";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "trackAccess",
ADD COLUMN     "lastPath" TEXT,
ADD COLUMN     "lastPathAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WaitlistEntry" DROP COLUMN "industry",
DROP COLUMN "trackInterest";

-- DropEnum
DROP TYPE "TrackAccess";

-- DropEnum
DROP TYPE "WaitlistTrack";

-- CreateTable
CREATE TABLE "PitchDeck" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT,
    "opportunityId" TEXT,
    "title" TEXT NOT NULL,
    "audience" TEXT,
    "brief" TEXT,
    "angle" TEXT,
    "slides" JSONB NOT NULL,
    "status" "DeckStatus" NOT NULL DEFAULT 'DRAFT',
    "pdfPath" TEXT,
    "provider" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PitchDeck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PitchDeck_userId_updatedAt_idx" ON "PitchDeck"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "PitchDeck_companyId_idx" ON "PitchDeck"("companyId");

-- AddForeignKey
ALTER TABLE "PitchDeck" ADD CONSTRAINT "PitchDeck_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PitchDeck" ADD CONSTRAINT "PitchDeck_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PitchDeck" ADD CONSTRAINT "PitchDeck_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

