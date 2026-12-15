-- Companies list = sales prospects for Red Star Standard. Employers that only come from the job board are not prospects.
ALTER TABLE "Company" ADD COLUMN "prospect" BOOLEAN NOT NULL DEFAULT false;

-- Keep what was added as a prospect: companies with no job, or with a pitch or a deck.
UPDATE "Company" c SET "prospect" = true
WHERE NOT EXISTS (SELECT 1 FROM "Opportunity" o WHERE o."companyId" = c."id" AND o."track" = 'JOB')
   OR EXISTS (SELECT 1 FROM "Opportunity" o WHERE o."companyId" = c."id" AND o."track" = 'PITCH')
   OR EXISTS (SELECT 1 FROM "PitchDeck" d WHERE d."companyId" = c."id");

CREATE INDEX "Company_userId_prospect_idx" ON "Company"("userId", "prospect");
