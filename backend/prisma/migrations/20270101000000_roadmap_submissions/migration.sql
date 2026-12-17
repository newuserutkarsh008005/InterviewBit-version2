-- CreateEnum
CREATE TYPE "RoadmapSubmissionStatus" AS ENUM ('REVIEWING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "RoadmapSubmission" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "taskId" UUID NOT NULL,
    "repoUrl" TEXT NOT NULL,
    "repoKey" TEXT NOT NULL,
    "deployedUrl" TEXT,
    "status" "RoadmapSubmissionStatus" NOT NULL DEFAULT 'REVIEWING',
    "criteria" JSONB,
    "total" INTEGER,
    "summary" TEXT,
    "error" TEXT,
    "model" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RoadmapSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RoadmapSubmission_userId_taskId_createdAt_idx" ON "RoadmapSubmission"("userId", "taskId", "createdAt");

-- CreateIndex
CREATE INDEX "RoadmapSubmission_repoKey_idx" ON "RoadmapSubmission"("repoKey");

-- CreateIndex
CREATE INDEX "RoadmapSubmission_userId_createdAt_idx" ON "RoadmapSubmission"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "RoadmapSubmission" ADD CONSTRAINT "RoadmapSubmission_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapSubmission" ADD CONSTRAINT "RoadmapSubmission_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "RoadmapTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

