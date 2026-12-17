-- CreateEnum
CREATE TYPE "RoadmapInterviewStatus" AS ENUM ('PREPARING', 'ASKING', 'SCORING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "RoadmapInterview" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "submissionId" UUID NOT NULL,
    "status" "RoadmapInterviewStatus" NOT NULL DEFAULT 'PREPARING',
    "questions" JSONB,
    "answers" JSONB,
    "total" INTEGER,
    "summary" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RoadmapInterview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RoadmapInterview_userId_createdAt_idx" ON "RoadmapInterview"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "RoadmapInterview_submissionId_createdAt_idx" ON "RoadmapInterview"("submissionId", "createdAt");

-- AddForeignKey
ALTER TABLE "RoadmapInterview" ADD CONSTRAINT "RoadmapInterview_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoadmapInterview" ADD CONSTRAINT "RoadmapInterview_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "RoadmapSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

