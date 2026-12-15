-- The five independent Stress scores of a finished interview (Phase 4), stored once and never changed.
-- Additive: one new table; nothing existing is altered. One row per (interview, scoring version).
CREATE TABLE "StressMetric" (
    "id" UUID NOT NULL,
    "interviewId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "scoringVersion" TEXT NOT NULL,
    "pressureScore" INTEGER,
    "panicScore" INTEGER,
    "recoveryScore" INTEGER,
    "clutchScore" INTEGER,
    "focusScore" INTEGER,
    "calculatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidenceSummary" JSONB NOT NULL,

    CONSTRAINT "StressMetric_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StressMetric_interviewId_scoringVersion_key" ON "StressMetric"("interviewId", "scoringVersion");
CREATE INDEX "StressMetric_userId_calculatedAt_idx" ON "StressMetric"("userId", "calculatedAt");

ALTER TABLE "StressMetric" ADD CONSTRAINT "StressMetric_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "Interview"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StressMetric" ADD CONSTRAINT "StressMetric_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
