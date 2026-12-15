-- AI evaluation jobs and results (Phase 5). Additive: two enums and one table; nothing existing is altered.
CREATE TYPE "AiEvaluationKind" AS ENUM ('INTERVIEW', 'PRACTICE');
CREATE TYPE "AiEvaluationStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

CREATE TABLE "AiEvaluation" (
    "id" UUID NOT NULL,
    "kind" "AiEvaluationKind" NOT NULL,
    "userId" UUID NOT NULL,
    "interviewId" UUID,
    "practiceSubmissionId" UUID,
    "questionSlug" TEXT,
    "evaluationVersion" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "status" "AiEvaluationStatus" NOT NULL DEFAULT 'PENDING',
    "provider" TEXT,
    "model" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "manualRetries" INTEGER NOT NULL DEFAULT 0,
    "runAfter" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMPTZ(3),
    "result" JSONB,
    "failureCode" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AiEvaluation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiEvaluation_interviewId_evaluationVersion_key" ON "AiEvaluation"("interviewId", "evaluationVersion");
CREATE UNIQUE INDEX "AiEvaluation_practiceSubmissionId_evaluationVersion_key" ON "AiEvaluation"("practiceSubmissionId", "evaluationVersion");
CREATE INDEX "AiEvaluation_status_runAfter_idx" ON "AiEvaluation"("status", "runAfter");
CREATE INDEX "AiEvaluation_userId_requestedAt_idx" ON "AiEvaluation"("userId", "requestedAt");

ALTER TABLE "AiEvaluation" ADD CONSTRAINT "AiEvaluation_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiEvaluation" ADD CONSTRAINT "AiEvaluation_practiceSubmissionId_fkey" FOREIGN KEY ("practiceSubmissionId") REFERENCES "PracticeSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiEvaluation" ADD CONSTRAINT "AiEvaluation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
