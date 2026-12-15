-- Dashboard, jobs and pipeline filter by user (+ track/stage) and sort or window by createdAt.
CREATE INDEX "Opportunity_userId_track_stage_idx" ON "Opportunity"("userId", "track", "stage");
CREATE INDEX "Opportunity_userId_createdAt_idx" ON "Opportunity"("userId", "createdAt");
