ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'ADAPTIVE';
ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "durationSec" INTEGER;
ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "abandonedAt" TIMESTAMP(3);
ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "configuration" JSONB;
ALTER TABLE "Interview" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "InterviewQuestion" ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3);
ALTER TABLE "InterviewQuestion" ADD COLUMN IF NOT EXISTS "finalVerdict" TEXT;
ALTER TABLE "InterviewQuestion" ADD COLUMN IF NOT EXISTS "timeSpentSec" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "InterviewQuestion" ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "CodeSubmission" ADD COLUMN IF NOT EXISTS "userId" UUID;
ALTER TABLE "CodeSubmission" ADD COLUMN IF NOT EXISTS "executionTime" INTEGER;
ALTER TABLE "CodeSubmission" ADD COLUMN IF NOT EXISTS "memoryUsed" INTEGER;
ALTER TABLE "CodeSubmission" ADD COLUMN IF NOT EXISTS "providerStatus" TEXT;

CREATE INDEX IF NOT EXISTS "Interview_user_status_created_idx" ON "Interview"("userId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "CodeSubmission_user_created_idx" ON "CodeSubmission"("userId", "createdAt");
